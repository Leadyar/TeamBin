//! TLS trust for every outgoing connection (Jira, calendars, mail, IMAP).
//!
//! Certificates are verified against the system trust store plus the bundled
//! Mozilla roots. A server whose certificate fails that check (an internal
//! Exchange server with a private or self-signed certificate, for example)
//! is accepted only when the user has trusted that exact certificate for that
//! host: its SHA-256 fingerprint is pinned. Handshake signatures are always
//! verified, so a pin cannot be satisfied without the certificate's key.
//!
//! Rejected certificates are remembered for the session so the UI can show
//! the fingerprint and let the user trust it; nothing is ever pinned silently.

use chrono::{DateTime, Utc};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::client::WebPkiServerVerifier;
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

/// A certificate that failed verification and is not trusted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RejectedCertificate {
    pub host: String,
    pub sha256: String,
    pub reason: String,
    pub last_seen_at: DateTime<Utc>,
}

/// Pinned certificates (host + fingerprint) and this session's rejections.
#[derive(Default)]
pub struct TrustStore {
    trusted: RwLock<HashSet<(String, String)>>,
    rejected: Mutex<HashMap<(String, String), RejectedCertificate>>,
    rejected_notify: tokio::sync::Notify,
}

impl TrustStore {
    /// Replaces the pinned set (startup, restore, after a change).
    pub fn set_trusted(&self, pins: impl IntoIterator<Item = (String, String)>) {
        let next: HashSet<(String, String)> = pins
            .into_iter()
            .map(|(host, sha256)| (normalize_host(&host), normalize_fingerprint(&sha256)))
            .collect();
        if let Ok(mut rejected) = self.rejected.lock() {
            rejected.retain(|key, _| !next.contains(key));
        }
        if let Ok(mut guard) = self.trusted.write() {
            *guard = next;
        }
    }

    pub fn is_trusted(&self, host: &str, sha256: &str) -> bool {
        self.trusted
            .read()
            .map(|set| set.contains(&(normalize_host(host), normalize_fingerprint(sha256))))
            .unwrap_or(false)
    }

    pub fn rejected(&self) -> Vec<RejectedCertificate> {
        let mut list: Vec<RejectedCertificate> = self
            .rejected
            .lock()
            .map(|map| map.values().cloned().collect())
            .unwrap_or_default();
        list.sort_by(|a, b| b.last_seen_at.cmp(&a.last_seen_at));
        list
    }

    pub fn find_rejected(&self, host: &str, sha256: &str) -> Option<RejectedCertificate> {
        let key = (normalize_host(host), normalize_fingerprint(sha256));
        self.rejected.lock().ok()?.get(&key).cloned()
    }

    /// Records a rejection; wakes listeners the first time a certificate is seen.
    pub(crate) fn record_rejection(&self, host: String, sha256: String, reason: String) {
        let key = (host.clone(), sha256.clone());
        let is_new = match self.rejected.lock() {
            Ok(mut map) => {
                let is_new = !map.contains_key(&key);
                map.insert(
                    key,
                    RejectedCertificate {
                        host,
                        sha256,
                        reason,
                        last_seen_at: Utc::now(),
                    },
                );
                is_new
            }
            Err(_) => false,
        };
        if is_new {
            self.rejected_notify.notify_one();
        }
    }

    /// Resolves after a certificate not seen before in this session is rejected.
    pub async fn rejection_seen(&self) {
        self.rejected_notify.notified().await;
    }
}

impl std::fmt::Debug for TrustStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TrustStore").finish_non_exhaustive()
    }
}

/// The process-wide trust store used by the shared HTTP client and IMAP.
pub fn trust_store() -> &'static Arc<TrustStore> {
    static STORE: OnceLock<Arc<TrustStore>> = OnceLock::new();
    STORE.get_or_init(|| Arc::new(TrustStore::default()))
}

