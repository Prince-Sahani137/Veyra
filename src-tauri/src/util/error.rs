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
    #[error("{0}")]
    AudioDevice(String),
    #[error("{0}")]
    AudioDeviceLost(String),
    #[error("{0}")]
    AudioDecode(String),
    /// Credentials are missing, expired or rejected by a provider.
    #[error("{0}")]
    Unauthorized(String),
    /// A provider could not be reached or returned an unusable response.
    #[error("{0}")]
    Network(String),
    #[error("{0}")]
    RateLimited(String),
    #[error("{0}")]
    Unsupported(String),
    #[error("{0}")]
    Unavailable(String),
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

    pub fn io(message: impl Into<String>) -> Self {
        Self::Io(std::io::Error::other(message.into()))
    }

    pub fn audio_device(message: impl Into<String>) -> Self {
        Self::AudioDevice(message.into())
    }

    pub fn audio_device_lost(message: impl Into<String>) -> Self {
        Self::AudioDeviceLost(message.into())
    }

    pub fn audio_decode(message: impl Into<String>) -> Self {
        Self::AudioDecode(message.into())
    }

    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self::Unauthorized(message.into())
    }

    pub fn network(message: impl Into<String>) -> Self {
        Self::Network(message.into())
    }

    pub fn rate_limited(message: impl Into<String>) -> Self {
        Self::RateLimited(message.into())
    }

    pub fn unsupported(message: impl Into<String>) -> Self {
        Self::Unsupported(message.into())
    }

    pub fn unavailable(message: impl Into<String>) -> Self {
        Self::Unavailable(message.into())
    }

    /// Stable machine-readable code. Adding a variant is a breaking change for
    /// the frontend error map, so keep this list closed and documented.
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidInput(_) => "INVALID_INPUT",
            Self::NotFound(_) => "NOT_FOUND",
            Self::Internal(_) => "INTERNAL",
            Self::Io(_) => "IO",
            Self::AudioDevice(_) => "AUDIO_DEVICE",
            Self::AudioDeviceLost(_) => "AUDIO_DEVICE_LOST",
            Self::AudioDecode(_) => "AUDIO_DECODE",
            Self::Unauthorized(_) => "UNAUTHORIZED",
            Self::Network(_) => "NETWORK",
            Self::RateLimited(_) => "RATE_LIMITED",
            Self::Unsupported(_) => "UNSUPPORTED",
            Self::Unavailable(_) => "UNAVAILABLE",
        }
    }

    /// Whether retrying the same operation could plausibly succeed.
    pub fn retryable(&self) -> bool {
        matches!(
            self,
            Self::Io(_) | Self::AudioDeviceLost(_) | Self::Network(_) | Self::RateLimited(_)
        )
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
        let err = AppError::Io(std::io::Error::new(
            std::io::ErrorKind::TimedOut,
            "slow disk",
        ));
        let value = serde_json::to_value(&err).expect("serialize");
        assert_eq!(value["code"], "IO");
        assert_eq!(value["retryable"], true);
    }

    #[test]
    fn provider_errors_have_stable_codes() {
        let unauthorized = serde_json::to_value(AppError::unauthorized("sign in")).expect("json");
        assert_eq!(unauthorized["code"], "UNAUTHORIZED");
        assert_eq!(unauthorized["retryable"], false);
        let network = serde_json::to_value(AppError::network("offline")).expect("json");
        assert_eq!(network["code"], "NETWORK");
        assert_eq!(network["retryable"], true);
        let limited = serde_json::to_value(AppError::rate_limited("slow down")).expect("json");
        assert_eq!(limited["code"], "RATE_LIMITED");
        assert_eq!(limited["retryable"], true);
    }
}
