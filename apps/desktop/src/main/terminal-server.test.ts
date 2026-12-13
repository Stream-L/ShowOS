import { afterEach, describe, expect, it } from "vitest";
import { createDemoRuntime, DEFAULT_BARRAGE_CONFIG, transitionRuntime, type RuntimeSnapshot } from "@showos/domain";
import { DEFAULT_SECONDARY_STAGE_CONFIG, type InstructionRecord, type ProjectConfig, type RoleRecord } from "@showos/project-store";
import { TerminalServer, type TerminalInstruction } from "./terminal-server.js";

const role: RoleRecord = {
  id: "role-lighting",
  name: "灯光",
  description: "灯光控制岗位",
  terminalVisibility: {
    currentTiming: true,
    nextProgram: true,
    instructions: true,
    mainOutputPreview: false
  }
};

function projectConfig(snapshot: RuntimeSnapshot, roles: readonly RoleRecord[] = [], instructions: readonly InstructionRecord[] = []): ProjectConfig {
  return {
    manifest: {
      format: "showos-project",
      formatVersion: 1,
      projectId: "project-test",
      name: snapshot.showName,
      createdAt: "2026-08-07T00:00:00.000Z",
      updatedAt: "2026-08-07T00:00:00.000Z"
    },
    projectPath: "C:\\test.showos",
    description: "",
    coverImagePath: "",
    configurationRevision: snapshot.configurationRevision,
    programs: snapshot.programs,
    roles,
    instructions,
    barrageConfig: DEFAULT_BARRAGE_CONFIG,
    terminalAccessConfig: { mode: "RANDOM", fixedJoinCode: null },
    secondaryStageConfig: DEFAULT_SECONDARY_STAGE_CONFIG
  };
}