/// Uppercase, colon-separated SHA-256 of a DER certificate.
pub fn fingerprint(der: &[u8]) -> String {
    Sha256::digest(der)
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(":")
}

pub fn normalize_fingerprint(raw: &str) -> String {
    let hex: String = raw
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    hex.as_bytes()
        .chunks(2)
        .map(|pair| String::from_utf8_lossy(pair).into_owned())
        .collect::<Vec<_>>()
        .join(":")
}

pub fn normalize_host(raw: &str) -> String {
    raw.trim().trim_end_matches('.').to_ascii_lowercase()
}

/// True when `raw` is a well-formed SHA-256 fingerprint.
pub fn is_valid_fingerprint(raw: &str) -> bool {
    raw.chars().filter(|c| c.is_ascii_hexdigit()).count() == 64
        && raw.chars().all(|c| c.is_ascii_hexdigit() || c == ':')
}

#[derive(Debug)]
struct PinningVerifier {
    inner: Arc<WebPkiServerVerifier>,
    store: Arc<TrustStore>,
}

impl ServerCertVerifier for PinningVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        match self.inner.verify_server_cert(
            end_entity,
            intermediates,
            server_name,
            ocsp_response,
            now,
        ) {
            Ok(verified) => Ok(verified),
            Err(err) => {
                let host = normalize_host(&server_name.to_str());
                let sha256 = fingerprint(end_entity.as_ref());
                if self.store.is_trusted(&host, &sha256) {
                    return Ok(ServerCertVerified::assertion());
                }
                self.store.record_rejection(host, sha256, err.to_string());
                Err(err)
            }
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.inner.verify_tls12_signature(message, cert, dss)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.inner.verify_tls13_signature(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.inner.supported_verify_schemes()
    }
}

/// System roots plus the bundled Mozilla roots (native loading can be empty,
/// for example on Android).
fn root_store() -> RootCertStore {
    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    for cert in rustls_native_certs::load_native_certs().certs {
        let _ = roots.add(cert);
    }
    roots
}

fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// Builds a client config that verifies certificates and honours `store`'s pins.
pub fn client_config_with(
    roots: RootCertStore,
    store: Arc<TrustStore>,
) -> Result<ClientConfig, rustls::Error> {
    let provider = provider();
    let inner = WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider.clone())
        .build()
        .map_err(|err| rustls::Error::General(err.to_string()))?;
    Ok(ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(PinningVerifier { inner, store }))
        .with_no_client_auth())
}

/// The shared client config (built once; the roots load from the system).
pub fn client_config() -> Result<Arc<ClientConfig>, rustls::Error> {
    static CONFIG: OnceLock<Arc<ClientConfig>> = OnceLock::new();
    if let Some(config) = CONFIG.get() {
        return Ok(config.clone());
    }
    let config = Arc::new(client_config_with(root_store(), trust_store().clone())?);
    Ok(CONFIG.get_or_init(|| config).clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprints_normalize_to_uppercase_pairs() {
        assert_eq!(normalize_fingerprint("ab cd:ef"), "AB:CD:EF");
        assert!(is_valid_fingerprint(&fingerprint(b"x")));
        assert!(!is_valid_fingerprint("AB:CD"));
        assert!(!is_valid_fingerprint(&format!("{}zz", "A".repeat(64))));
    }

    #[test]
    fn pins_are_matched_by_host_and_fingerprint() {
        let store = TrustStore::default();
        let fp = fingerprint(b"cert");
        store.record_rejection(
            "mail.example.com".into(),
            fp.clone(),
            "unknown issuer".into(),
        );
        assert!(store.find_rejected("MAIL.example.com.", &fp).is_some());
        store.set_trusted([("Mail.Example.com".to_owned(), fp.to_lowercase())]);
        assert!(store.is_trusted("mail.example.com", &fp));
        assert!(!store.is_trusted("other.example.com", &fp));
        assert!(store.rejected().is_empty(), "trusting clears the rejection");
    }
}
