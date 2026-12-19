//! Opening an http(s) link in the system browser.
//!
//! Desktop platforms use the `open` crate. Android asks the Kotlin bridge to
//! fire an `ACTION_VIEW` intent, so callers keep going through this one
//! function.

use crate::util::error::AppError;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
pub fn open_url(url: &str) -> Result<(), AppError> {
    open::that(url)
        .map_err(|error| AppError::unsupported(format!("Could not open the browser: {error}")))
}

#[cfg(target_os = "android")]
pub fn open_url(url: &str) -> Result<(), AppError> {
    crate::platform::android_media::open_url(url)
}

#[cfg(not(any(
    target_os = "linux",
    target_os = "windows",
    target_os = "macos",
    target_os = "android"
)))]
pub fn open_url(_url: &str) -> Result<(), AppError> {
    Err(AppError::unsupported(
        "Opening links is not available on this platform yet",
    ))
}
