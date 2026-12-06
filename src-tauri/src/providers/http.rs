//! Shared HTTP plumbing for providers.
//!
//! Requests carry timeouts and a response size cap, never follow redirects (so a
//! bearer token cannot be forwarded to another host) and never log URLs, because
//! some providers put their client ID in the query string.

use std::sync::OnceLock;
use std::time::Duration;

use serde_json::Value;
use ureq::Agent;
use url::Url;

use crate::util::error::AppError;

pub const MAX_BODY_BYTES: u64 = 2 * 1024 * 1024;

/// Providers share one agent so its connection pool survives between calls.
/// A repeated search then skips the DNS/TLS handshake instead of paying for it
/// on every request. Cloning an `Agent` shares the same pool.
pub fn agent() -> Agent {
    static SHARED: OnceLock<Agent> = OnceLock::new();
    SHARED.get_or_init(build_agent).clone()
}

fn build_agent() -> Agent {
    let config = Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .http_status_as_error(false)
        .max_redirects(0)
        .user_agent(concat!("Veyra/", env!("CARGO_PKG_VERSION")))
        .build();
    Agent::new_with_config(config)
}

pub struct Response {
    pub status: u16,
    pub body: Value,
    retry_after: Option<String>,
}

impl Response {
    /// `Retry-After` in whole seconds, when the service sent one.
    pub fn retry_after_secs(&self) -> Option<u64> {
        self.retry_after
            .as_deref()
            .and_then(|value| value.trim().parse().ok())
    }

    /// Maps non-2xx statuses to the shared error type.
    pub fn ok(self) -> Result<Self, AppError> {
        match self.status {
            200..=299 => Ok(self),
            401 | 403 => Err(AppError::unauthorized(
                "The service rejected the stored credentials. Reconnect and try again.",
            )),
            404 => Err(AppError::not_found("The service could not find that item.")),
            429 => Err(AppError::RateLimited(match &self.retry_after {
                Some(seconds) => {
                    format!("The service is rate limiting requests. Retry in {seconds}s.")
                }
                None => "The service is rate limiting requests. Try again later.".to_owned(),
            })),
            _ => Err(AppError::network(
                "The service returned an unexpected error.",
            )),
        }
    }
}

fn transport(error: ureq::Error) -> AppError {
    tracing::debug!(kind = %error_kind(&error), "provider transport error");
    AppError::network(match error {
        ureq::Error::Timeout(_) => "The service did not respond in time.",
        _ => "Could not reach the service. Check your connection.",
    })
}

fn error_kind(error: &ureq::Error) -> &'static str {
    match error {
        ureq::Error::Timeout(_) => "timeout",
        ureq::Error::Io(_) => "io",
        ureq::Error::HostNotFound => "dns",
        _ => "other",
    }
}

fn finish(response: ureq::http::Response<ureq::Body>) -> Result<Response, AppError> {
    finish_limited(response, MAX_BODY_BYTES)
}

fn finish_limited(
    response: ureq::http::Response<ureq::Body>,
    limit: u64,
) -> Result<Response, AppError> {
    let mut response = response;
    let status = response.status().as_u16();
    let retry_after = response
        .headers()
        .get("retry-after")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let text = response
        .body_mut()
        .with_config()
        .limit(limit)
        .read_to_string()
        .map_err(transport)?;
    let body = if text.trim().is_empty() {
        Value::Null
    } else {
        match serde_json::from_str(&text) {
            Ok(value) => value,
            Err(_) if (200..300).contains(&status) => {
                return Err(AppError::network(
                    "The service sent an unreadable response.",
                ))
            }
            Err(_) => Value::Null,
        }
    };
    Ok(Response {
        status,
        body,
        retry_after,
    })
}

