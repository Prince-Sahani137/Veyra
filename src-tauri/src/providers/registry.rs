//! Provider registry backed by the `providers` table in the local library database.
//! Replaces the hard-coded pair in `provider_list` so that enabling/disabling
//! a provider persists across restarts.

use std::sync::Arc;

use crate::database::Database;
use crate::providers::types::{ProviderCapabilities, ProviderId};
use crate::util::error::AppError;

/// Registry reads the `providers` table and returns only the enabled ones,
/// together with their capability flags.
///
/// The database schema (migration 3) is:
///   CREATE TABLE providers (
///       id TEXT PRIMARY KEY,
///       display_name TEXT NOT NULL,
///       enabled INTEGER NOT NULL DEFAULT 1,
///       sort_order INTEGER NOT NULL DEFAULT 0
///   );
///
/// If the table does not yet exist (pre-migration databases), the registry
/// degrades gracefully instead of failing the whole provider list.
pub struct ProviderRegistry {
    db: Arc<Database>,
}

impl ProviderRegistry {
    pub fn new(db: Arc<Database>) -> Self {
        Self { db }
    }

    /// Whether the providers table has been created by a migration yet.
    fn has_table(&self) -> bool {
        self.db
            .with_connection(|conn| {
                conn.query_row(
                    "SELECT COUNT(*) FROM pragma_table_info('providers')",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .map_err(AppError::from)
            })
            .map(|count| count > 0)
            .unwrap_or(false)
    }

    /// Returns every provider that is marked `enabled = 1`, ordered by
    /// `sort_order` then by `id` for determinism.
    pub fn enabled(&self) -> Result<Vec<ProviderEntry>, AppError> {
        if !self.has_table() {
            return Ok(Vec::new());
        }

        self.db.with_connection(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, display_name, enabled FROM providers ORDER BY sort_order, id",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)? != 0,
                ))
            })?;

            let mut entries = Vec::new();
            for row in rows {
                let (id, display_name, enabled) = row?;
                // Skip ids this build does not know (for example a row written
                // by a newer version) instead of failing the whole list.
                if let Ok(id) = ProviderId::parse(&id) {
                    entries.push(ProviderEntry {
                        id,
                        display_name,
                        enabled,
                    });
                }
            }
            Ok(entries)
        })
    }

    /// Look up one provider row, enabled or not. Used by the settings panel so
    /// a provider can be re-enabled after it was switched off.
    pub fn entry(&self, id: ProviderId) -> Result<Option<ProviderEntry>, AppError> {
        if !self.has_table() {
            return Ok(None);
        }

        self.db.with_connection(|conn| {
            match conn.query_row(
                "SELECT display_name, enabled FROM providers WHERE id = ?1",
                [id.as_str()],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? != 0)),
            ) {
                Ok((display_name, enabled)) => Ok(Some(ProviderEntry {
                    id,
                    display_name,
                    enabled,
                })),
                Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
                Err(error) => Err(AppError::from(error)),
            }
        })
    }

    /// Look up capability flags for a single provider by its `ProviderId`.
    /// Returns `None` if the provider is not in the registry (or is disabled).
    pub fn capabilities(&self, id: ProviderId) -> Option<ProviderCapabilities> {
        if !self.has_table() {
            // No registry table yet; fall back to the built-in defaults.
            return Some(default_capabilities(id));
        }

        let enabled: i64 = self
            .db
            .with_connection(|conn| {
                conn.query_row(
                    "SELECT enabled FROM providers WHERE id = ?1",
                    [id.as_str()],
                    |row| row.get::<_, i64>(0),
                )
                .map_err(AppError::from)
            })
            .ok()?;

        (enabled != 0).then(|| default_capabilities(id))
    }

    /// Toggle a provider's enabled flag in the registry.
    pub fn set_enabled(&self, id: ProviderId, enabled: bool) -> Result<(), AppError> {
        self.db.with_connection(|conn| {
            conn.execute(
                "INSERT INTO providers(id, display_name, enabled, sort_order)
                 VALUES (?1, ?2, ?3, 0)
                 ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled",
                (id.as_str(), id.as_str(), enabled as i32),
            )?;
            Ok(())
        })
    }
}

/// Capability flags for the providers that ship with the app. The database
/// only stores the enable/disable flag.
fn default_capabilities(id: ProviderId) -> ProviderCapabilities {
    match id {
        ProviderId::Jamendo => ProviderCapabilities {
            search_tracks: true,
            search_albums: true,
            search_artists: true,
            artwork: true,
            stream_audio: true,
            licensing_info: true,
            attribution_required: true,
            remote_control: false,
        },
        ProviderId::Spotify => ProviderCapabilities {
            search_tracks: true,
            search_albums: true,
            search_artists: true,
            artwork: true,
            stream_audio: false,
            licensing_info: false,
            attribution_required: false,
            remote_control: true,
        },
        ProviderId::YtMusic => ProviderCapabilities {
            search_tracks: true,
            search_albums: true,
            search_artists: true,
            artwork: true,
            stream_audio: true,
            licensing_info: true,
            attribution_required: true,
            remote_control: false,
        },
    }
}

#[derive(Debug, Clone)]
pub struct ProviderEntry {
    pub id: ProviderId,
    pub display_name: String,
    pub enabled: bool,
}

impl Default for ProviderEntry {
    fn default() -> Self {
        Self {
            id: ProviderId::Jamendo,
            display_name: "Jamendo".into(),
            enabled: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::database::Database;

    fn registry() -> ProviderRegistry {
        ProviderRegistry::new(Arc::new(Database::in_memory().expect("in-memory database")))
    }

    #[test]
    fn migration_seeds_the_built_in_providers() {
        let registry = registry();
        let entries = registry.enabled().expect("enabled providers");
        let ids: Vec<_> = entries.iter().map(|entry| entry.id).collect();

        assert_eq!(
            ids,
            vec![
                ProviderId::Jamendo,
                ProviderId::Spotify,
                ProviderId::YtMusic,
            ]
        );
        assert!(registry.capabilities(ProviderId::Jamendo).is_some());
        assert!(registry.capabilities(ProviderId::Spotify).is_some());

        let ytmusic = registry
            .entry(ProviderId::YtMusic)
            .expect("YouTube Music lookup")
            .expect("migration should seed YouTube Music");
        assert!(
            ytmusic.enabled,
            "YouTube Music should be enabled by default"
        );
        assert!(registry.capabilities(ProviderId::YtMusic).is_some());
    }

    #[test]
    fn enabling_a_provider_persists_its_row_and_controls_capabilities() {
        let registry = registry();
        registry
            .set_enabled(ProviderId::YtMusic, true)
            .expect("enable YouTube Music");
        let entry = registry
            .entry(ProviderId::YtMusic)
            .expect("entry")
            .expect("row");
        assert!(entry.enabled);
        assert!(registry.capabilities(ProviderId::YtMusic).is_some());

        registry
            .set_enabled(ProviderId::YtMusic, false)
            .expect("disable YouTube Music");
        let entry = registry
            .entry(ProviderId::YtMusic)
            .expect("entry")
            .expect("row");
        assert!(!entry.enabled);
        assert!(registry.capabilities(ProviderId::YtMusic).is_none());
    }
}
