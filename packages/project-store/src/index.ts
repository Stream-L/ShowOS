import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, relative, sep } from "node:path";
import { createProgramDraft, DEFAULT_BARRAGE_CONFIG, isStageImage, normalizeTimeline, normalizeBarrageConfig, normalizeProgramDurationMs, type BarrageConfig, type BarrageControlEvent, type RuntimeEvent, type RuntimeProgram, type RuntimeSnapshot } from "@showos/domain";

export const PROJECT_FORMAT = "showos-project" as const;
export const PROJECT_FORMAT_VERSION = 1;
export const DATABASE_SCHEMA_VERSION = 16;

export interface TerminalAccessConfig {
  readonly mode: "RANDOM" | "FIXED";
  readonly fixedJoinCode: string | null;
}

export const DEFAULT_TERMINAL_ACCESS_CONFIG: TerminalAccessConfig = { mode: "RANDOM", fixedJoinCode: null };

export type ResourceKind = "VIDEO" | "AUDIO" | "IMAGE" | "TEXT" | "HTML_WIDGET";
export type ResourceValidationStatus = "PENDING" | "VALID" | "WARNING" | "INVALID";

export interface ResourceRecord {
  readonly id: string;
  readonly kind: ResourceKind;
  readonly displayName: string;
  readonly relativePath: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly validationStatus: ResourceValidationStatus;
}

export interface ProjectManifest {
  readonly format: typeof PROJECT_FORMAT;
  readonly formatVersion: number;
  readonly projectId: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SecondaryStageConfig {
  readonly unlocked: boolean;
  readonly programs: readonly RuntimeProgram[];
  readonly configurationRevision: number;
}

export const DEFAULT_SECONDARY_STAGE_CONFIG: SecondaryStageConfig = {
  unlocked: false,
  programs: [createProgramDraft("secondary-default", "未命名副屏节目")],
  configurationRevision: 1
};

export interface ProjectConfig {
  readonly manifest: ProjectManifest;
  readonly projectPath: string;
  readonly description: string;
  readonly coverImagePath: string;
  readonly configurationRevision: number;
  readonly programs: readonly RuntimeProgram[];
  readonly roles: readonly RoleRecord[];
  readonly instructions: readonly InstructionRecord[];
  readonly barrageConfig: BarrageConfig;
  readonly terminalAccessConfig: TerminalAccessConfig;
  readonly secondaryStageConfig: SecondaryStageConfig;
}

export interface RoleRecord {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly terminalVisibility: {
    readonly currentTiming: boolean;
    readonly nextProgram: boolean;
    readonly instructions: boolean;
    readonly mainOutputPreview: boolean;
  };
}

export type InstructionTriggerPhase = "PREVIOUS_PROGRAM_ACTIVE" | "PROGRAM_READY" | "PROGRAM_ACTIVE";
export type InstructionPriority = "NORMAL" | "IMPORTANT" | "URGENT";

export interface InstructionRecord {
  readonly id: string;
  readonly programId: string;
  readonly roleId: string;
  readonly triggerPhase: InstructionTriggerPhase;
  readonly priority: InstructionPriority;
  readonly summary: string;
  readonly details: string;
}

export interface RuntimeRecovery {
  readonly snapshot: RuntimeSnapshot;
  readonly events: readonly RuntimeEvent[];
}

function atomicWrite(path: string, value: string): void {
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, value, "utf8");
  renameSync(temporary, path);
}

function assertProjectPath(projectRoot: string): string {
  const resolved = resolve(projectRoot);
  if (!/\.(?:showos|show)$/i.test(resolved)) {
    throw new Error("ShowOS 工程目录必须以 .show 或 .showos 结尾。");
  }
  return resolved;
}

function relativeResourcePath(projectRoot: string, candidate: string): string {
  const root = resolve(projectRoot, "resources");
  const resolved = resolve(candidate);
  const rel = relative(root, resolved);
  if (!rel || rel.startsWith(`..${sep}`) || rel === ".." || rel.includes(`..${sep}`)) {
    throw new Error("资源路径必须位于当前项目的 resources 目录内。");
  }
  return rel.replaceAll(sep, "/");
}