pub fn get(
    agent: &Agent,
    url: &str,
    query: &[(&str, &str)],
    bearer: Option<&str>,
) -> Result<Response, AppError> {
    let mut request = agent.get(url);
    for (key, value) in query {
        request = request.query(*key, *value);
    }
    if let Some(token) = bearer {
        request = request.header("Authorization", format!("Bearer {token}"));
    }
    finish(request.call().map_err(transport)?)
}

pub fn post_form(agent: &Agent, url: &str, form: &[(&str, &str)]) -> Result<Response, AppError> {
    let response = agent
        .post(url)
        .send_form(form.iter().copied())
        .map_err(transport)?;
    finish(response)
}

/// POSTs a JSON body with extra headers and a caller-chosen response cap.
/// YouTube Music's home page is larger than the 2 MiB default.
pub fn post_json(
    agent: &Agent,
    url: &str,
    headers: &[(&str, &str)],
    body: &Value,
    limit: u64,
) -> Result<Response, AppError> {
    let mut request = agent.post(url);
    for (key, value) in headers {
        request = request.header(*key, *value);
    }
    let response = request.send_json(body).map_err(transport)?;
    finish_limited(response, limit)
}

#[derive(Clone, Copy)]
pub enum Method {
    Post,
    Put,
}

pub fn send_empty(
    agent: &Agent,
    method: Method,
    url: &str,
    query: &[(&str, &str)],
    bearer: &str,
) -> Result<Response, AppError> {
    let mut request = match method {
        Method::Post => agent.post(url),
        Method::Put => agent.put(url),
    };
    for (key, value) in query {
        request = request.query(*key, *value);
    }
    let response = request
        .header("Authorization", format!("Bearer {bearer}"))
        .send_empty()
        .map_err(transport)?;
    finish(response)
}

/// Accepts only `https` URLs without credentials whose host is one of the
/// allowed domains (or a subdomain of one). Anything else is dropped, so a
/// malicious or buggy response can never make Veyra load an arbitrary URL.
pub fn https_url_on(raw: &str, domains: &[&str]) -> Option<String> {
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    domains
        .iter()
        .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
        .then(|| url.to_string())
}

/// Accepts `http` licence links by upgrading the scheme to `https` before the
/// same host/no-userinfo checks. Creative Commons links are still published as
/// `http://` by some providers (Jamendo does), and the scheme carries no
/// security meaning for a licence URL.
pub fn https_url_upgraded(raw: &str, domains: &[&str]) -> Option<String> {
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "http" {
        return https_url_on(raw, domains);
    }
    let mut upgraded = url;
    upgraded.set_scheme("https").ok()?;
    https_url_on(upgraded.as_str(), domains)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_validation_enforces_scheme_host_and_no_userinfo() {
        let allowed = ["jamendo.com"];
        assert!(https_url_on("https://usercontent.jamendo.com/?id=1", &allowed).is_some());
        assert!(https_url_on("https://jamendo.com/x", &allowed).is_some());
        assert!(https_url_on("http://jamendo.com/x", &allowed).is_none());
        assert!(https_url_on("https://evil.example/jamendo.com", &allowed).is_none());
        assert!(https_url_on("https://notjamendo.com/x", &allowed).is_none());
        assert!(https_url_on("https://jamendo.com@evil.example/", &allowed).is_none());
        assert!(https_url_on("javascript:alert(1)", &allowed).is_none());
        assert!(https_url_on("file:///etc/passwd", &allowed).is_none());
    }

    #[test]
    fn licence_links_are_upgraded_to_https() {
        let allowed = ["creativecommons.org"];
        assert_eq!(
            https_url_upgraded("http://creativecommons.org/licenses/by/4.0/", &allowed),
            Some("https://creativecommons.org/licenses/by/4.0/".to_owned())
        );
        assert!(https_url_upgraded("http://evil.example/cc", &allowed).is_none());
        assert!(https_url_upgraded("ftp://creativecommons.org/x", &allowed).is_none());
        assert!(https_url_upgraded("http://u:p@creativecommons.org/x", &allowed).is_none());
    }
}
