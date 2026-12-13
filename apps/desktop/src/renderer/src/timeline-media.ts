import { clipEnd, type TimelineClip } from "@showos/domain";

function mediaPosition(clip: TimelineClip, positionMs: number): number {
  const end = clipEnd(clip);
  const sampled = positionMs >= end ? Math.max(clip.startMs, end - 30) : positionMs;
  return (clip.inMs + sampled - clip.startMs) / 1000;
}

export class TimelineMedia {
  #clip: TimelineClip | undefined;
  #url: string | undefined;
  #seekPosition: number | null = null;
  #playRequested = false;
  #requestId = 0;
  #playFailed = false;
  #hasFrame = false;

  constructor(private readonly element: HTMLMediaElement, private readonly wake: () => void) {
    this.#url = element.getAttribute("src") ?? undefined;
  }

  get hasFrame(): boolean { return this.#hasFrame; }
  get failed(): boolean { return this.#playFailed || !!this.element.error; }
  get playing(): boolean { return !this.element.paused && !this.element.ended; }

  observedPosition(clip: TimelineClip): number | undefined {
    if (this.#clip?.id !== clip.id || !this.#hasFrame) return;
    // Inspect EOF while the old clip still owns the element. play() can clear ended.
    if (this.element.ended) return clipEnd(clip);
    if (!this.playing || this.element.seeking) return;
    return Math.min(clipEnd(clip), clip.startMs + this.element.currentTime * 1000 - clip.inMs);
  }

  prepare(clip: TimelineClip | undefined, url: string | undefined, positionMs: number, followAudio = false): boolean {
    const element = this.element;
    const source = this.#url;
    if (this.#clip?.id !== clip?.id || source !== url) {
      this.setMuted(true);
      this.setPlaying(false);
      this.#clip = clip;
      this.#url = url;
      this.#hasFrame = false;
      this.#playFailed = false;
      this.#seekPosition = clip && url ? mediaPosition(clip, positionMs) : null;
      element.dataset.clip = url ? clip?.id ?? "" : "";
      if (source !== url) {
        if (url) element.src = url;
        else element.removeAttribute("src");
        element.load();
      }
    }
    if (!clip || !url || this.failed || element.readyState < HTMLMediaElement.HAVE_METADATA) return false;

    if (followAudio && this.#playRequested && !element.ended && !element.seeking && this.#seekPosition === null) {
      const target = mediaPosition(clip, positionMs);
      if (Math.abs(element.currentTime - target) > .25) {
        this.setMuted(true);
        this.setPlaying(false);
        this.#seekPosition = target;
      }
    }
    if (this.#seekPosition !== null) {
      const target = Math.min(this.#seekPosition, element.duration);
      this.#seekPosition = null;
      if (Math.abs(element.currentTime - target) >= .001) element.currentTime = target;
    }

    const ready = element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !element.seeking;
    this.#hasFrame ||= ready;
    return ready || (element.ended && this.#hasFrame);
  }

  setMuted(muted: boolean): void {
    if (this.element.muted !== muted) this.element.muted = muted;
  }

  setPlaying(playing: boolean): void {
    if (!playing) {
      if (this.#playRequested) {
        this.#playRequested = false;
        this.#requestId++;
      }
      if (!this.element.paused) this.element.pause();
      return;
    }
    if (this.#playRequested || this.element.ended) return;
    this.#playRequested = true;
    const requestId = ++this.#requestId;
    void this.element.play().catch(() => {
      if (requestId !== this.#requestId) return;
      this.#playFailed = true;
      this.wake();
    });
  }
}
