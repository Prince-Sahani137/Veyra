// Prepare both Tauri external binaries before any Cargo command that invokes tauri-build.
// The imports run sequentially and throw immediately if either download fails.
await import("./fetch-ytdlp.mjs");
await import("./fetch-deno.mjs");
