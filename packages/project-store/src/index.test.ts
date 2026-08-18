import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { DEFAULT_BARRAGE_CONFIG, DEMO_PROGRAMS, createRuntimeSnapshot, transitionRuntime } from "@showos/domain";
import { DATABASE_SCHEMA_VERSION, ProjectStore } from "./index.js";

function removeTestProject(root: string): void {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  } catch (error) {
    // Node's Windows SQLite handle can outlive DatabaseSync.close() until the test worker exits.
    if ((error as NodeJS.ErrnoException).code !== "EBUSY") throw error;
  }
}

describe("ProjectStore", () => {
  it("persists project configuration and recovers Runtime events", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "show.showos");
    try {
      const store = ProjectStore.open(root, DEMO_PROGRAMS);
      const config = store.getConfig();
      expect(config.programs).toHaveLength(DEMO_PROGRAMS.length);
      const edited = store.savePrograms([{ ...DEMO_PROGRAMS[0]!, name: "持久化节目" }, ...DEMO_PROGRAMS.slice(1)]);
      expect(edited.configurationRevision).toBeGreaterThan(config.configurationRevision);
      const snapshot = createRuntimeSnapshot({ projectId: config.manifest.projectId, showName: edited.manifest.name, configurationRevision: edited.configurationRevision, programs: edited.programs });
      const transition = transitionRuntime(snapshot, { type: "START_PROGRAM" }, { now: new Date().toISOString(), eventId: "event-test" });
      store.commitRuntimeTransition(transition.event, transition.snapshot);
      store.close();
      const reopened = ProjectStore.open(root, DEMO_PROGRAMS);
      expect(reopened.getConfig().programs[0]?.name).toBe("持久化节目");
      const recovery = reopened.recoverRuntime(snapshot.runtimeId);
      expect(recovery?.snapshot.state.programStatus).toBe("PLAYING");
      expect(recovery?.events).toHaveLength(1);
      reopened.close();
    } finally {
      removeTestProject(root);
    }
  });

  it("rejects resource paths outside the project", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "show.showos");
    try {
      const store = ProjectStore.open(root, DEMO_PROGRAMS);
      expect(() => store.resolveResource("..\\outside.mp4")).toThrow();
      store.close();
    } finally {
      removeTestProject(root);
    }
  });

  it("copies imported resources into the project and hashes them", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "show.showos");
    const external = join(mkdtempSync(join(tmpdir(), "showos-source-")), "cue.txt");
    try {
      writeFileSync(external, "cue", "utf8");
      const store = ProjectStore.open(root, DEMO_PROGRAMS);
      const record = store.importExternalFile(external);
      expect(record.kind).toBe("TEXT");
      expect(record.relativePath.startsWith("text/")).toBe(true);
      expect(record.sha256).toHaveLength(64);
      expect(store.scanResources()).toHaveLength(1);
      store.close();
    } finally {
      removeTestProject(root);
      rmSync(external, { force: true });
    }
  });

  it("migrates legacy Runtime clocks without changing elapsed time", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "show.showos");
    try {
      const store = ProjectStore.open(root, DEMO_PROGRAMS);
      const config = store.getConfig();
      const snapshot = createRuntimeSnapshot({ projectId: config.manifest.projectId, showName: config.manifest.name, configurationRevision: config.configurationRevision, programs: config.programs });
      store.saveRuntime(snapshot);
      store.close();
      const db = new DatabaseSync(join(root, "show.db"));
      const legacy = { ...snapshot, state: { status: snapshot.state.status, programStatus: snapshot.state.programStatus, currentProgramIndex: snapshot.state.currentProgramIndex, elapsedMs: 1_250 } };
      db.prepare("UPDATE runtimes SET snapshot_json = ? WHERE id = ?").run(JSON.stringify(legacy), snapshot.runtimeId);
      db.prepare("UPDATE schema_meta SET value = '2' WHERE key = 'version'").run();
      db.close();
      const migrated = ProjectStore.open(root, DEMO_PROGRAMS);
      expect(migrated.recoverRuntime(snapshot.runtimeId)?.snapshot.state).toMatchObject({ elapsedMs: 1_250, activeSince: null });
      migrated.close();
    } finally {
      removeTestProject(root);
    }
  });

  it("persists Roles and Instructions and removes orphaned Instructions", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "roles.showos");
    try {
      const store = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 2));
      const role = {
        id: "role-lighting",
        name: "灯光",
        description: "灯光执行",
        terminalVisibility: { currentTiming: true, nextProgram: true, instructions: true, mainOutputPreview: false }
      } as const;
      store.saveRoles([role]);
      store.saveInstructions([{
        id: "instruction-lighting",
        programId: DEMO_PROGRAMS[0]!.id,
        roleId: role.id,
        triggerPhase: "PROGRAM_ACTIVE",
        priority: "IMPORTANT",
        summary: "切换主场灯光",
        details: "音乐开始后执行"
      }]);
      expect(store.getConfig()).toMatchObject({ roles: [{ id: role.id }], instructions: [{ id: "instruction-lighting" }] });

      store.savePrograms([DEMO_PROGRAMS[1]!]);
      expect(store.getConfig().instructions).toHaveLength(0);
      store.close();

      const reopened = ProjectStore.open(root, DEMO_PROGRAMS);
      expect(reopened.getConfig().roles[0]?.name).toBe("灯光");
      expect(reopened.getConfig().instructions).toHaveLength(0);
      reopened.close();
    } finally {
      removeTestProject(root);
    }
  });

  it("migrates schema version 3 projects with Role and Instruction tables", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "migration.showos");
    try {
      const store = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      store.close();
      const db = new DatabaseSync(join(root, "show.db"));
      db.exec("DROP TABLE roles; DROP TABLE instructions;");
      db.prepare("UPDATE schema_meta SET value = '3' WHERE key = 'version'").run();
      db.close();

      const migrated = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      expect(migrated.getConfig()).toMatchObject({ roles: [], instructions: [] });
      migrated.close();
    } finally {
      removeTestProject(root);
    }
  });

  it("migrates version 4 projects with the default barrage configuration", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "migration-v4.showos");
    try {
      const store = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      store.close();
      const db = new DatabaseSync(join(root, "show.db"));
      db.prepare("DELETE FROM project_meta WHERE key = 'barrageConfig'").run();
      db.exec("DROP TABLE barrage_control_events;");
      db.prepare("UPDATE schema_meta SET value = '4' WHERE key = 'version'").run();
      db.close();

      const migrated = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      expect(migrated.getConfig().barrageConfig).toEqual(DEFAULT_BARRAGE_CONFIG);
      migrated.close();
      const migratedDb = new DatabaseSync(join(root, "show.db"));
      expect(migratedDb.prepare("SELECT value FROM schema_meta WHERE key = 'version'").get()).toMatchObject({ value: String(DATABASE_SCHEMA_VERSION) });
      expect(migratedDb.prepare("SELECT COUNT(*) AS count FROM barrage_control_events").get()).toMatchObject({ count: 0 });
      migratedDb.close();
    } finally {
      removeTestProject(root);
    }
  });

  it("persists normalized barrage configuration and control events", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "barrage.showos");
    try {
      const store = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      const before = store.getConfig().configurationRevision;
      const saved = store.saveBarrageConfig({ ...DEFAULT_BARRAGE_CONFIG, maxLength: 999, blockedWords: [" spam ", "spam", ""] });
      expect(saved.configurationRevision).toBe(before + 1);
      expect(saved.barrageConfig).toMatchObject({ maxLength: 200, blockedWords: ["spam"] });
      store.appendBarrageControlEvent({ id: "barrage-event-1", runtimeId: "runtime-1", revision: 1, type: "SHOW", occurredAt: "2026-08-09T00:00:00.000Z", actor: "OPERATOR" });
      expect(store.getBarrageControlEvents("runtime-1")).toMatchObject([{ id: "barrage-event-1", type: "SHOW" }]);
      store.close();

      const reopened = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      expect(reopened.getConfig().barrageConfig).toMatchObject({ maxLength: 200, blockedWords: ["spam"] });
      expect(reopened.getBarrageControlEvents("runtime-1")).toHaveLength(1);
      reopened.close();
    } finally {
      removeTestProject(root);
    }
  });

  it("migrates and persists a fixed staff terminal join code", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "terminal-code.showos");
    try {
      const store = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      expect(store.getConfig().terminalAccessConfig).toEqual({ mode: "RANDOM", fixedJoinCode: null });
      expect(store.saveTerminalAccessConfig({ mode: "FIXED", fixedJoinCode: "stage1" }).terminalAccessConfig).toEqual({ mode: "FIXED", fixedJoinCode: "STAGE1" });
      expect(() => store.saveTerminalAccessConfig({ mode: "FIXED", fixedJoinCode: "bad" })).toThrow(/6 位/);
      store.close();

      const reopened = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      expect(reopened.getConfig().terminalAccessConfig).toEqual({ mode: "FIXED", fixedJoinCode: "STAGE1" });
      reopened.close();
    } finally {
      removeTestProject(root);
    }
  });
});
