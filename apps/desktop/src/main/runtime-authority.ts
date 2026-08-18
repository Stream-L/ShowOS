import { randomUUID } from "node:crypto";
import {
  createRuntimeSnapshot,
  transitionRuntime,
  type RuntimeCommand,
  type RuntimeEvent,
  type RuntimeSnapshot
} from "@showos/domain";
import type { ProjectStore } from "@showos/project-store";
import type { RuntimeCommandResult } from "../shared/desktop-api.js";

export class RuntimeAuthority {
  #snapshot: RuntimeSnapshot;
  readonly #events: RuntimeEvent[];
  readonly #store: ProjectStore;

  constructor(store: ProjectStore, forceNew = false) {
    this.#store = store;
    const config = store.getConfig();
    const runtimeId = forceNew ? `runtime-${config.manifest.projectId}-${randomUUID()}` : `runtime-${config.manifest.projectId}`;
    const recovered = forceNew ? null : store.recoverRuntime(runtimeId);
    this.#snapshot = recovered?.snapshot ?? createRuntimeSnapshot({
      projectId: config.manifest.projectId,
      showName: config.manifest.name,
      configurationRevision: config.configurationRevision,
      programs: config.programs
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

  dispatch(command: RuntimeCommand): RuntimeCommandResult {
    const transition = transitionRuntime(this.#snapshot, command, {
      now: new Date().toISOString(),
      eventId: randomUUID()
    });

    // Commit the append-only event and projection before any snapshot is broadcast.
    this.#store.commitRuntimeTransition(transition.event, transition.snapshot);
    this.#events.push(transition.event);
    this.#snapshot = transition.snapshot;
    return transition;
  }
}