function resourceKind(path: string): ResourceKind {
  const extension = path.toLowerCase().split(".").pop() ?? "";
  if (["mp4", "webm", "mov", "m4v"].includes(extension)) return "VIDEO";
  if (["mp3", "wav", "m4a", "aac", "ogg"].includes(extension)) return "AUDIO";
  if (isStageImage(path)) return "IMAGE";
  if (["html", "htm"].includes(extension)) return "HTML_WIDGET";
  return "TEXT";
}

interface ProjectOpenOptions {
  readonly mode?: "create" | "existing";
  readonly defaultBlockedWords?: readonly string[];
}

export class ProjectStore {
  readonly root: string;
  readonly #db: DatabaseSync;
  #manifest: ProjectManifest;

  private constructor(root: string, db: DatabaseSync, manifest: ProjectManifest) {
    this.root = root;
    this.#db = db;
    this.#manifest = manifest;
  }

  static open(projectRoot: string, fallback: readonly RuntimeProgram[], options: ProjectOpenOptions = {}): ProjectStore {
    const root = assertProjectPath(projectRoot);
    const manifestPath = join(root, "manifest.json");
    const databasePath = join(root, "show.db");
    if (options.mode === "create") {
      try {
        mkdirSync(root);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("此路径已存在，请为新 Show 选择其他名称。");
        throw error;
      }
    } else if (options.mode === "existing" && !(existsSync(manifestPath) && existsSync(databasePath))) {
      throw new Error("所选目录缺少 manifest.json 或 show.db，请选择已有的 Show 工程。");
    }
    mkdirSync(join(root, "resources"), { recursive: true });
    mkdirSync(join(root, "runtime", "exports"), { recursive: true });
    mkdirSync(join(root, "backups"), { recursive: true });
    const now = new Date().toISOString();
    let manifest: ProjectManifest;
    if (existsSync(manifestPath)) {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ProjectManifest;
      if (manifest.format !== PROJECT_FORMAT || manifest.formatVersion > PROJECT_FORMAT_VERSION) {
        throw new Error("该 ShowOS 项目由更新版本创建，当前版本只能只读打开。");
      }
    } else {
      manifest = {
        format: PROJECT_FORMAT,
        formatVersion: PROJECT_FORMAT_VERSION,
        projectId: randomUUID(),
        name: basename(root).replace(/\.(?:showos|show)$/i, "") || "未命名演出",
        createdAt: now,
        updatedAt: now
      };
      atomicWrite(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const db = new DatabaseSync(databasePath);
    const store = new ProjectStore(root, db, manifest);
    try {
      store.migrate(options.defaultBlockedWords ?? []);
      if (store.countPrograms() === 0) store.savePrograms(fallback);
      return store;
    } catch (error) {
      store.close();
      throw error;
    }
  }

  private migrate(defaultBlockedWords: readonly string[]): void {
    this.#db.exec("PRAGMA foreign_keys = ON;");
    this.#db.exec("CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
    const row = this.#db.prepare("SELECT value FROM schema_meta WHERE key = 'version'").get() as { value?: string } | undefined;
    const version = Number(row?.value ?? 0);
    if (version > DATABASE_SCHEMA_VERSION) throw new Error("该项目数据库版本高于当前 ShowOS 版本。");
    if (version < 1) {
      this.#db.exec(`
        CREATE TABLE IF NOT EXISTS project_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS programs (id TEXT PRIMARY KEY, position INTEGER NOT NULL, payload_json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS runtimes (id TEXT PRIMARY KEY, snapshot_json TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS runtime_events (runtime_id TEXT NOT NULL, revision INTEGER NOT NULL, event_json TEXT NOT NULL, PRIMARY KEY(runtime_id, revision));
      `);
      this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("1");
    }
    if (version < 2) {
      this.#db.exec("CREATE TABLE IF NOT EXISTS resources (id TEXT PRIMARY KEY, relative_path TEXT UNIQUE NOT NULL, payload_json TEXT NOT NULL);");
      this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("2");
    }
    if (version < 3) {
      const rows = this.#db.prepare("SELECT id, snapshot_json FROM runtimes").all() as Array<{ id: string; snapshot_json: string }>;
      const update = this.#db.prepare("UPDATE runtimes SET snapshot_json = ? WHERE id = ?");
      for (const row of rows) {
        const snapshot = JSON.parse(row.snapshot_json) as Omit<RuntimeSnapshot, "state"> & {
          state: Omit<RuntimeSnapshot["state"], "activeSince"> & { activeSince?: string | null };
        };
        if (!("activeSince" in snapshot.state)) {
          update.run(JSON.stringify({ ...snapshot, state: { ...snapshot.state, activeSince: null } }), row.id);
        }
      }
      this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("3");
    }
    if (version < 4) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS roles (id TEXT PRIMARY KEY, position INTEGER NOT NULL, payload_json TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS instructions (id TEXT PRIMARY KEY, payload_json TEXT NOT NULL);
        `);
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("4");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 5) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        this.#db.prepare("INSERT OR IGNORE INTO project_meta(key, value) VALUES('barrageConfig', ?)").run(JSON.stringify(DEFAULT_BARRAGE_CONFIG));
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("5");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 6) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        this.#db.exec("CREATE TABLE IF NOT EXISTS barrage_control_events (id TEXT PRIMARY KEY, runtime_id TEXT NOT NULL, revision INTEGER NOT NULL, event_json TEXT NOT NULL);");
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("6");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 7) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        this.#db.prepare("INSERT OR IGNORE INTO project_meta(key, value) VALUES('terminalAccessConfig', ?)").run(JSON.stringify(DEFAULT_TERMINAL_ACCESS_CONFIG));
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("7");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 8) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        const row = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'barrageConfig'").get() as { value?: string } | undefined;
        const config = normalizeBarrageConfig(JSON.parse(row?.value ?? JSON.stringify(DEFAULT_BARRAGE_CONFIG)) as BarrageConfig);
        this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('barrageConfig', ?)").run(JSON.stringify(config));
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("8");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 9) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        const row = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'barrageConfig'").get() as { value?: string } | undefined;
        const config = normalizeBarrageConfig(JSON.parse(row?.value ?? "{}") as unknown);
        this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('barrageConfig', ?)").run(JSON.stringify(config));
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("9");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 10) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        const row = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'barrageConfig'").get() as { value?: string } | undefined;
        const config = normalizeBarrageConfig(JSON.parse(row?.value ?? "{}") as unknown);
        if (!config.blockedWords.length && defaultBlockedWords.length) {
          const seeded = normalizeBarrageConfig({ ...config, blockedWords: defaultBlockedWords });
          this.#db.prepare("UPDATE project_meta SET value = ? WHERE key = 'barrageConfig'").run(JSON.stringify(seeded));
        }
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("10");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 11) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        const rows = this.#db.prepare("SELECT id, payload_json FROM programs").all() as Array<{ id: string; payload_json: string }>;
        const update = this.#db.prepare("UPDATE programs SET payload_json = ? WHERE id = ?");
        let changed = false;
        for (const row of rows) {
          const program = JSON.parse(row.payload_json) as RuntimeProgram;
          const expectedDurationMs = normalizeProgramDurationMs(program.expectedDurationMs);
          if (expectedDurationMs === program.expectedDurationMs) continue;
          update.run(JSON.stringify({ ...program, expectedDurationMs }), row.id);
          changed = true;
        }
        if (changed) this.#db.exec("UPDATE project_meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'configurationRevision'");
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("11");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 12) {
      // Legacy Runtime snapshots remain immutable; the domain supplies defaults for missing media fields.
      this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("12");
    }
    if (version < 13) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        this.#db.prepare("INSERT OR IGNORE INTO project_meta(key, value) VALUES('secondaryStageConfig', ?)").run(JSON.stringify({ unlocked: false, resourcePath: "" }));
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("13");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 14) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        const row = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'secondaryStageConfig'").get() as { value: string };
        const legacy = JSON.parse(row.value) as { unlocked?: boolean; resourcePath?: string };
        const savedPath = normalizeStagePath(legacy.resourcePath);
        const latest = this.#db.prepare(
          "SELECT snapshot_json FROM runtimes WHERE id = ? OR id GLOB ? ORDER BY updated_at DESC, rowid DESC"
        ).iterate(`runtime-${this.#manifest.projectId}`, `runtime-${this.#manifest.projectId}-*`) as Iterable<{ snapshot_json: string }>;
        let selectedPath = "";
        for (const entry of latest) {
          const snapshot = JSON.parse(entry.snapshot_json) as RuntimeSnapshot;
          if (snapshot.state.secondaryStage?.resourcePath) {
            selectedPath = normalizeStagePath(snapshot.state.secondaryStage.resourcePath);
            break;
          }
        }
        const programs = [{ ...DEFAULT_SECONDARY_STAGE_CONFIG.programs[0]!, mainStageLabel: savedPath || selectedPath }];
        if (savedPath && selectedPath && savedPath !== selectedPath) {
          programs.push({ ...createProgramDraft("secondary-previous", "上次选用的副屏节目"), mainStageLabel: selectedPath });
        }
        const upgraded: SecondaryStageConfig = { ...DEFAULT_SECONDARY_STAGE_CONFIG, unlocked: legacy.unlocked === true, programs };
        this.#db.prepare("UPDATE project_meta SET value = ? WHERE key = 'secondaryStageConfig'").run(JSON.stringify(upgraded));
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("14");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 15) {
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        const meta = this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES(?, ?)");
        meta.run("coverImagePath", "");
        const config = this.getConfig();
        const updateProgram = this.#db.prepare("UPDATE programs SET payload_json = ? WHERE id = ?");
        const migrated = config.programs.filter((program) => program.preStartBehavior === "POSTER");
        for (const program of migrated) updateProgram.run(JSON.stringify(migrateProgramPoster(program)), program.id);
        if (migrated.length > 0) meta.run("configurationRevision", String(config.configurationRevision + 1));
        const secondary = config.secondaryStageConfig;
        if (secondary.programs.some((program) => program.preStartBehavior === "POSTER")) {
          meta.run("secondaryStageConfig", JSON.stringify({
            ...secondary,
            programs: secondary.programs.map(migrateProgramPoster),
            configurationRevision: secondary.configurationRevision + 1
          }));
        }
        this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("15");
        this.#db.exec("COMMIT");
      } catch (error) {
        this.#db.exec("ROLLBACK");
        throw error;
      }
    }
    if (version < 16) {
      // Optional timelines live in program payloads. Legacy single-resource assignments stay playable.
      this.#db.prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES('version', ?)").run("16");
    }
  }

  save(): ProjectConfig {
    this.#db.exec("PRAGMA wal_checkpoint(PASSIVE)");
    this.touchManifest();
    return this.getConfig();
  }

  saveAs(destination: string): void {
    const requested = assertProjectPath(destination);
    const parent = realpathSync(dirname(requested));
    const target = join(parent, basename(requested));
    const source = realpathSync(this.root);
    const sourcePrefix = source.endsWith(sep) ? source : source + sep;
    const compare = (value: string): string => process.platform === "win32" ? value.toLowerCase() : value;
    if (compare(target).startsWith(compare(sourcePrefix))) throw new Error("请将工程副本保存到当前工程目录之外。");
    if (existsSync(target)) throw new Error("目标工程已存在，请选择其他名称。");
    const staging = mkdtempSync(join(parent, ".showos-save-"));
    try {
      this.#db.prepare("VACUUM INTO ?").run(join(staging, "show.db"));
      for (const directory of ["resources", "runtime", "backups"]) {
        cpSync(join(this.root, directory), join(staging, directory), { recursive: true, filter: (path) => !lstatSync(path).isSymbolicLink() });
      }
      const now = new Date().toISOString();
      const manifest = { ...this.#manifest, projectId: randomUUID(), name: basename(target).replace(/\.(?:showos|show)$/i, ""), createdAt: now, updatedAt: now };
      atomicWrite(join(staging, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
      if (existsSync(target)) throw new Error("目标工程已存在，请选择其他名称。");
      renameSync(staging, target);
    } finally {
      if (existsSync(staging) && dirname(realpathSync(staging)) === parent && basename(staging).startsWith(".showos-save-")) {
        rmSync(staging, { recursive: true, force: true });
      }
    }
  }

  private countPrograms(): number {
    const row = this.#db.prepare("SELECT COUNT(*) AS count FROM programs").get() as { count: number };
    return Number(row.count);
  }

  getConfig(): ProjectConfig {
    const descriptionRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'description'").get() as { value?: string } | undefined;
    const coverRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'coverImagePath'").get() as { value?: string } | undefined;
    const revisionRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'configurationRevision'").get() as { value?: string } | undefined;
    const barrageRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'barrageConfig'").get() as { value?: string } | undefined;
    const secondaryStageRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'secondaryStageConfig'").get() as { value?: string } | undefined;
    const terminalAccessRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'terminalAccessConfig'").get() as { value?: string } | undefined;
    const rows = this.#db.prepare("SELECT payload_json FROM programs ORDER BY position ASC").all() as Array<{ payload_json: string }>;
    const roleRows = this.#db.prepare("SELECT payload_json FROM roles ORDER BY position ASC").all() as Array<{ payload_json: string }>;
    const instructionRows = this.#db.prepare("SELECT payload_json FROM instructions ORDER BY id ASC").all() as Array<{ payload_json: string }>;
    return {
      manifest: this.#manifest,
      projectPath: this.root,
      description: descriptionRow?.value ?? "",
      coverImagePath: coverRow?.value ?? "",
      configurationRevision: Number(revisionRow?.value ?? 1),
      programs: rows.map((row) => JSON.parse(row.payload_json) as RuntimeProgram),
      roles: roleRows.map((row) => JSON.parse(row.payload_json) as RoleRecord),
      instructions: instructionRows.map((row) => JSON.parse(row.payload_json) as InstructionRecord),
      barrageConfig: normalizeBarrageConfig(JSON.parse(barrageRow?.value ?? JSON.stringify(DEFAULT_BARRAGE_CONFIG)) as BarrageConfig),
      secondaryStageConfig: secondaryStageRow?.value ? JSON.parse(secondaryStageRow.value) as SecondaryStageConfig : DEFAULT_SECONDARY_STAGE_CONFIG,
      terminalAccessConfig: normalizeTerminalAccessConfig(JSON.parse(terminalAccessRow?.value ?? JSON.stringify(DEFAULT_TERMINAL_ACCESS_CONFIG)) as TerminalAccessConfig)
    };
  }

  saveCoverImage(imagePath: string): ProjectConfig {
    const current = this.getConfig();
    const path = normalizeStagePath(imagePath);
    if (path === current.coverImagePath) return current;
    if (path) this.assertStageImage(path);
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const meta = this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES(?, ?)");
      meta.run("coverImagePath", path);
      meta.run("configurationRevision", String(current.configurationRevision + 1));
      meta.run("secondaryStageConfig", JSON.stringify({
        ...current.secondaryStageConfig,
        configurationRevision: current.secondaryStageConfig.configurationRevision + 1
      }));
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    this.touchManifest();
    return this.getConfig();
  }

  saveSecondaryStageConfig(config: SecondaryStageConfig): ProjectConfig {
    if (!Array.isArray(config.programs) || config.programs.length === 0) throw new Error("副屏至少需要保留一个节目。");
    const old = this.getConfig().secondaryStageConfig;
    const oldPrograms = new Map(old.programs.map((program) => [program.id, program]));
    const ids = new Set<string>();
    const programs = config.programs.map((program) => {
      if (!program.id || ids.has(program.id)) throw new Error("副屏节目 ID 无效或重复。");
      ids.add(program.id);
      const path = normalizeStagePath(program.mainStageLabel);
      const previous = oldPrograms.get(program.id);
      if (path && path !== previous?.mainStageLabel) this.assertStageResource(path);
      return this.normalizeProgram({ ...program, mainStageLabel: path }, previous);
    });
    const changed = JSON.stringify(programs) !== JSON.stringify(old.programs);
    const normalized: SecondaryStageConfig = {
      unlocked: config.unlocked === true,
      programs,
      configurationRevision: old.configurationRevision + (changed ? 1 : 0)
    };
    this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('secondaryStageConfig', ?)").run(JSON.stringify(normalized));
    this.touchManifest();
    return this.getConfig();
  }

  private normalizeProgram(program: RuntimeProgram, previous: RuntimeProgram | undefined): RuntimeProgram {
    const preStartImagePath = normalizeStagePath(program.preStartImagePath);
    const postEndImagePath = normalizeStagePath(program.postEndImagePath);
    if (preStartImagePath && preStartImagePath !== previous?.preStartImagePath) this.assertStageImage(preStartImagePath);
    if (postEndImagePath && postEndImagePath !== previous?.postEndImagePath) this.assertStageImage(postEndImagePath);
    const timeline = program.timeline === undefined ? undefined : normalizeTimeline(program.timeline);
    if (timeline) {
      const previouslyBound = new Set([...(previous?.timeline?.visual ?? []), ...(previous?.timeline?.audio ?? [])].map((clip) => clip.path));
      for (const { path } of [...timeline.visual, ...timeline.audio]) {
        if (!previouslyBound.has(path)) this.assertStageResource(path);
      }
    }
    return {
      ...program,
      expectedDurationMs: normalizeProgramDurationMs(program.expectedDurationMs),
      ...(program.preStartImagePath !== undefined ? { preStartImagePath } : {}),
      ...(program.postEndImagePath !== undefined ? { postEndImagePath } : {}),
      ...(timeline ? { timeline } : {})
    };
  }

  private assertStageImage(path: string): void {
    if (!isStageImage(path)) throw new Error("请选择 Show 资源中的图片文件。");
    this.assertStageResource(path);
  }

  assertStageResource(relativePath: string): void {
    const path = this.resolveResource(relativePath);
    if (!existsSync(path) || !statSync(path).isFile()) throw new Error("所选舞台资源不存在。");
    const resources = realpathSync(join(this.root, "resources"));
    const actual = realpathSync(path);
    const inside = relative(resources, actual);
    if (!inside || isAbsolute(inside) || inside === ".." || inside.startsWith(".." + sep)) {
      throw new Error("所选舞台资源必须位于 Show 的资源目录内。");
    }
  }

  saveTerminalAccessConfig(config: TerminalAccessConfig): ProjectConfig {
    const normalized = normalizeTerminalAccessConfig(config, true);
    const revision = this.getConfig().configurationRevision + 1;
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('terminalAccessConfig', ?)").run(JSON.stringify(normalized));
      this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('configurationRevision', ?)").run(String(revision));
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    this.touchManifest();
    return this.getConfig();
  }

  saveBarrageConfig(barrageConfig: BarrageConfig): ProjectConfig {
    const revision = this.getConfig().configurationRevision + 1;
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('barrageConfig', ?)").run(JSON.stringify(normalizeBarrageConfig(barrageConfig)));
      this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('configurationRevision', ?)").run(String(revision));
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    this.touchManifest();
    return this.getConfig();
  }

  appendBarrageControlEvent(event: BarrageControlEvent): void {
    this.#db.prepare("INSERT INTO barrage_control_events(id, runtime_id, revision, event_json) VALUES(?, ?, ?, ?)").run(event.id, event.runtimeId, event.revision, JSON.stringify(event));
  }

  getBarrageControlEvents(runtimeId: string): readonly BarrageControlEvent[] {
    const rows = this.#db.prepare("SELECT event_json FROM barrage_control_events WHERE runtime_id = ? ORDER BY revision ASC").all(runtimeId) as Array<{ event_json: string }>;
    return rows.map((row) => JSON.parse(row.event_json) as BarrageControlEvent);
  }

  savePrograms(programs: readonly RuntimeProgram[]): ProjectConfig {
    if (programs.length === 0) throw new Error("Show 至少需要一个节目。");
    const current = this.getConfig();
    const oldPrograms = new Map(current.programs.map((program) => [program.id, program]));
    const revision = current.configurationRevision + 1;
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db.exec("DELETE FROM programs");
      const insert = this.#db.prepare("INSERT INTO programs(id, position, payload_json) VALUES(?, ?, ?)");
      programs.forEach((program, position) => insert.run(program.id, position, JSON.stringify(this.normalizeProgram(program, oldPrograms.get(program.id)))));
      const programIds = new Set(programs.map((program) => program.id));
      const instructions = current.instructions.filter((instruction) => programIds.has(instruction.programId));
      this.#db.exec("DELETE FROM instructions");
      const insertInstruction = this.#db.prepare("INSERT INTO instructions(id, payload_json) VALUES(?, ?)");
      instructions.forEach((instruction) => insertInstruction.run(instruction.id, JSON.stringify(instruction)));
      this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('configurationRevision', ?)").run(String(revision));
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    this.#manifest = { ...this.#manifest, updatedAt: new Date().toISOString() };
    atomicWrite(join(this.root, "manifest.json"), `${JSON.stringify(this.#manifest, null, 2)}\n`);
    return this.getConfig();
  }

  saveRoles(roles: readonly RoleRecord[]): ProjectConfig {
    const revision = this.getConfig().configurationRevision + 1;
    const roleIds = new Set(roles.map((role) => role.id));
    const instructions = this.getConfig().instructions.filter((instruction) => roleIds.has(instruction.roleId));
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db.exec("DELETE FROM roles");
      const insertRole = this.#db.prepare("INSERT INTO roles(id, position, payload_json) VALUES(?, ?, ?)");
      roles.forEach((role, position) => insertRole.run(role.id, position, JSON.stringify(role)));
      this.#db.exec("DELETE FROM instructions");
      const insertInstruction = this.#db.prepare("INSERT INTO instructions(id, payload_json) VALUES(?, ?)");
      instructions.forEach((instruction) => insertInstruction.run(instruction.id, JSON.stringify(instruction)));
      this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('configurationRevision', ?)").run(String(revision));
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    this.touchManifest();
    return this.getConfig();
  }

  saveInstructions(instructions: readonly InstructionRecord[]): ProjectConfig {
    const config = this.getConfig();
    const programIds = new Set(config.programs.map((program) => program.id));
    const roleIds = new Set(config.roles.map((role) => role.id));
    for (const instruction of instructions) {
      if (!programIds.has(instruction.programId) || !roleIds.has(instruction.roleId)) {
        throw new Error("岗位指令必须关联当前 Show 中存在的节目和岗位。");
      }
    }
    const revision = config.configurationRevision + 1;
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db.exec("DELETE FROM instructions");
      const insert = this.#db.prepare("INSERT INTO instructions(id, payload_json) VALUES(?, ?)");
      instructions.forEach((instruction) => insert.run(instruction.id, JSON.stringify(instruction)));
      this.#db.prepare("INSERT OR REPLACE INTO project_meta(key, value) VALUES('configurationRevision', ?)").run(String(revision));
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    this.touchManifest();
    return this.getConfig();
  }

  private touchManifest(): void {
    this.#manifest = { ...this.#manifest, updatedAt: new Date().toISOString() };
    atomicWrite(join(this.root, "manifest.json"), `${JSON.stringify(this.#manifest, null, 2)}\n`);
  }

  saveRuntime(snapshot: RuntimeSnapshot): void {
    this.#db.prepare("INSERT OR REPLACE INTO runtimes(id, snapshot_json, updated_at) VALUES(?, ?, ?)").run(snapshot.runtimeId, JSON.stringify(snapshot), new Date().toISOString());
  }

  appendRuntimeEvent(event: RuntimeEvent): void {
    this.#db.prepare("INSERT INTO runtime_events(runtime_id, revision, event_json) VALUES(?, ?, ?)").run(event.runtimeId, event.revision, JSON.stringify(event));
  }

  commitRuntimeTransition(event: RuntimeEvent, snapshot: RuntimeSnapshot): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.appendRuntimeEvent(event);
      this.saveRuntime(snapshot);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  recoverLatestRuntime(baseId: string): RuntimeRecovery | null {
    const row = this.#db.prepare(
      "SELECT id FROM runtimes WHERE id = ? OR id GLOB ? ORDER BY updated_at DESC, rowid DESC LIMIT 1"
    ).get(baseId, `${baseId}-*`) as { id: string } | undefined;
    return row ? this.recoverRuntime(row.id) : null;
  }

  recoverRuntime(runtimeId: string): RuntimeRecovery | null {
    const row = this.#db.prepare("SELECT snapshot_json FROM runtimes WHERE id = ?").get(runtimeId) as { snapshot_json?: string } | undefined;
    if (!row?.snapshot_json) return null;
    const events = this.#db.prepare("SELECT event_json FROM runtime_events WHERE runtime_id = ? ORDER BY revision ASC").all(runtimeId) as Array<{ event_json: string }>;
    return { snapshot: JSON.parse(row.snapshot_json) as RuntimeSnapshot, events: events.map((item) => JSON.parse(item.event_json) as RuntimeEvent) };
  }

  resolveResource(relativePath: string): string {
    const rel = relativeResourcePath(this.root, join(this.root, "resources", relativePath));
    return join(this.root, "resources", rel);
  }

  scanResources(): readonly ResourceRecord[] {
    const root = join(this.root, "resources");
    const files: string[] = [];
    const visit = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) visit(path);
        else if (entry.isFile()) files.push(path);
      }
    };
    visit(root);
    const records = files.map((path) => this.resourceRecord(path));
    const upsert = this.#db.prepare("INSERT OR REPLACE INTO resources(id, relative_path, payload_json) VALUES(?, ?, ?)");
    for (const record of records) upsert.run(record.id, record.relativePath, JSON.stringify(record));
    return records;
  }

  importExternalFile(sourcePath: string): ResourceRecord {
    const source = resolve(sourcePath);
    if (!existsSync(source) || !statSync(source).isFile()) throw new Error("只能导入一个存在的文件。");
    const kind = resourceKind(source);
    const targetDirectory = join(this.root, "resources", kind.toLowerCase());
    mkdirSync(targetDirectory, { recursive: true });
    const safeName = source.replaceAll("\\", "/").split("/").pop()!.replace(/[^\w.\-\u4e00-\u9fff ]/g, "_");
    const target = join(targetDirectory, `${randomUUID()}-${safeName}`);
    copyFileSync(source, target);
    const record = this.resourceRecord(target, kind);
    this.#db.prepare("INSERT INTO resources(id, relative_path, payload_json) VALUES(?, ?, ?)").run(record.id, record.relativePath, JSON.stringify(record));
    return record;
  }

  private resourceRecord(path: string, forcedKind?: ResourceKind): ResourceRecord {
    const bytes = readFileSync(path);
    const relativePath = relativeResourcePath(this.root, path);
    const kind = forcedKind ?? resourceKind(path);
    return {
      id: createHash("sha256").update(relativePath).digest("hex").slice(0, 32),
      kind,
      displayName: relativePath.split("/").pop() ?? relativePath,
      relativePath,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sizeBytes: bytes.byteLength,
      validationStatus: "VALID"
    };
  }

  close(): void {
    this.#db.close();
  }
}

function migrateProgramPoster(program: RuntimeProgram): RuntimeProgram {
  if (program.preStartBehavior !== "POSTER") return program;
  const path = normalizeStagePath(program.mainStageLabel);
  return { ...program, preStartBehavior: "IMAGE", preStartImagePath: isStageImage(path) ? path : "" };
}

function normalizeStagePath(path: unknown): string {
  return typeof path === "string" ? path.trim().replaceAll("\\", "/") : "";
}

function normalizeTerminalAccessConfig(config: TerminalAccessConfig, strict = false): TerminalAccessConfig {
  if (config?.mode !== "FIXED") return DEFAULT_TERMINAL_ACCESS_CONFIG;
  const code = String(config.fixedJoinCode ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    if (strict) throw new Error("固定加入码必须是 6 位英文字母或数字。");
    return DEFAULT_TERMINAL_ACCESS_CONFIG;
  }
  return { mode: "FIXED", fixedJoinCode: code };
}
