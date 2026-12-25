//! Trusted-certificate workflows: list, trust a rejected certificate, remove.

use crate::error::AppError;
use crate::infrastructure::tls::{
    is_valid_fingerprint, normalize_fingerprint, normalize_host, trust_store, TrustStore,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustedCertificate {
    pub id: String,
    pub host: String,
    pub sha256: String,
    pub reason: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockedCertificate {
    pub host: String,
    pub sha256: String,
    pub reason: String,
    pub last_seen_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsCertificates {
    pub trusted: Vec<TrustedCertificate>,
    pub blocked: Vec<BlockedCertificate>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsCertificateTrustInput {
    pub host: String,
    pub sha256: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsCertificateRemoveInput {
    pub id: String,
}

async fn trusted_rows(pool: &SqlitePool) -> Result<Vec<TrustedCertificate>, AppError> {
    let rows: Vec<(String, String, String, Option<String>, String)> = sqlx::query_as(
        "SELECT id, host, sha256, reason, created_at FROM tls_trusted_certificates
         ORDER BY host ASC, created_at ASC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(id, host, sha256, reason, created_at)| TrustedCertificate {
                id,
                host,
                sha256,
                reason,
                created_at,
            },
        )
        .collect())
}

/// Loads the pinned certificates into `store`.
pub async fn load_trusted_into(pool: &SqlitePool, store: &TrustStore) -> Result<(), AppError> {
    let rows = trusted_rows(pool).await?;
    store.set_trusted(rows.into_iter().map(|row| (row.host, row.sha256)));
    Ok(())
}

/// Loads the pinned certificates into the process-wide store.
pub async fn load_trusted_certificates(pool: &SqlitePool) -> Result<(), AppError> {
    load_trusted_into(pool, trust_store()).await
}

pub async fn list_certificates(
    pool: &SqlitePool,
    store: &TrustStore,
) -> Result<TlsCertificates, AppError> {
    Ok(TlsCertificates {
        trusted: trusted_rows(pool).await?,
        blocked: store
            .rejected()
            .into_iter()
            .map(|cert| BlockedCertificate {
                host: cert.host,
                sha256: cert.sha256,
                reason: cert.reason,
                last_seen_at: cert.last_seen_at.to_rfc3339(),
            })
            .collect(),
    })
}

/// Trusts a certificate the app rejected in this session. Only a certificate
/// that a server actually presented can be trusted, so the UI cannot pin an
/// arbitrary fingerprint.
pub async fn trust_certificate(
    pool: &SqlitePool,
    store: &TrustStore,
    input: TlsCertificateTrustInput,
) -> Result<TrustedCertificate, AppError> {
    let host = normalize_host(&input.host);
    if host.is_empty() || !is_valid_fingerprint(&input.sha256) {
        return Err(AppError::InvalidInput(
            "a host and a SHA-256 fingerprint are required".to_owned(),
        ));
    }
    let sha256 = normalize_fingerprint(&input.sha256);
    let rejected = store.find_rejected(&host, &sha256).ok_or_else(|| {
        AppError::InvalidInput("this certificate was not presented by the server".to_owned())
    })?;
    let row = TrustedCertificate {
        id: Uuid::new_v4().to_string(),
        host,
        sha256,
        reason: Some(rejected.reason),
        created_at: Utc::now().to_rfc3339(),
    };
    sqlx::query(
        "INSERT INTO tls_trusted_certificates (id, host, sha256, reason, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (host, sha256) DO NOTHING",
    )
    .bind(&row.id)
    .bind(&row.host)
    .bind(&row.sha256)
    .bind(&row.reason)
    .bind(&row.created_at)
    .execute(pool)
    .await?;
    load_trusted_into(pool, store).await?;
    Ok(row)
}

pub async fn remove_certificate(
    pool: &SqlitePool,
    store: &TrustStore,
    input: TlsCertificateRemoveInput,
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM tls_trusted_certificates WHERE id = ?")
        .bind(&input.id)
        .execute(pool)
        .await?;
    load_trusted_into(pool, store).await
}
