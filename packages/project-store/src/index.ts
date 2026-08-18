import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve, relative, sep } from "node:path";
import { DEFAULT_BARRAGE_CONFIG, normalizeBarrageConfig, type BarrageConfig, type BarrageControlEvent, type RuntimeEvent, type RuntimeProgram, type RuntimeSnapshot } from "@showos/domain";

export const PROJECT_FORMAT = "showos-project" as const;
export const PROJECT_FORMAT_VERSION = 1;
export const DATABASE_SCHEMA_VERSION = 7;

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

export interface ProjectConfig {
  readonly manifest: ProjectManifest;
  readonly projectPath: string;
  readonly description: string;
  readonly configurationRevision: number;
  readonly programs: readonly RuntimeProgram[];
  readonly roles: readonly RoleRecord[];
  readonly instructions: readonly InstructionRecord[];
  readonly barrageConfig: BarrageConfig;
  readonly terminalAccessConfig: TerminalAccessConfig;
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
  if (!resolved.toLowerCase().endsWith(".showos")) {
    throw new Error("ShowOS 项目目录必须以 .showos 结尾。");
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
  if (["png", "jpg", "jpeg", "webp", "gif"].includes(extension)) return "IMAGE";
  if (["html", "htm"].includes(extension)) return "HTML_WIDGET";
  return "TEXT";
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

  static open(projectRoot: string, fallback: readonly RuntimeProgram[]): ProjectStore {
    const root = assertProjectPath(projectRoot);
    mkdirSync(join(root, "resources"), { recursive: true });
    mkdirSync(join(root, "runtime", "exports"), { recursive: true });
    mkdirSync(join(root, "backups"), { recursive: true });
    const manifestPath = join(root, "manifest.json");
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
        name: basename(root, ".showos") || "未命名演出",
        createdAt: now,
        updatedAt: now
      };
      atomicWrite(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const db = new DatabaseSync(join(root, "show.db"));
    const store = new ProjectStore(root, db, manifest);
    store.migrate();
    if (store.countPrograms() === 0) store.savePrograms(fallback);
    return store;
  }

  private migrate(): void {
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
  }

  private countPrograms(): number {
    const row = this.#db.prepare("SELECT COUNT(*) AS count FROM programs").get() as { count: number };
    return Number(row.count);
  }

  getConfig(): ProjectConfig {
    const descriptionRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'description'").get() as { value?: string } | undefined;
    const revisionRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'configurationRevision'").get() as { value?: string } | undefined;
    const barrageRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'barrageConfig'").get() as { value?: string } | undefined;
    const terminalAccessRow = this.#db.prepare("SELECT value FROM project_meta WHERE key = 'terminalAccessConfig'").get() as { value?: string } | undefined;
    const rows = this.#db.prepare("SELECT payload_json FROM programs ORDER BY position ASC").all() as Array<{ payload_json: string }>;
    const roleRows = this.#db.prepare("SELECT payload_json FROM roles ORDER BY position ASC").all() as Array<{ payload_json: string }>;
    const instructionRows = this.#db.prepare("SELECT payload_json FROM instructions ORDER BY id ASC").all() as Array<{ payload_json: string }>;
    return {
      manifest: this.#manifest,
      projectPath: this.root,
      description: descriptionRow?.value ?? "",
      configurationRevision: Number(revisionRow?.value ?? 1),
      programs: rows.map((row) => JSON.parse(row.payload_json) as RuntimeProgram),
      roles: roleRows.map((row) => JSON.parse(row.payload_json) as RoleRecord),
      instructions: instructionRows.map((row) => JSON.parse(row.payload_json) as InstructionRecord),
      barrageConfig: normalizeBarrageConfig(JSON.parse(barrageRow?.value ?? JSON.stringify(DEFAULT_BARRAGE_CONFIG)) as BarrageConfig),
      terminalAccessConfig: normalizeTerminalAccessConfig(JSON.parse(terminalAccessRow?.value ?? JSON.stringify(DEFAULT_TERMINAL_ACCESS_CONFIG)) as TerminalAccessConfig)
    };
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
    const revision = this.getConfig().configurationRevision + 1;
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db.exec("DELETE FROM programs");
      const insert = this.#db.prepare("INSERT INTO programs(id, position, payload_json) VALUES(?, ?, ?)");
      programs.forEach((program, position) => insert.run(program.id, position, JSON.stringify(program)));
      const programIds = new Set(programs.map((program) => program.id));
      const instructions = this.getConfig().instructions.filter((instruction) => programIds.has(instruction.programId));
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

function normalizeTerminalAccessConfig(config: TerminalAccessConfig, strict = false): TerminalAccessConfig {
  if (config?.mode !== "FIXED") return DEFAULT_TERMINAL_ACCESS_CONFIG;
  const code = String(config.fixedJoinCode ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    if (strict) throw new Error("固定加入码必须是 6 位英文字母或数字。");
    return DEFAULT_TERMINAL_ACCESS_CONFIG;
  }
  return { mode: "FIXED", fixedJoinCode: code };
}
