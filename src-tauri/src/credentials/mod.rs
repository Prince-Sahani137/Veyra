//! Secure credential storage.
//!
//! Secrets (OAuth tokens) live only in the operating system's credential store:
//! the Secret Service on Linux, Credential Manager on Windows, Apple Keychain on
//! macOS and Keystore on Android (`KeystoreStore` via the Kotlin plugin). There
//! is no plaintext or database fallback; if the store is unavailable, callers
//! get an `Unsupported` error and the provider stays disconnected.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use crate::util::error::AppError;

pub const SERVICE: &str = "io.github.prince-sahani.veyra";

pub trait CredentialStore: Send + Sync {
    fn backend(&self) -> &'static str;
    fn get(&self, key: &str) -> Result<Option<String>, AppError>;
    fn set(&self, key: &str, value: &str) -> Result<(), AppError>;
    fn delete(&self, key: &str) -> Result<(), AppError>;
}

/// Keys are fixed identifiers chosen by the application, never user input.
fn validate_key(key: &str) -> Result<(), AppError> {
    let valid = !key.is_empty()
        && key.len() <= 64
        && key.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-')
        });
    if valid {
        Ok(())
    } else {
        Err(AppError::invalid_input("invalid credential key"))
    }
}

/// In-memory store for tests. Never used in a release build path.
#[derive(Default)]
pub struct MemoryStore {
    values: Mutex<HashMap<String, String>>,
}

impl CredentialStore for MemoryStore {
    fn backend(&self) -> &'static str {
        "memory"
    }

    fn get(&self, key: &str) -> Result<Option<String>, AppError> {
        validate_key(key)?;
        Ok(self.values.lock().unwrap().get(key).cloned())
    }

    fn set(&self, key: &str, value: &str) -> Result<(), AppError> {
        validate_key(key)?;
        self.values
            .lock()
            .unwrap()
            .insert(key.to_owned(), value.to_owned());
        Ok(())
    }

    fn delete(&self, key: &str) -> Result<(), AppError> {
        validate_key(key)?;
        self.values.lock().unwrap().remove(key);
        Ok(())
    }
}

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
pub struct KeyringStore;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
impl KeyringStore {
    fn entry(key: &str) -> Result<keyring::Entry, AppError> {
        validate_key(key)?;
        keyring::Entry::new(SERVICE, key).map_err(map_keyring_error)
    }
}

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
fn map_keyring_error(error: keyring::Error) -> AppError {
    // Keyring errors never contain the secret, but the platform detail is only
    // logged, not shown to the user.
    tracing::warn!(error = %error, "secure credential store error");
    #[cfg(target_os = "linux")]
    let message = "Secure credential storage is unavailable. Run and unlock a Secret Service provider such as GNOME Keyring or KWallet.";
    #[cfg(target_os = "windows")]
    let message = "Windows Credential Manager is unavailable. Check that your Windows profile is loaded correctly.";
    #[cfg(target_os = "macos")]
    let message = "Apple Keychain is unavailable. Unlock your login keychain and try again.";
    AppError::unsupported(message)
}

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
impl CredentialStore for KeyringStore {
    fn backend(&self) -> &'static str {
        match std::env::consts::OS {
            "macos" => "Apple Keychain",
            "windows" => "Windows Credential Manager",
            _ => "Secret Service",
        }
    }

    fn get(&self, key: &str) -> Result<Option<String>, AppError> {
        match Self::entry(key)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(map_keyring_error(error)),
        }
    }

    fn set(&self, key: &str, value: &str) -> Result<(), AppError> {
        Self::entry(key)?
            .set_password(value)
            .map_err(map_keyring_error)
    }

    fn delete(&self, key: &str) -> Result<(), AppError> {
        match Self::entry(key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(map_keyring_error(error)),
        }
    }
}

/// Android Keystore, reached over the JNI bridge (`SecretStore.kt`).
#[cfg(target_os = "android")]
pub struct KeystoreStore;

#[cfg(target_os = "android")]
impl CredentialStore for KeystoreStore {
    fn backend(&self) -> &'static str {
        "android-keystore"
    }
    fn get(&self, key: &str) -> Result<Option<String>, AppError> {
        validate_key(key)?;
        crate::platform::android_media::secret_get(key)
    }
    fn set(&self, key: &str, value: &str) -> Result<(), AppError> {
        validate_key(key)?;
        crate::platform::android_media::secret_set(key, value)
    }
    fn delete(&self, key: &str) -> Result<(), AppError> {
        validate_key(key)?;
        crate::platform::android_media::secret_delete(key)
    }
}

/// Used on platforms where no native secure credential store is wired up.
#[cfg(not(any(
    target_os = "linux",
    target_os = "windows",
    target_os = "android",
    target_os = "macos"
)))]
pub struct UnavailableStore;

#[cfg(not(any(
    target_os = "linux",
    target_os = "windows",
    target_os = "android",
    target_os = "macos"
)))]
impl CredentialStore for UnavailableStore {
    fn backend(&self) -> &'static str {
        "unavailable"
    }
    fn get(&self, _: &str) -> Result<Option<String>, AppError> {
        Err(unavailable())
    }
    fn set(&self, _: &str, _: &str) -> Result<(), AppError> {
        Err(unavailable())
    }
    fn delete(&self, _: &str) -> Result<(), AppError> {
        Err(unavailable())
    }
}

#[cfg(not(any(
    target_os = "linux",
    target_os = "windows",
    target_os = "android",
    target_os = "macos"
)))]
fn unavailable() -> AppError {
    AppError::unsupported("Secure credential storage is not available on this platform yet.")
}

pub fn default_store() -> Arc<dyn CredentialStore> {
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    {
        Arc::new(KeyringStore)
    }
    #[cfg(target_os = "android")]
    {
        Arc::new(KeystoreStore)
    }
    #[cfg(not(any(
        target_os = "linux",
        target_os = "windows",
        target_os = "android",
        target_os = "macos"
    )))]
    {
        Arc::new(UnavailableStore)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_store_round_trips() {
        let store = MemoryStore::default();
        assert_eq!(store.get("spotify.tokens").unwrap(), None);
        store.set("spotify.tokens", "secret").unwrap();
        assert_eq!(
            store.get("spotify.tokens").unwrap().as_deref(),
            Some("secret")
        );
        store.delete("spotify.tokens").unwrap();
        assert_eq!(store.get("spotify.tokens").unwrap(), None);
    }

    #[test]
    fn rejects_unsafe_keys() {
        let store = MemoryStore::default();
        for key in ["", "Has Space", "../x", "UPPER", &"a".repeat(65)] {
            assert!(store.set(key, "v").is_err(), "{key:?} should be rejected");
        }
    }
}
