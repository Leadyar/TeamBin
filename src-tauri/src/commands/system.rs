use crate::application::workspace;
use crate::domain::types::*;
use crate::error::AppError;
use crate::state::AppState;
use tauri::State;

#[tauri::command]
pub async fn health_check(state: State<'_, AppState>) -> Result<HealthStatus, AppError> {
    let pool = state.pool().await;
    workspace::health_check(&pool).await
}

/// Records the device's UI language so OS notifications and alarms rendered by
/// the backend match the interface. Persisted per device (not synced).
#[tauri::command]
pub async fn app_locale_set(state: State<'_, AppState>, locale: String) -> Result<(), AppError> {
    crate::infrastructure::i18n::set_current_locale(&locale);
    crate::infrastructure::i18n::persist_locale(&state.data_dir, &locale)
        .map_err(|error| AppError::Path(error.to_string()))?;
    state.notification_notify.notify_one();
    Ok(())
}

#[tauri::command]
pub async fn migration_status(state: State<'_, AppState>) -> Result<MigrationStatus, AppError> {
    let pool = state.pool().await;
    workspace::migration_status(&pool, &state.backups_dir).await
}

/// Trusted certificates and certificates rejected in this session.
#[tauri::command]
pub async fn tls_certificates(
    state: State<'_, AppState>,
) -> Result<crate::application::tls::TlsCertificates, AppError> {
    let pool = state.pool().await;
    crate::application::tls::list_certificates(&pool, crate::infrastructure::tls::trust_store())
        .await
}

/// Trusts a certificate a server presented and the app rejected.
#[tauri::command]
pub async fn tls_certificate_trust(
    state: State<'_, AppState>,
    input: crate::application::tls::TlsCertificateTrustInput,
) -> Result<crate::application::tls::TrustedCertificate, AppError> {
    let pool = state.pool().await;
    crate::application::tls::trust_certificate(
        &pool,
        crate::infrastructure::tls::trust_store(),
        input,
    )
    .await
}

#[tauri::command]
pub async fn tls_certificate_remove(
    state: State<'_, AppState>,
    input: crate::application::tls::TlsCertificateRemoveInput,
) -> Result<(), AppError> {
    let pool = state.pool().await;
    crate::application::tls::remove_certificate(
        &pool,
        crate::infrastructure::tls::trust_store(),
        input,
    )
    .await
}
