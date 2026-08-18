import type { RuntimeProgram, RuntimeSnapshot } from "./runtime.js";

export const DEMO_PROGRAMS: readonly RuntimeProgram[] = [
  {
    id: "program-opening-countdown",
    name: "开场倒计时",
    category: "开场短片",
    runMode: "MEDIA_DRIVEN",
    expectedDurationMs: 60_000,
    startPolicy: "AUTO_ON_READY",
    preStartBehavior: "BLACK",
    postEndBehavior: "BLACK",
    mainStageLabel: "countdown-final.mp4",
    secondaryStageLabel: "开场倒计时",
    secondaryStageKind: "VIDEO"
  },
  {
    id: "program-opening-dance",
    name: "开场舞《逐光》",
    category: "歌舞",
    runMode: "MANUAL",
    expectedDurationMs: 260_000,
    startPolicy: "MANUAL",
    preStartBehavior: "BLACK",
    postEndBehavior: "BLACK",
    mainStageLabel: "opening-dance-final.mp4",
    secondaryStageLabel: "program-title-widget",
    secondaryStageKind: "HTML_WIDGET"
  },
  {
    id: "program-host-opening",
    name: "主持开场",
    category: "主持串场",
    runMode: "MANUAL",
    expectedDurationMs: 180_000,
    startPolicy: "MANUAL",
    preStartBehavior: "BLACK",
    postEndBehavior: "BLACK",
    mainStageLabel: "host-opening.webp",
    secondaryStageLabel: "主持开场",
    secondaryStageKind: "TEXT"
  },
  {
    id: "program-starlight-song",
    name: "歌曲《星河》",
    category: "歌曲",
    runMode: "MEDIA_DRIVEN",
    expectedDurationMs: 250_000,
    startPolicy: "MANUAL",
    preStartBehavior: "BLACK",
    postEndBehavior: "BLACK",
    mainStageLabel: "starlight-performance.mp4",
    secondaryStageLabel: "program-title-widget",
    secondaryStageKind: "HTML_WIDGET"
  },
  {
    id: "program-lottery",
    name: "互动抽奖",
    category: "互动",
    runMode: "MANUAL",
    expectedDurationMs: 480_000,
    startPolicy: "MANUAL",
    preStartBehavior: "BLACK",
    postEndBehavior: "BLACK",
    mainStageLabel: "lottery-widget",
    secondaryStageLabel: "lottery-widget",
    secondaryStageKind: "HTML_WIDGET"
  },
  {
    id: "program-crosstalk",
    name: "相声《新社团》",
    category: "语言",
    runMode: "MANUAL",
    expectedDurationMs: 540_000,
    startPolicy: "MANUAL",
    preStartBehavior: "BLACK",
    postEndBehavior: "BLACK",
    mainStageLabel: "crosstalk-backdrop.webp",
    secondaryStageLabel: "相声《新社团》",
    secondaryStageKind: "TEXT"
  }
];

export function createDemoRuntime(): RuntimeSnapshot {
  return {
    runtimeId: "runtime-rehearsal-2026",
    showName: "校园迎新晚会 2026",
    mode: "REHEARSAL",
    configurationRevision: 24,
    revision: 18,
    programs: DEMO_PROGRAMS,
    state: {
      status: "ACTIVE",
      programStatus: "READY",
      currentProgramIndex: 3,
      elapsedMs: 0,
      activeSince: null
    }
  };
}
