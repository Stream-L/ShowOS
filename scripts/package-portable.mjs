import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const desktop = join(root, "apps", "desktop");
const desktopManifest = join(desktop, "package.json");
const requireFromDesktop = createRequire(desktopManifest);

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function requireFile(file) {
  if (!existsSync(file) || !lstatSync(file).isFile()) {
    throw new Error("Required file is missing: " + file);
  }
}

function requireWindowsX64(executable) {
  const header = Buffer.alloc(64);
  const machine = Buffer.alloc(6);
  const file = openSync(executable, "r");
  try {
    const valid = readSync(file, header, 0, header.length, 0) === header.length
      && header.toString("ascii", 0, 2) === "MZ"
      && readSync(file, machine, 0, machine.length, header.readUInt32LE(60)) === machine.length
      && machine.readUInt32LE(0) === 0x4550
      && machine.readUInt16LE(4) === 0x8664;
    if (!valid) throw new Error("Install the Windows x64 Electron runtime before packaging.");
  } finally {
    closeSync(file);
  }
}

function copyTree(source, target, { exclude = [] } = {}) {
  cpSync(source, target, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter(file) {
      if (exclude.includes(basename(file))) return false;
      if (lstatSync(file).isSymbolicLink()) {
        throw new Error("Portable packages require real files: " + file);
      }
      return true;
    }
  });
}

function buildPortable() {
  const [argument, destination, ...rest] = process.argv.slice(2);
  if (rest.length || (argument !== undefined && (argument !== "--output" || !destination))) {
    throw new Error("Usage: node scripts/package-portable.mjs [--output <new-directory>]");
  }

  const output = resolve(destination ?? join(root, "out", "ShowOS-portable-win-x64"));
  const desktopPackage = readJson(desktopManifest);
  const electronRoot = dirname(requireFromDesktop.resolve("electron/package.json"));
  const electronDist = join(electronRoot, "dist");
  const wsRoot = desktopPackage.dependencies.ws ? dirname(requireFromDesktop.resolve("ws/package.json")) : null;
  const rendererEntry = join(desktop, "out", "renderer", "index.html");
  const preloadEntry = join(desktop, "out", "preload", "index.mjs");
  const mainEntry = join(desktop, desktopPackage.main);
  const executable = join(electronDist, "electron.exe");
  [mainEntry, preloadEntry, rendererEntry, executable].forEach(requireFile);
  requireWindowsX64(executable);

  const workspacePackages = ["domain", "protocol", "project-store"];
  for (const name of workspacePackages) {
    requireFile(join(root, "packages", name, "dist", "index.js"));
  }
  if (existsSync(output)) throw new Error("Choose a new output directory: " + output);
  mkdirSync(dirname(output), { recursive: true });
  const parent = realpathSync(dirname(output));
  const work = mkdtempSync(join(parent, ".showos-portable-"));
  const staging = join(work, "package");
  try {
    copyTree(electronDist, staging);
    renameSync(join(staging, "electron.exe"), join(staging, "ShowOS.exe"));

    const app = join(staging, "resources", "app");
    const modules = join(app, "node_modules");
    mkdirSync(join(modules, "@showos"), { recursive: true });
    copyTree(join(desktop, "out"), join(app, "out"));
    if (wsRoot) copyTree(wsRoot, join(modules, "ws"), { exclude: ["node_modules"] });
    const words = join(root, "block_words.txt");
    if (existsSync(words)) cpSync(words, join(app, "block_words.txt"));
    const defaultShow = join("shows", "默认演出.show");
    if (readJson(join(root, "package.json")).showosDefaultShow === true) {
      mkdirSync(join(staging, defaultShow), { recursive: true });
      for (const file of ["manifest.json", "show.db"]) {
        cpSync(join(root, defaultShow, file), join(staging, defaultShow, file));
      }
    }
    for (const name of workspacePackages) {
      const source = join(root, "packages", name);
      const target = join(modules, "@showos", name);
      mkdirSync(target);
      copyTree(join(source, "dist"), join(target, "dist"));
      cpSync(join(source, "package.json"), join(target, "package.json"));
    }
    writeFileSync(join(app, "package.json"), JSON.stringify({
      name: "showos",
      productName: "ShowOS",
      version: desktopPackage.version,
      private: true,
      type: desktopPackage.type,
      main: desktopPackage.main
    }, null, 2) + "\n");
    for (const name of ["启动ShowOS.cmd", "启动ShowOS-公网弹幕.cmd"]) {
      const launcher = name === "启动ShowOS.cmd" ? join(root, "scripts", "launch-portable.cmd") : join(root, name);
      writeFileSync(join(staging, name), readFileSync(launcher, "utf8").replace(/\r?\n/g, "\r\n"));
    }
    writeFileSync(join(staging, "便携版说明.txt"), [
      "ShowOS 晚会姬 | Windows x64 便携版",
      "",
      "解压到本地目录，双击 启动ShowOS.cmd。复制时请保留整个目录。",
      "可将当前版本支持的工程文件夹拖到 启动ShowOS.cmd。",
      "双击 ShowOS.exe 也可启动。需要局域网岗位终端和观众弹幕时，请使用启动脚本。",
      "公网弹幕可使用 启动ShowOS-公网弹幕.cmd。"
    ].join("\r\n") + "\r\n", "utf8");

    renameSync(staging, join(parent, basename(output)));
  } finally {
    if (dirname(work) === parent && basename(work).startsWith(".showos-portable-")) {
      rmSync(work, { recursive: true, force: true });
    }
  }
  console.log("Portable package: " + output);
}

try {
  buildPortable();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
