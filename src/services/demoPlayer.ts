import { getAlbum, getArtist, getTrack } from "@/data/mock";
import type { PlayerSnapshot, PlayRef, RepeatMode, TrackSummary } from "@/types/models";

/**
 * Browser-only playback simulation. The native app never imports this module:
 * `playerService` swaps it in only when `VITE_DEMO_MODE` is enabled.
 *
 * It keeps a real queue, advances a clock, and emits authoritative snapshots so
 * play/pause/seek/next behave exactly like the Rust engine from the UI's view.
 */

const TICK_MS = 250;

function summary(id: string): TrackSummary | null {
  const track = getTrack(id);
  if (!track) return null;
  const album = getAlbum(track.albumId);
  const artist = getArtist(track.artistId);
  return {
    id,
    title: track.title,
    artist: artist?.name ?? "Unknown artist",
    album: album?.title ?? null,
    artworkUrl: album?.artworkUrl ?? null,
    durationMs: track.durationMs,
    provider: "Demo",
    isLocal: true,
  };
}

const listeners = new Set<(snapshot: PlayerSnapshot) => void>();

let queue: string[] = [];
let index = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let snapshot: PlayerSnapshot = {
  status: "idle",
  track: null,
  positionMs: 0,
  durationMs: 0,
  volume: 0.8,
  muted: false,
  shuffle: false,
  repeat: "off",
  queueLen: 0,
  queueIndex: null,
  source: "Browser demo",
  outputDevice: null,
  gapless: true,
};

function publish() {
  const next: PlayerSnapshot = {
    ...snapshot,
    queueLen: queue.length,
    queueIndex: queue.length > 0 ? index : null,
  };
  snapshot = next;
  for (const listener of listeners) listener(next);
}

function startClock() {
  if (timer !== null || typeof window === "undefined") return;
  timer = window.setInterval(() => {
    if (snapshot.status !== "playing") return;
    const position = snapshot.positionMs + TICK_MS;
    if (position >= snapshot.durationMs) {
      advance(true);
      return;
    }
    snapshot = { ...snapshot, positionMs: position };
    publish();
  }, TICK_MS);
}

function load(trackId: string, autoplay: boolean) {
  const next = summary(trackId);
  if (!next) return;
  snapshot = {
    ...snapshot,
    track: next,
    durationMs: next.durationMs,
    positionMs: 0,
    status: autoplay ? "playing" : "paused",
  };
  startClock();
  publish();
}

function advance(fromEnd: boolean) {
  if (queue.length === 0) {
    snapshot = { ...snapshot, status: "paused", positionMs: 0 };
    publish();
    return;
  }

  if (fromEnd && snapshot.repeat === "one") {
    snapshot = { ...snapshot, positionMs: 0, status: "playing" };
    publish();
    return;
  }

  let nextIndex: number;
  if (snapshot.shuffle && queue.length > 1) {
    do {
      nextIndex = Math.floor(Math.random() * queue.length);
    } while (nextIndex === index);
  } else {
    nextIndex = index + 1;
  }

  if (nextIndex >= queue.length) {
    if (snapshot.repeat === "all") {
      nextIndex = 0;
    } else {
      snapshot = {
        ...snapshot,
        status: "paused",
        positionMs: snapshot.durationMs,
      };
      publish();
      return;
    }
  }

  const trackId = queue[nextIndex];
  if (!trackId) return;
  index = nextIndex;
  load(trackId, true);
}

function requireTrack(): boolean {
  return snapshot.track !== null;
}

export const demoPlayer = {
  getSnapshot: (): PlayerSnapshot => snapshot,

  subscribe(listener: (snapshot: PlayerSnapshot) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  async playTrack(trackId: string): Promise<PlayerSnapshot> {
    const track = summary(trackId);
    if (!track) return snapshot;
    queue = [trackId];
    index = 0;
    load(trackId, true);
    return snapshot;
  },

  async playContext(trackIds: string[], startIndex = 0): Promise<PlayerSnapshot> {
    const ids = trackIds.filter((id) => summary(id) !== null);
    if (ids.length === 0) return snapshot;
    queue = ids;
    index = Math.min(Math.max(0, startIndex), ids.length - 1);
    const trackId = ids[index];
    if (trackId) load(trackId, true);
    return snapshot;
  },

  async playRefs(refs: PlayRef[], startIndex = 0): Promise<PlayerSnapshot> {
    if (refs.some((ref) => ref.kind === "provider")) {
      throw new Error("Provider playback needs the desktop app.");
    }
    const ids = refs.flatMap((ref) => (ref.kind === "local" ? [ref.trackId] : []));
    return this.playContext(ids, startIndex);
  },

  async playQueue(startIndex: number): Promise<PlayerSnapshot> {
    if (queue.length === 0) return snapshot;
    index = Math.min(Math.max(0, startIndex), queue.length - 1);
    const trackId = queue[index];
    if (trackId) load(trackId, true);
    return snapshot;
  },

  async pause(): Promise<PlayerSnapshot> {
    if (!requireTrack()) return snapshot;
    snapshot = { ...snapshot, status: "paused" };
    publish();
    return snapshot;
  },

  async resume(): Promise<PlayerSnapshot> {
    if (!requireTrack()) return snapshot;
    snapshot = { ...snapshot, status: "playing" };
    startClock();
    publish();
    return snapshot;
  },

  async toggle(): Promise<PlayerSnapshot> {
    if (!requireTrack()) return snapshot;
    snapshot = {
      ...snapshot,
      status: snapshot.status === "playing" ? "paused" : "playing",
    };
    startClock();
    publish();
    return snapshot;
  },

  async stop(): Promise<PlayerSnapshot> {
    snapshot = { ...snapshot, status: "paused", positionMs: 0 };
    publish();
    return snapshot;
  },

  async next(): Promise<PlayerSnapshot> {
    advance(false);
    return snapshot;
  },

  async previous(): Promise<PlayerSnapshot> {
    if (!requireTrack()) return snapshot;
    if (snapshot.positionMs > 3000) {
      snapshot = { ...snapshot, positionMs: 0 };
      publish();
      return snapshot;
    }
    if (queue.length === 0) return snapshot;
    index = (index - 1 + queue.length) % queue.length;
    const trackId = queue[index];
    if (trackId) load(trackId, snapshot.status === "playing");
    return snapshot;
  },

  async seek(positionMs: number): Promise<PlayerSnapshot> {
    if (!requireTrack()) return snapshot;
    snapshot = {
      ...snapshot,
      positionMs: Math.min(Math.max(0, positionMs), snapshot.durationMs),
    };
    publish();
    return snapshot;
  },

  async setVolume(volume: number): Promise<PlayerSnapshot> {
    snapshot = { ...snapshot, volume: Math.min(1, Math.max(0, volume)), muted: false };
    publish();
    return snapshot;
  },

  async setMuted(muted: boolean): Promise<PlayerSnapshot> {
    snapshot = { ...snapshot, muted };
    publish();
    return snapshot;
  },

  async setShuffle(shuffle: boolean): Promise<PlayerSnapshot> {
    snapshot = { ...snapshot, shuffle };
    publish();
    return snapshot;
  },

  async setRepeat(repeat: RepeatMode): Promise<PlayerSnapshot> {
    snapshot = { ...snapshot, repeat };
    publish();
    return snapshot;
  },
};
