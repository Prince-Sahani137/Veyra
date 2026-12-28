//! Persistence for the recommendation engine: generated shelves, similarity
//! responses and online resolve results.

use std::collections::HashSet;

use rusqlite::params;

use crate::database::Database;
use crate::models::recommend::Shelves;
use crate::util::error::AppError;

const SHELVES_KEY: &str = "home";
const QUICK_PICKS_KEY: &str = "quick-picks";

impl Database {
    pub fn recommendation_cache_get(&self) -> Result<Option<(i64, Shelves)>, AppError> {
        self.with_read_connection(|db| {
            let row: Option<(i64, String)> = db
                .query_row(
                    "SELECT generated_at, payload_json FROM recommendation_cache WHERE shelf_key = ?1",
                    [SHELVES_KEY],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .ok();
            let Some((generated_at, payload)) = row else {
                return Ok(None);
            };
            let shelves: Shelves = serde_json::from_str(&payload).map_err(|error| {
                AppError::internal(format!("Could not read cached recommendations: {error}"))
            })?;
            Ok(Some((generated_at, shelves)))
        })
    }

    pub fn recommendation_cache_generated_at(&self) -> Result<Option<i64>, AppError> {
        self.with_read_connection(|db| {
            let value = db
                .query_row(
                    "SELECT generated_at FROM recommendation_cache WHERE shelf_key = ?1",
                    [SHELVES_KEY],
                    |row| row.get::<_, i64>(0),
                )
                .ok();
            Ok(value)
        })
    }

    pub fn recommendation_cache_put(&self, shelves: &Shelves) -> Result<(), AppError> {
        let payload = serde_json::to_string(shelves).map_err(|error| {
            AppError::internal(format!("Could not store recommendations: {error}"))
        })?;
        self.with_connection(|db| {
            db.execute(
                "INSERT INTO recommendation_cache(shelf_key, generated_at, payload_json)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(shelf_key) DO UPDATE SET generated_at = excluded.generated_at, payload_json = excluded.payload_json",
                params![SHELVES_KEY, shelves.generated_at, payload],
            )?;
            Ok(())
        })
    }

    pub fn recommendation_cache_clear(&self) -> Result<(), AppError> {
        self.with_connection(|db| {
            db.execute("DELETE FROM recommendation_cache", [])?;
            Ok(())
        })
    }

    /// Tracks shown on a previous day, so Quick picks never repeats them.
    pub fn previous_quick_picks(&self, today: i64) -> Result<HashSet<String>, AppError> {
        self.with_read_connection(|db| {
            let payload: Option<String> = db
                .query_row(
                    "SELECT payload_json FROM recommendation_cache WHERE shelf_key = ?1",
                    [QUICK_PICKS_KEY],
                    |row| row.get(0),
                )
                .ok();
            let Some(payload) = payload else {
                return Ok(HashSet::new());
            };
            let value: serde_json::Value = serde_json::from_str(&payload).unwrap_or_default();
            if value["day"].as_i64() == Some(today) {
                return Ok(HashSet::new());
            }
            Ok(value["ids"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|id| id.as_str().map(str::to_owned))
                .collect())
        })
    }

    pub fn store_quick_picks(&self, day: i64, ids: &[String]) -> Result<(), AppError> {
        let payload = serde_json::json!({ "day": day, "ids": ids }).to_string();
        self.with_connection(|db| {
            db.execute(
                "INSERT INTO recommendation_cache(shelf_key, generated_at, payload_json)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(shelf_key) DO UPDATE SET generated_at = excluded.generated_at, payload_json = excluded.payload_json",
                params![QUICK_PICKS_KEY, day * 86_400, payload],
            )?;
            Ok(())
        })
    }

    pub fn similar_cache_get(
        &self,
        artist_key: &str,
        source: &str,
        max_age: i64,
    ) -> Result<Option<String>, AppError> {
        let now = crate::database::timestamp()
            .parse::<i64>()
            .unwrap_or_default();
        self.with_read_connection(|db| {
            let row: Option<(i64, String)> = db
                .query_row(
                    "SELECT generated_at, payload_json FROM similar_cache WHERE artist_key = ?1 AND source = ?2",
                    params![artist_key, source],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .ok();
            Ok(row
                .filter(|(generated_at, _)| now - generated_at <= max_age)
                .map(|(_, payload)| payload))
        })
    }

    pub fn similar_cache_put(
        &self,
        artist_key: &str,
        source: &str,
        payload_json: &str,
        generated_at: i64,
    ) -> Result<(), AppError> {
        self.with_connection(|db| {
            db.execute(
                "INSERT INTO similar_cache(artist_key, source, generated_at, payload_json)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(artist_key, source) DO UPDATE SET generated_at = excluded.generated_at, payload_json = excluded.payload_json",
                params![artist_key, source, generated_at, payload_json],
            )?;
            Ok(())
        })
    }

    pub fn resolve_cache_get(
        &self,
        query_key: &str,
        max_age: i64,
    ) -> Result<Option<(String, String)>, AppError> {
        let now = crate::database::timestamp()
            .parse::<i64>()
            .unwrap_or_default();
        self.with_read_connection(|db| {
            let row: Option<(String, i64, String)> = db
                .query_row(
                    "SELECT kind, generated_at, ref_json FROM resolve_cache WHERE query_key = ?1",
                    [query_key],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .ok();
            Ok(row
                .filter(|(_, generated_at, _)| now - generated_at <= max_age)
                .map(|(kind, _, payload)| (kind, payload)))
        })
    }

    pub fn resolve_cache_put(
        &self,
        query_key: &str,
        kind: &str,
        ref_json: &str,
        generated_at: i64,
    ) -> Result<(), AppError> {
        self.with_connection(|db| {
            db.execute(
                "INSERT INTO resolve_cache(query_key, kind, ref_json, generated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(query_key) DO UPDATE SET kind = excluded.kind, ref_json = excluded.ref_json, generated_at = excluded.generated_at",
                params![query_key, kind, ref_json, generated_at],
            )?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::recommend::{Shelf, Shelves};

    fn shelves() -> Shelves {
        Shelves {
            generated_at: 42,
            mode: "local".into(),
            cold_start: false,
            shelves: vec![Shelf {
                key: "quick-picks".into(),
                kind: "quick-picks".into(),
                title: "Quick picks".into(),
                subtitle: None,
                label: "local".into(),
                tracks: Vec::new(),
                albums: Vec::new(),
            }],
        }
    }

    #[test]
    fn shelves_round_trip_and_clear() {
        let database = Database::in_memory().expect("database");
        assert!(database.recommendation_cache_get().unwrap().is_none());
        database.recommendation_cache_put(&shelves()).unwrap();
        let (generated_at, stored) = database
            .recommendation_cache_get()
            .unwrap()
            .expect("cached");
        assert_eq!(generated_at, 42);
        assert_eq!(stored.shelves[0].title, "Quick picks");
        assert_eq!(
            database.recommendation_cache_generated_at().unwrap(),
            Some(42)
        );
        database.recommendation_cache_clear().unwrap();
        assert!(database.recommendation_cache_get().unwrap().is_none());
    }

    #[test]
    fn quick_picks_exclude_only_older_days() {
        let database = Database::in_memory().expect("database");
        database
            .store_quick_picks(10, &["a".to_owned(), "b".to_owned()])
            .unwrap();
        assert!(database.previous_quick_picks(10).unwrap().is_empty());
        let previous = database.previous_quick_picks(11).unwrap();
        assert_eq!(previous.len(), 2);
        assert!(previous.contains("a"));
    }

    #[test]
    fn similar_and_resolve_caches_expire() {
        let database = Database::in_memory().expect("database");
        let now = crate::database::timestamp()
            .parse::<i64>()
            .unwrap_or_default();
        database
            .similar_cache_put("artist", "local", "[]", now)
            .unwrap();
        assert_eq!(
            database.similar_cache_get("artist", "local", 60).unwrap(),
            Some("[]".to_owned())
        );
        assert!(database
            .similar_cache_get("artist", "local", -1)
            .unwrap()
            .is_none());

        database
            .resolve_cache_put("query", "jamendo", "[]", now)
            .unwrap();
        assert_eq!(
            database.resolve_cache_get("query", 60).unwrap(),
            Some(("jamendo".to_owned(), "[]".to_owned()))
        );
    }
}
