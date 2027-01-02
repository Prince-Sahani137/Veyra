export type LyricsSource = "local" | "lrclib" | "none";

export interface LyricWord {
  timeMs: number;
  text: string;
}

export interface LyricLine {
  timeMs: number | null;
  text: string;
  /** Enhanced LRC word timings (`<mm:ss.xx>`); absent for ordinary lines. */
  words?: LyricWord[];
}

export interface Lyrics {
  source: LyricsSource;
  synced: boolean;
  lines: LyricLine[];
}
