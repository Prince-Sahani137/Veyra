export type LyricsSource = "local" | "lrclib" | "none";

export interface LyricLine {
  timeMs: number | null;
  text: string;
}

export interface Lyrics {
  source: LyricsSource;
  synced: boolean;
  lines: LyricLine[];
}