describe("TerminalServer", () => {
  let server: TerminalServer | null = null;

  afterEach(() => {
    server?.close();
    server = null;
  });

  it("persists the join code and Role selection in the terminal page", async () => {
    const snapshot = createDemoRuntime();
    server = new TerminalServer(() => snapshot, () => projectConfig(snapshot, [role]));
    const info = await server.listen("127.0.0.1", 0);

    const pageResponse = await fetch(info.url);
    const html = await pageResponse.text();
    expect(html).toContain("localStorage.getItem(codeKey)");
    expect(html).toContain("localStorage.getItem(roleKey)");
    expect(html).toContain("选择岗位");
    expect(html).toContain("showOSServerClockOffset");
    expect(html).toContain("查询节目预计开始时间");

    const rolesResponse = await fetch(`${info.url}/api/roles?code=${info.joinCode}`);
    expect(rolesResponse.status).toBe(200);
    expect(Number(rolesResponse.headers.get("x-showos-server-time"))).toBeGreaterThan(0);
    await expect(rolesResponse.json()).resolves.toMatchObject({
      protocolVersion: 1,
      roles: [{ id: role.id, name: role.name }]
    });
  });

  it("blocks terminal entry when the Show has no Roles", async () => {
    const snapshot = createDemoRuntime();
    server = new TerminalServer(() => snapshot, () => projectConfig(snapshot));
    const info = await server.listen("127.0.0.1", 0);

    const rolesResponse = await fetch(`${info.url}/api/roles?code=${info.joinCode}`);
    await expect(rolesResponse.json()).resolves.toMatchObject({ roles: [] });

    const terminalResponse = await fetch(`${info.url}/api/terminal?code=${info.joinCode}&roleId=${role.id}`);
    expect(terminalResponse.status).toBe(409);
    await expect(terminalResponse.json()).resolves.toEqual({ error: "roles_empty" });
  });

  it("returns only the selected Role's applicable instructions", async () => {
    const snapshot = createDemoRuntime();
    const currentProgramId = snapshot.programs[snapshot.state.currentProgramIndex]!.id;
    const instructions: readonly InstructionRecord[] = [
      { id: "ready-light", programId: currentProgramId, roleId: role.id, triggerPhase: "PROGRAM_READY", priority: "IMPORTANT", summary: "准备灯光", details: "检查灯光场景" },
      { id: "active-light", programId: currentProgramId, roleId: role.id, triggerPhase: "PROGRAM_ACTIVE", priority: "NORMAL", summary: "执行灯光", details: "" },
      { id: "other-role", programId: currentProgramId, roleId: "role-audio", triggerPhase: "PROGRAM_READY", priority: "NORMAL", summary: "不应公开", details: "" }
    ];
    const audioRole: RoleRecord = { ...role, id: "role-audio", name: "音响" };
    server = new TerminalServer(() => snapshot, () => projectConfig(snapshot, [role, audioRole], instructions));
    const info = await server.listen("127.0.0.1", 0);

    const response = await fetch(`${info.url}/api/terminal?code=${info.joinCode}&roleId=${role.id}`);
    const payload = await response.json() as { instructions: InstructionRecord[]; runtime: { programStatus: string; currentProgram: { number: number }; nextProgram: { number: number } | null; programs: Array<{ id: string; number: number; estimatedDurationMs: number }> } };
    expect(response.status).toBe(200);
    expect(payload.runtime.programStatus).toBe("READY");
    expect(payload.instructions.map((instruction) => instruction.id)).toEqual(["ready-light"]);
    expect(payload.runtime.currentProgram.number).toBe(snapshot.state.currentProgramIndex + 1);
    expect(payload.runtime.nextProgram?.number).toBe(snapshot.state.currentProgramIndex + 2);
    expect(payload.runtime.programs).toHaveLength(snapshot.programs.length);
    expect(payload.runtime.programs.map((program) => program.number)).toEqual(snapshot.programs.map((_program, index) => index + 1));
    expect(payload.runtime.programs.every((program) => program.estimatedDurationMs > 0)).toBe(true);
  });

  it("labels a next Program preload instruction with its source Program", async () => {
    const snapshot = transitionRuntime(createDemoRuntime(), { type: "START_PROGRAM" }, { now: "2026-08-07T12:00:00.000Z" }).snapshot;
    const nextIndex = snapshot.state.currentProgramIndex + 1;
    const nextProgram = snapshot.programs[nextIndex]!;
    const instruction: InstructionRecord = {
      id: "next-program-call",
      programId: nextProgram.id,
      roleId: role.id,
      triggerPhase: "PREVIOUS_PROGRAM_ACTIVE",
      priority: "IMPORTANT",
      summary: "下一节目演员候场",
      details: "从舞台右侧候场"
    };
    server = new TerminalServer(() => snapshot, () => projectConfig(snapshot, [role], [instruction]));
    const info = await server.listen("127.0.0.1", 0);

    const response = await fetch(`${info.url}/api/terminal?code=${info.joinCode}&roleId=${role.id}`);
    const payload = await response.json() as { instructions: TerminalInstruction[] };

    expect(payload.instructions).toHaveLength(1);
    expect(payload.instructions[0]).toMatchObject({
      sourceProgramNumber: nextIndex + 1,
      sourceProgramName: nextProgram.name,
      phaseLabel: "上一节目运行时"
    });
    expect(payload.instructions[0]?.sourceLabel).toContain(`来自节目 ${String(nextIndex + 1).padStart(2, "0")}：${nextProgram.name}`);
  });

  it("broadcasts authoritative Runtime changes and invalidates a deleted Role", async () => {
    let snapshot = createDemoRuntime();
    let config = projectConfig(snapshot, [role]);
    server = new TerminalServer(() => snapshot, () => config);
    const info = await server.listen("127.0.0.1", 0);
    const controller = new AbortController();
    const response = await fetch(`${info.url}/api/terminal/stream?code=${info.joinCode}&roleId=${role.id}`, { signal: controller.signal });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();

    const first = decoder.decode((await reader.read()).value);
    expect(first).toContain('"programStatus":"READY"');

    snapshot = transitionRuntime(snapshot, { type: "START_PROGRAM" }, { now: "2026-08-07T12:00:00.000Z" }).snapshot;
    server.broadcast(snapshot);
    const second = decoder.decode((await reader.read()).value);
    expect(second).toContain('"programStatus":"PLAYING"');
    expect(second).toContain(`"revision":${snapshot.revision}`);

    config = projectConfig(snapshot, []);
    server.broadcast(snapshot);
    const third = decoder.decode((await reader.read()).value);
    expect(third).toContain("event: role-invalid");
    expect(third).toContain("roles_empty");

    controller.abort();
  });

  it("rejects an invalid join code without exposing terminal state", async () => {
    const snapshot = createDemoRuntime();
    server = new TerminalServer(() => snapshot, () => projectConfig(snapshot, [role]));
    const info = await server.listen("127.0.0.1", 0);

    const response = await fetch(`${info.url}/api/roles?code=WRONG`);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "invalid_join_code" });
  });
});
