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

  it("migrates version 7 barrage settings with Bilibili defaults", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "migration-v7.showos");
    try {
      const store = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      store.close();
      const db = new DatabaseSync(join(root, "show.db"));
      const legacy = { ...DEFAULT_BARRAGE_CONFIG } as Record<string, unknown>;
      delete legacy.bilibiliEnabled;
      delete legacy.bilibiliRoomId;
      db.prepare("UPDATE project_meta SET value = ? WHERE key = 'barrageConfig'").run(JSON.stringify(legacy));
      db.prepare("UPDATE schema_meta SET value = '7' WHERE key = 'version'").run();
      db.close();

      const migrated = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      expect(migrated.getConfig().barrageConfig).toMatchObject({ bilibiliEnabled: false, bilibiliRoomId: "" });
      migrated.close();
    } finally {
      removeTestProject(root);
    }
  });

  it("preserves a version 8 dictionary and persists the NapCat and filter switches", () => {
    const root = join(mkdtempSync(join(tmpdir(), "showos-store-")), "migration-v8.showos");
    try {
      ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1)).close();
      const db = new DatabaseSync(join(root, "show.db"));
      db.prepare("UPDATE project_meta SET value = ? WHERE key = 'barrageConfig'").run(JSON.stringify({ blockedWords: ["旧词"] }));
      db.prepare("UPDATE schema_meta SET value = '8' WHERE key = 'version'").run();
      db.close();

      const upgraded = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      const config = upgraded.getConfig().barrageConfig;
      expect(config).toMatchObject({ napCatEnabled: false, napCatGroupId: "", blockedWordsEnabled: true, blockedWords: ["旧词"] });
      upgraded.saveBarrageConfig({ ...config, napCatEnabled: true, napCatGroupId: "000123", blockedWordsEnabled: false });
      upgraded.close();
      const reopened = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      expect(reopened.getConfig().barrageConfig).toMatchObject({ napCatEnabled: true, napCatGroupId: "123", blockedWordsEnabled: false, blockedWords: ["旧词"] });
      reopened.close();
    } finally {
      removeTestProject(root);
    }
  });

  it("creates a new .show and opens old .showos directories without overwriting or creating on switch", () => {
    const parent = mkdtempSync(join(tmpdir(), "showos-create-"));
    const project = join(parent, "新年.SHOW");
    const legacy = join(parent, "旧工程.showos");
    try {
      const created = ProjectStore.open(project, DEMO_PROGRAMS.slice(0, 1), { mode: "create", defaultBlockedWords: ["默认词"] });
      expect(created.getConfig()).toMatchObject({ manifest: { name: "新年" }, barrageConfig: { blockedWords: ["默认词"] } });
      const projectId = created.getConfig().manifest.projectId;
      created.close();
      expect(() => ProjectStore.open(project, [], { mode: "create" })).toThrow(/已存在/);
      expect(() => ProjectStore.open(legacy, [], { mode: "existing" })).toThrow(/缺少/);
      ProjectStore.open(legacy, DEMO_PROGRAMS.slice(0, 1), { mode: "create" }).close();
      const reopened = ProjectStore.open(project, [], { mode: "existing" });
      expect(reopened.getConfig().manifest.projectId).toBe(projectId);
      reopened.close();
    } finally {
      removeTestProject(parent);
    }
  });

  it("seeds empty version 9 dictionaries once and preserves custom dictionaries and switches", () => {
    const parent = mkdtempSync(join(tmpdir(), "showos-dictionary-"));
    try {
      for (const blockedWords of [[], ["手动配置"]]) {
        const root = join(parent, `${blockedWords.length}.showos`);
        ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1)).close();
        const db = new DatabaseSync(join(root, "show.db"));
        db.prepare("UPDATE project_meta SET value = ? WHERE key = 'barrageConfig'").run(JSON.stringify({ blockedWordsEnabled: false, blockedWords }));
        db.prepare("UPDATE schema_meta SET value = '9' WHERE key = 'version'").run();
        db.close();
        const migrated = ProjectStore.open(root, [], { mode: "existing", defaultBlockedWords: ["迁移词"] });
        const config = migrated.getConfig().barrageConfig;
        expect(config).toMatchObject({ blockedWordsEnabled: false, blockedWords: blockedWords.length ? blockedWords : ["迁移词"] });
        migrated.saveBarrageConfig({ ...config, blockedWords: [] });
        migrated.close();
        const reopened = ProjectStore.open(root, [], { mode: "existing", defaultBlockedWords: ["迁移词"] });
        expect(reopened.getConfig().barrageConfig.blockedWords).toEqual([]);
        reopened.close();
      }
    } finally {
      removeTestProject(parent);
    }
  });

  it("clamps program estimates and saves an independent project copy with its resources", () => {
    const parent = mkdtempSync(join(tmpdir(), "showos-save-"));
    const original = join(parent, "original.show");
    const copy = join(parent, "copy.show");
    try {
      const store = ProjectStore.open(original, DEMO_PROGRAMS.slice(0, 2));
      writeFileSync(join(original, "resources", "cue.txt"), "cue");
      const programs = store.getConfig().programs.map((program, index) => ({ ...program, expectedDurationMs: index === 0 ? 0 : 10_000_000 }));
      store.savePrograms(programs);
      expect(store.save().programs.map((program) => program.expectedDurationMs)).toEqual([1000, 9999000]);
      store.saveAs(copy);
      expect(() => store.saveAs(copy)).toThrow(/已存在/);
      const cloned = ProjectStore.open(copy, [], { mode: "existing" });
      expect(cloned.getConfig().manifest).toMatchObject({ name: "copy" });
      expect(cloned.getConfig().manifest.projectId).not.toBe(store.getConfig().manifest.projectId);
      expect(cloned.getConfig().programs).toEqual(store.getConfig().programs);
      expect(cloned.scanResources().map((resource) => resource.relativePath)).toEqual(["cue.txt"]);
      cloned.close();
      store.close();
    } finally {
      removeTestProject(parent);
    }
  });

  it("persists independent secondary settings when locked and unlocked again", () => {
    const parent = mkdtempSync(join(tmpdir(), "showos-secondary-"));
    try {
      const root = join(parent, "stage.show");
      const store = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      const before = store.getConfig();
      expect(before.secondaryStageConfig.unlocked).toBe(false);
      writeFileSync(join(root, "resources", "side.webm"), "测试文件");
      const first = { ...before.secondaryStageConfig.programs[0]!, mainStageLabel: "side.webm" };
      const programs = [{ ...first, id: "second", name: "片尾" }, first];
      const opened = store.saveSecondaryStageConfig({ ...before.secondaryStageConfig, unlocked: true, programs });
      expect(opened.configurationRevision).toBe(before.configurationRevision);
      expect(opened.secondaryStageConfig.configurationRevision).toBe(before.secondaryStageConfig.configurationRevision + 1);
      store.saveSecondaryStageConfig({ ...opened.secondaryStageConfig, unlocked: false });
      store.close();

      const reopened = ProjectStore.open(root, [], { mode: "existing" });
      const stage = reopened.getConfig().secondaryStageConfig;
      expect(stage).toEqual({ ...opened.secondaryStageConfig, unlocked: false });
      expect(reopened.saveSecondaryStageConfig({ ...stage, unlocked: true }).secondaryStageConfig).toEqual(opened.secondaryStageConfig);
      expect(() => reopened.saveSecondaryStageConfig({ ...stage, programs: [{ ...first, mainStageLabel: "../manifest.json" }] })).toThrow();
      expect(() => reopened.saveSecondaryStageConfig({ ...stage, programs: [first, first] })).toThrow(/重复/);
      reopened.close();
    } finally {
      removeTestProject(parent);
    }
  });

  it("migrates the v13 default and last selected secondary resources to programs", () => {
    const parent = mkdtempSync(join(tmpdir(), "showos-secondary-v13-"));
    try {
      const root = join(parent, "stage.show");
      const store = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      const config = store.getConfig();
      const initial = createRuntimeSnapshot({
        projectId: config.manifest.projectId,
        showName: config.manifest.name,
        configurationRevision: config.configurationRevision,
        programs: config.programs
      }, `runtime-${config.manifest.projectId}-rehearsal`);
      const transition = transitionRuntime(initial, { type: "CONTROL_SECONDARY_STAGE", action: "PLAY", resourcePath: "last.webm" }, { now: new Date().toISOString() });
      store.saveRuntime(transition.snapshot);
      store.close();
      const db = new DatabaseSync(join(root, "show.db"));
      db.prepare("UPDATE schema_meta SET value = '13' WHERE key = 'version'").run();
      db.prepare("UPDATE project_meta SET value = ? WHERE key = 'secondaryStageConfig'").run(JSON.stringify({ unlocked: true, resourcePath: "old\\first.webm" }));
      db.close();

      const reopened = ProjectStore.open(root, [], { mode: "existing" });
      const stage = reopened.getConfig().secondaryStageConfig;
      expect(stage.unlocked).toBe(true);
      expect(stage.programs.map((program) => program.mainStageLabel)).toEqual(["old/first.webm", "last.webm"]);
      expect(reopened.recoverRuntime(initial.runtimeId)?.snapshot).toEqual(transition.snapshot);
      reopened.close();
    } finally {
      removeTestProject(parent);
    }
  });

  it("persists the Show cover and separate program phase images in a portable copy", () => {
    const parent = mkdtempSync(join(tmpdir(), "showos-cover-"));
    try {
      const root = join(parent, "original.show");
      const copy = join(parent, "copy.show");
      const store = ProjectStore.open(root, DEMO_PROGRAMS.slice(0, 1));
      const before = store.getConfig();
      expect(before.coverImagePath).toBe("");
      for (const file of ["cover.png", "opening.webp", "closing.jpg", "video.webm"]) {
        writeFileSync(join(root, "resources", file), file);
      }
      expect(() => store.saveCoverImage("video.webm")).toThrow(/图片/);
      expect(() => store.saveCoverImage("../outside.png")).toThrow();
      const withCover = store.saveCoverImage("cover.png");
      expect(withCover.configurationRevision).toBe(before.configurationRevision + 1);
      expect(withCover.secondaryStageConfig.configurationRevision).toBe(before.secondaryStageConfig.configurationRevision + 1);
      expect(store.saveCoverImage("cover.png").configurationRevision).toBe(withCover.configurationRevision);

      const first = { ...before.programs[0]!, preStartBehavior: "IMAGE", preStartImagePath: "opening.webp", postEndBehavior: "SHOW_COVER" } as const;
      expect(() => store.savePrograms([{ ...first, preStartImagePath: "video.webm" }])).toThrow(/图片/);
      expect(store.savePrograms([first]).programs[0]).toMatchObject(first);
      const secondary = withCover.secondaryStageConfig;
      const secondaryProgram = { ...secondary.programs[0]!, postEndBehavior: "IMAGE", postEndImagePath: "closing.jpg" } as const;
      expect(() => store.saveSecondaryStageConfig({ ...secondary, programs: [{ ...secondaryProgram, postEndImagePath: "missing.jpg" }] })).toThrow();
      store.saveSecondaryStageConfig({ ...secondary, programs: [secondaryProgram] });
      store.saveAs(copy);
      store.close();

      const restored = ProjectStore.open(copy, [], { mode: "existing" });
      const config = restored.getConfig();
      expect(config.coverImagePath).toBe("cover.png");
      expect(config.programs[0]).toMatchObject(first);
      expect(config.secondaryStageConfig.programs[0]).toMatchObject(secondaryProgram);
      expect(restored.scanResources().some((resource) => resource.relativePath === "cover.png" && resource.kind === "IMAGE")).toBe(true);
      expect(restored.saveCoverImage("").coverImagePath).toBe("");
      restored.close();
    } finally {
      removeTestProject(parent);
    }
  });

  it("migrates v14 poster settings without changing stored Runtime snapshots", () => {
    const parent = mkdtempSync(join(tmpdir(), "showos-cover-v14-"));
    try {
      const root = join(parent, "stage.show");
      const oldProgram = { ...DEMO_PROGRAMS[0]!, preStartBehavior: "POSTER", mainStageLabel: "poster.png" } as const;
      const old = ProjectStore.open(root, [oldProgram]);
      const config = old.getConfig();
      const snapshot = createRuntimeSnapshot({
        projectId: config.manifest.projectId, showName: config.manifest.name, configurationRevision: config.configurationRevision, programs: [oldProgram]
      });
      old.saveRuntime(snapshot);
      old.close();
      const db = new DatabaseSync(join(root, "show.db"));
      db.prepare("UPDATE schema_meta SET value = '14' WHERE key = 'version'").run();
      db.prepare("DELETE FROM project_meta WHERE key = 'coverImagePath'").run();
      db.close();

      const upgraded = ProjectStore.open(root, [], { mode: "existing" });
      expect(upgraded.getConfig()).toMatchObject({
        coverImagePath: "", configurationRevision: config.configurationRevision + 1,
        programs: [{ preStartBehavior: "IMAGE", preStartImagePath: "poster.png" }]
      });
      expect(upgraded.recoverRuntime(snapshot.runtimeId)?.snapshot).toEqual(snapshot);
      upgraded.close();
    } finally {
      removeTestProject(parent);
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
