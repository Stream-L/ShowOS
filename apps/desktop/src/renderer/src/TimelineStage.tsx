import { useEffect, useRef, useState } from "react";
import { clipAt, clipEnd, timelineEnd, visualAt, type ProgramTimeline, type RuntimeSnapshot } from "@showos/domain";
import { matchesTimelineProgress, type StageTarget, type TimelineProgressReport } from "../../shared/desktop-api";
import { getResourceUrl } from "./runtime-client";
import { TimelineMedia } from "./timeline-media";

function selectClips(timeline: ProgramTimeline, position: number) {
  const visible = visualAt(timeline, position);
  const active = visible && position < clipEnd(visible) ? visible : undefined;
  const video = visible?.kind === "VIDEO" ? visible : undefined;
  const activeVideo = active?.kind === "VIDEO" ? active : undefined;
  const picture = visible?.kind === "IMAGE" ? visible : undefined;
  const audio = clipAt(timeline.audio, position);
  const nextChange = Math.min(
    active ? clipEnd(active) : Infinity,
    audio ? clipEnd(audio) : Infinity,
    timeline.visual.find((clip) => clip.startMs > position)?.startMs ?? Infinity,
    timeline.audio.find((clip) => clip.startMs > position)?.startMs ?? Infinity
  );
  return { active, video, activeVideo, picture, audio, nextChange };
}

interface StagePicture {
  readonly url: string;
  readonly status: "loading" | "ready" | "failed";
}

const mediaEvents = ["loadedmetadata", "loadeddata", "canplay", "seeked", "playing", "waiting", "ended", "error"];

