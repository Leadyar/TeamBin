use super::support::temp_pool;
use crate::application::tls::{self, TlsCertificateRemoveInput, TlsCertificateTrustInput};
use crate::infrastructure::tls::{client_config_with, fingerprint, TrustStore};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::RootCertStore;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const CERT_DER: &[u8] = include_bytes!("fixtures/tls-self-signed.cert.der");
const KEY_DER: &[u8] = include_bytes!("fixtures/tls-self-signed.key.der");

/// Serves `ok` over TLS with the self-signed `localhost` certificate.
async fn self_signed_server() -> u16 {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from(CERT_DER.to_vec())],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(KEY_DER.to_vec())),
        )
        .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                return;
            };
            let acceptor = acceptor.clone();
            tokio::spawn(async move {
                let Ok(mut tls) = acceptor.accept(stream).await else {
                    return;
                };
                let mut buf = [0u8; 1024];
                let _ = tls.read(&mut buf).await;
                let _ = tls
                    .write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
                    )
                    .await;
                let _ = tls.shutdown().await;
            });
        }
    });
    port
}

fn client(store: Arc<TrustStore>) -> reqwest::Client {
    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    reqwest::Client::builder()
        .use_preconfigured_tls(client_config_with(roots, store).unwrap())
        .build()
        .unwrap()
}

async fn fetch(client: &reqwest::Client, port: u16) -> Result<String, reqwest::Error> {
    client
        .get(format!("https://localhost:{port}/"))
        .send()
        .await?
        .text()
        .await
}

#[tokio::test]
async fn untrusted_certificates_are_rejected_until_the_user_trusts_them() {
    let pool = temp_pool().await;
    let port = self_signed_server().await;
    let store = Arc::new(TrustStore::default());
    let first = client(store.clone());
    let presented = fingerprint(CERT_DER);

    assert!(
        fetch(&first, port).await.is_err(),
        "verification is on by default"
    );
    let listed = tls::list_certificates(&pool, &store).await.unwrap();
    assert!(listed.trusted.is_empty());
    assert_eq!(listed.blocked.len(), 1);
    assert_eq!(listed.blocked[0].host, "localhost");
    assert_eq!(listed.blocked[0].sha256, presented);

    // A fingerprint the server never presented cannot be trusted.
    let forged = tls::trust_certificate(
        &pool,
        &store,
        TlsCertificateTrustInput {
            host: "localhost".into(),
            sha256: fingerprint(b"another certificate"),
        },
    )
    .await;
    assert!(forged.is_err());

    let trusted = tls::trust_certificate(
        &pool,
        &store,
        TlsCertificateTrustInput {
            host: "localhost".into(),
            sha256: presented.to_lowercase(),
        },
    )
    .await
    .unwrap();
    assert_eq!(fetch(&first, port).await.unwrap(), "ok");
    let listed = tls::list_certificates(&pool, &store).await.unwrap();
    assert_eq!(listed.trusted.len(), 1);
    assert!(listed.blocked.is_empty());

    // Pins survive a reload (startup or restore) from the database.
    let reloaded = Arc::new(TrustStore::default());
    tls::load_trusted_into(&pool, &reloaded).await.unwrap();
    assert!(reloaded.is_trusted("localhost", &presented));

    tls::remove_certificate(&pool, &store, TlsCertificateRemoveInput { id: trusted.id })
        .await
        .unwrap();
    let fresh = client(store.clone());
    assert!(
        fetch(&fresh, port).await.is_err(),
        "removing a pin revokes trust"
    );
}

#[tokio::test]
async fn a_pin_for_another_certificate_or_host_does_not_match() {
    let port = self_signed_server().await;
    let store = Arc::new(TrustStore::default());
    store.set_trusted([
        ("localhost".to_owned(), fingerprint(b"another certificate")),
        ("other.example".to_owned(), fingerprint(CERT_DER)),
    ]);
    assert!(fetch(&client(store), port).await.is_err());
}
