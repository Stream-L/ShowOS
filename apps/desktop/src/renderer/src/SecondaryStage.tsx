import { useEffect, useState } from "react";
import type { RuntimeSnapshot } from "@showos/domain";
import type { SecondaryStageConfig } from "@showos/project-store";
import type { BlackoutState } from "../../shared/desktop-api";
import {
  getBlackout,
  getProjectConfig,
  getRuntimeSnapshot,
  getSecondaryRuntimeSnapshot,
  subscribeBlackout,
  subscribeRuntime,
  subscribeSecondaryRuntime,
  subscribeSecondaryStageConfig
} from "./runtime-client";

export function useBlackout(): BlackoutState | null {
  const [state, setState] = useState<BlackoutState | null>(null);
  useEffect(() => {
    let readInitial = true;
    const unsubscribe = subscribeBlackout((next) => {
      readInitial = false;
      setState(next);
    });
    void getBlackout().then((next) => { if (readInitial) setState(next); }).catch(() => undefined);
    return () => { readInitial = false; unsubscribe(); };
  }, []);
  return state;
}

export function useSecondaryStageConfig(enabled = true): SecondaryStageConfig | null {
  const [config, setConfig] = useState<SecondaryStageConfig | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const unsubscribe = subscribeSecondaryStageConfig((next) => { current = false; setConfig(next); });
    void getProjectConfig().then((project) => { if (current) setConfig(project.secondaryStageConfig); }).catch(() => undefined);
    return () => { current = false; unsubscribe(); };
  }, [enabled]);
  return config;
}

export function useStageRuntime(secondary: boolean, enabled = true): RuntimeSnapshot | null {
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let readInitial = true;
    const subscribe = secondary ? subscribeSecondaryRuntime : subscribeRuntime;
    const unsubscribe = subscribe((next) => {
      readInitial = false;
      setSnapshot(next);
    });
    const read = secondary ? getSecondaryRuntimeSnapshot : getRuntimeSnapshot;
    void read().then((next) => { if (readInitial) setSnapshot(next); }).catch(() => undefined);
    return () => { readInitial = false; unsubscribe(); };
  }, [secondary, enabled]);
  return snapshot;
}
