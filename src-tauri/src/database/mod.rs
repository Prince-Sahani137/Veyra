//! Persistent local library. SQL stays in Rust; the UI receives typed DTOs.

mod activity;
mod catalogue;
pub(crate) mod import;
mod migrations;
mod queries;
mod recommend;
mod social;

pub(crate) use queries::timestamp;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::Connection;

use crate::util::error::AppError;

pub struct Database {
    connection: Mutex<Connection>,
    /// One extra WAL connection for screens and metadata lookups. Scans and
    /// other writes hold `connection` for long transactions; readers can keep
    /// answering from this connection instead of waiting behind them.
    read_connection: Option<Mutex<Connection>>,
    #[allow(dead_code)]
    path: PathBuf,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, AppError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut connection = Connection::open(path)?;
        connection.busy_timeout(std::time::Duration::from_secs(5))?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        migrations::migrate(&mut connection)?;
        let read_connection = Self::open_read_connection(path)?;
        Ok(Self {
            connection: Mutex::new(connection),
            read_connection: Some(Mutex::new(read_connection)),
            path: path.to_path_buf(),
        })
    }

    fn open_read_connection(path: &Path) -> Result<Connection, AppError> {
        let connection = Connection::open(path)?;
        connection.busy_timeout(std::time::Duration::from_secs(5))?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        Ok(connection)
    }

    #[cfg(any(test, feature = "test-utils"))]
    pub fn in_memory() -> Result<Self, AppError> {
        Self::open_memory()
    }

    #[cfg(any(test, feature = "test-utils"))]
    pub(crate) fn open_memory() -> Result<Self, AppError> {
        let mut connection = Connection::open_in_memory()?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        migrations::migrate(&mut connection)?;
        Ok(Self {
            connection: Mutex::new(connection),
            read_connection: None,
            path: PathBuf::from(":memory:"),
        })
    }

    pub fn with_connection<T>(
        &self,
        operation: impl FnOnce(&mut Connection) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let mut connection = self
            .connection
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        operation(&mut connection)
    }

    /// Runs a read-only query. File-backed databases use a separate connection
    /// so library screens are not blocked by a long scan write transaction.
    pub fn with_read_connection<T>(
        &self,
        operation: impl FnOnce(&mut Connection) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        if let Some(read) = &self.read_connection {
            let mut connection = read.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            return operation(&mut connection);
        }
        self.with_connection(operation)
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Internal(format!("Local library database error: {error}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_database_reads_do_not_wait_for_a_write_transaction() {
        let directory = tempfile::tempdir().expect("temp dir");
        let database = std::sync::Arc::new(
            Database::open(&directory.path().join("library.db")).expect("database"),
        );
        database.add_folder("/music").expect("seed folder");
        let writer_db = std::sync::Arc::clone(&database);
        let (locked_tx, locked_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let reader = std::thread::spawn(move || {
            writer_db.with_connection(|connection| {
                connection.execute_batch("BEGIN IMMEDIATE").expect("begin");
                locked_tx.send(()).expect("locked signal");
                let _ = release_rx.recv();
                connection.execute_batch("COMMIT").expect("commit");
                Ok(())
            })?;
            Ok::<Vec<crate::models::library::LibraryFolder>, AppError>(Vec::new())
        });
        locked_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("writer holds lock");
        // A read on a second connection succeeds during the write transaction.
        let folder = database.with_read_connection(|connection| {
            let path: String =
                connection.query_row("SELECT path FROM folders LIMIT 1", [], |row| row.get(0))?;
            Ok(path)
        });
        release_tx.send(()).ok();
        reader
            .join()
            .expect("writer thread")
            .expect("writer result");
        assert_eq!(folder.expect("read during write"), "/music");
    }
}
