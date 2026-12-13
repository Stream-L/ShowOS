import { randomUUID } from "node:crypto";
import {
  createRuntimeSnapshot,
  transitionRuntime,
  type RuntimeCommand,
  type RuntimeEvent,
  type RuntimeSnapshot
} from "@showos/domain";
import type { ProjectStore } from "@showos/project-store";
import type { RuntimeCommandResult, StageTarget } from "../shared/desktop-api.js";

export class RuntimeAuthority {
  #snapshot: RuntimeSnapshot;
  readonly #events: RuntimeEvent[];
  readonly #store: ProjectStore;

  constructor(store: ProjectStore, forceNew = false, target: StageTarget = "main") {
    this.#store = store;
    const config = store.getConfig();
    const baseId = target === "main" ? `runtime-${config.manifest.projectId}` : `runtime-secondary-${config.manifest.projectId}`;
    const runtimeId = forceNew ? `${baseId}-${randomUUID()}` : baseId;
    const recovered = forceNew ? null : target === "main" ? store.recoverRuntime(runtimeId) : store.recoverLatestRuntime(baseId);
    const stage = target === "main" ? config : config.secondaryStageConfig;
    this.#snapshot = recovered?.snapshot ?? createRuntimeSnapshot({
      projectId: config.manifest.projectId,
      showName: config.manifest.name,
      coverImagePath: config.coverImagePath,
      configurationRevision: stage.configurationRevision,
      programs: stage.programs
    }, runtimeId);
    this.#events = [...(recovered?.events ?? [])];
    if (!recovered) store.saveRuntime(this.#snapshot);
  }

  getSnapshot(): RuntimeSnapshot {
    return this.#snapshot;
  }

  getEvents(): readonly RuntimeEvent[] {
    return this.#events;
  }

  dispatch(command: RuntimeCommand, timelinePositionMs?: number): RuntimeCommandResult {
    const transition = transitionRuntime(this.#snapshot, command, {
      now: new Date().toISOString(),
      eventId: randomUUID(),
      ...(timelinePositionMs !== undefined ? { observedTimelinePositionMs: timelinePositionMs } : {})
    });

    // Commit the append-only event and projection before any snapshot is broadcast.
    this.#store.commitRuntimeTransition(transition.event, transition.snapshot);
    this.#events.push(transition.event);
    this.#snapshot = transition.snapshot;
    return transition;
  }
}
