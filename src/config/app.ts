import raw from "../../app.config.json";

/**
 * Frontend view of `app.config.json`. The same file generates the Rust
 * constants in `src-tauri/build.rs`, so name, identifier and Discord ID are
 * defined exactly once.
 */
export interface AppIdentity {
  name: string;
  identifier: string;
  version: string;
  description: string;
  homepage: string;
  discord: {
    applicationId: string;
    defaultEnabled: boolean;
  };
}

export const APP_IDENTITY: AppIdentity = raw;
