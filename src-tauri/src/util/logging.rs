//! Structured logging to stderr and a rolling file in the app's state directory.

use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::EnvFilter;

use crate::config::paths::AppPaths;

pub fn init(paths: &AppPaths) {
    let file_appender = tracing_appender::rolling::daily(&paths.log_dir, "veyra.log");
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);

    // The guard flushes the writer on drop, which never happens for the life of
    // the process; leaking it is the documented way to keep the appender alive.
    let _guard: &'static mut WorkerGuard = Box::leak(Box::new(guard));

    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("veyra_lib=debug,tauri=info,wry=warn"));

    let registry = tracing_subscriber::registry()
        .with(filter)
        .with(tracing_subscriber::fmt::layer().with_writer(std::io::stderr))
        .with(
            tracing_subscriber::fmt::layer()
                .with_writer(non_blocking)
                .with_ansi(false),
        );

    // Android has no usable stderr: send events to logcat (`adb logcat -s veyra`).
    // An `Option` layer is a no-op when the logcat writer cannot be created.
    #[cfg(target_os = "android")]
    let registry = registry.with(tracing_android::layer("veyra").ok());

    let _ = registry.try_init();
}
