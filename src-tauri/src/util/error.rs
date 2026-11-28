//! The single error type crossing the IPC boundary.
//!
//! Tauri serialises command errors as JSON. The shape below is the contract
//! consumed by `src/services/ipc.ts`; the UI maps `code` to a human sentence and
//! never renders a raw Rust debug string.

use serde::ser::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    InvalidInput(String),
    #[allow(dead_code)] // constructed by library and provider commands in Milestone 3
    #[error("{0}")]
    NotFound(String),
    #[allow(dead_code)]
    #[error("{0}")]
    Internal(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ErrorPayload {
    code: &'static str,
    message: String,
    detail: Option<String>,
    retryable: bool,
}

impl AppError {
    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self::InvalidInput(message.into())
    }

    #[allow(dead_code)] // used from Milestone 3 onwards
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::NotFound(message.into())
    }

    #[allow(dead_code)]
    pub fn internal(message: impl Into<String>) -> Self {
        Self::Internal(message.into())
    }

    /// Stable machine-readable code. Adding a variant is a breaking change for
    /// the frontend error map, so keep this list closed and documented.
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidInput(_) => "INVALID_INPUT",
            Self::NotFound(_) => "NOT_FOUND",
            Self::Internal(_) => "INTERNAL",
            Self::Io(_) => "IO",
        }
    }

    /// Whether retrying the same operation could plausibly succeed.
    pub fn retryable(&self) -> bool {
        matches!(self, Self::Io(_))
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        ErrorPayload {
            code: self.code(),
            message: self.to_string(),
            detail: match self {
                Self::Io(err) => Some(err.to_string()),
                _ => None,
            },
            retryable: self.retryable(),
        }
        .serialize(serializer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_to_the_frontend_envelope() {
        let value = serde_json::to_value(AppError::not_found("track 42")).expect("serialize");
        assert_eq!(value["code"], "NOT_FOUND");
        assert_eq!(value["message"], "track 42");
        assert_eq!(value["retryable"], false);
    }

    #[test]
    fn io_errors_are_retryable() {
        let err = AppError::Io(std::io::Error::new(std::io::ErrorKind::TimedOut, "slow disk"));
        let value = serde_json::to_value(&err).expect("serialize");
        assert_eq!(value["code"], "IO");
        assert_eq!(value["retryable"], true);
    }
}