export function TimelineStage({ timeline, snapshot, target }: {
  timeline: ProgramTimeline;
  snapshot: RuntimeSnapshot;
  target: StageTarget;
}): React.JSX.Element {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const cursor = useRef(snapshot.state.timelinePositionMs ?? 0);
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const [picture, setPicture] = useState<StagePicture | null>(null);
  const shownPicture = useRef<StagePicture | null>(null);
  const [videoVisible, setVideoVisible] = useState(false);
  const shownVideo = useRef(false);
  const hasReported = useRef(false);
  const update = useRef<(() => void) | null>(null);

  const status = snapshot.state.programStatus;
  const seekRevision = snapshot.state.mediaSeekRevision ?? 0;
  const playbackEpoch = snapshot.state.playbackEpoch ?? 0;
  const savedPosition = snapshot.state.timelinePositionMs ?? 0;
  const runtimeId = snapshot.runtimeId;
  const programId = snapshot.programs[snapshot.state.currentProgramIndex]!.id;

  useEffect(() => {
    let active = true;
    const paths = new Set([...timeline.visual, ...timeline.audio].map((clip) => clip.path));
    void Promise.all([...paths].map(async (path) => [path, await getResourceUrl(path).catch(() => null)] as const))
      .then((entries) => { if (active) setUrls(Object.fromEntries(entries)); });
    return () => { active = false; };
  }, [timeline]);

  useEffect(() => {
    cursor.current = savedPosition;
  }, [savedPosition, seekRevision, status]);

  useEffect(() => {
    const videoElement = video.current;
    const audioElement = audio.current;
    if (!videoElement || !audioElement) return;

    const end = timelineEnd(timeline);
    const visualMedia = new TimelineMedia(videoElement, wake);
    const audioMedia = new TimelineMedia(audioElement, wake);
    let selected = selectClips(timeline, cursor.current);
    let lastTick = performance.now();
    let wallClockRunning = false;
    let lastReportAt = -Infinity;
    let reportedSelection: typeof selected | undefined;
    let reportedPosition = -1;
    let reportedStatus: TimelineProgressReport["status"] | undefined;
    let active = true;
    let started = false;
    let queued = false;
    let timer: number | undefined;

    function wake(): void {
      if (!started || queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (active) tick();
      });
    }

    function tick(): void {
      const now = performance.now();
      const delta = Math.min(100, now - lastTick);
      lastTick = now;

      // Read the current clock before alignment or playback can change its media state.
      if (status === "PLAYING" && cursor.current < end) {
        const observed = selected.audio ? audioMedia.observedPosition(selected.audio)
          : selected.activeVideo ? visualMedia.observedPosition(selected.activeVideo)
          : wallClockRunning ? Math.min(selected.nextChange, cursor.current + delta) : undefined;
        if (observed !== undefined) cursor.current = Math.min(end, Math.max(cursor.current, observed));
        if (cursor.current >= selected.nextChange) selected = selectClips(timeline, cursor.current);
      }

      const position = cursor.current;
      const moving = status === "PLAYING" && position < end;
      const stillUrl = selected.picture ? urls[selected.picture.path] ?? null : null;
      if ((shownPicture.current?.url ?? null) !== stillUrl) {
        shownPicture.current = stillUrl ? { url: stillUrl, status: "loading" } : null;
        setPicture(shownPicture.current);
      }
      const videoUrl = selected.video ? urls[selected.video.path] ?? undefined : undefined;
      const audioUrl = selected.audio ? urls[selected.audio.path] ?? undefined : undefined;
      const videoReady = visualMedia.prepare(selected.video, videoUrl, position, moving && !!selected.activeVideo && !!selected.audio);
      const audioReady = audioMedia.prepare(selected.audio, audioUrl, position);
      const visible = !!videoUrl && visualMedia.hasFrame;
      if (shownVideo.current !== visible) {
        shownVideo.current = visible;
        setVideoVisible(visible);
      }

      const missing = (selected.active && urls[selected.active.path] === null) || (selected.audio && urls[selected.audio.path] === null)
        || shownPicture.current?.status === "failed" || (!!selected.activeVideo && visualMedia.failed) || (!!selected.audio && audioMedia.failed);
      const waiting = (selected.active && urls[selected.active.path] === undefined) || (selected.audio && urls[selected.audio.path] === undefined)
        || shownPicture.current?.status === "loading" || (!!selected.activeVideo && !videoReady) || (!!selected.audio && !audioReady);
      const canPlay = moving && !missing && !waiting;
      // Mute the outgoing audio route before either player starts.
      visualMedia.setMuted(!canPlay || !!selected.audio);
      audioMedia.setMuted(!canPlay);
      visualMedia.setPlaying(canPlay && !!selected.activeVideo);
      audioMedia.setPlaying(canPlay && !!selected.audio);

      const clock = selected.audio ? audioMedia : selected.activeVideo ? visualMedia : null;
      wallClockRunning = canPlay && !clock;
      const reportStatus = position >= end ? "FINISHED" : missing ? "MISSING"
        : canPlay && (!clock || clock.playing) ? "PLAYING" : "WAITING";
      const positionMs = Math.floor(position);
      if (status === "PLAYING" && (reportedStatus !== reportStatus || reportedSelection !== selected
          || (reportedPosition !== positionMs && now - lastReportAt >= 100))) {
        hasReported.current = true;
        lastReportAt = now;
        reportedSelection = selected;
        reportedPosition = positionMs;
        reportedStatus = reportStatus;
        window.showOS?.reportTimelineProgress(target, { runtimeId, programId, playbackEpoch, seekRevision, positionMs, status: reportStatus });
      }
      if (position >= end && timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    }

    function start(): void {
      if (!active) return;
      started = true;
      lastTick = performance.now();
      selected = selectClips(timeline, cursor.current);
      tick();
      if (status === "PLAYING" && cursor.current < end) timer = window.setInterval(tick, 40);
    }

    for (const element of [videoElement, audioElement]) {
      for (const event of mediaEvents) element.addEventListener(event, wake);
    }
    update.current = wake;
    if (status === "PLAYING" && !hasReported.current && window.showOS) {
      void window.showOS.getTimelineProgress(target).then((report) => {
        if (active && report && matchesTimelineProgress(report, snapshot)) cursor.current = report.positionMs;
      }).catch(() => undefined).finally(start);
    } else {
      start();
    }

    return () => {
      active = false;
      update.current = null;
      if (timer !== undefined) window.clearInterval(timer);
      for (const element of [videoElement, audioElement]) {
        for (const event of mediaEvents) element.removeEventListener(event, wake);
      }
      visualMedia.setMuted(true);
      audioMedia.setMuted(true);
      visualMedia.setPlaying(false);
      audioMedia.setPlaying(false);
    };
  }, [timeline, urls, status, seekRevision, savedPosition, runtimeId, programId, playbackEpoch, target]);

  function settlePicture(url: string, status: "ready" | "failed"): void {
    if (shownPicture.current?.url !== url) return;
    shownPicture.current = { url, status };
    setPicture(shownPicture.current);
    update.current?.();
  }

  return <div className="timeline-stage">
    <video ref={video} className={videoVisible ? "visible" : ""} preload="auto" playsInline />
    <audio ref={audio} preload="auto" />
    {picture && picture.status !== "failed" && <img key={picture.url} src={picture.url} className={picture.status === "ready" ? "visible" : ""} alt=""
      onLoad={() => settlePicture(picture.url, "ready")} onError={() => settlePicture(picture.url, "failed")} />}
  </div>;
}
