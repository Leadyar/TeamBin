use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

use crate::error::AppError;
use crate::infrastructure::crypto::{
    decrypt_with_raw_key, encrypt_with_raw_key, generate_random_key,
};

pub trait CredentialStore: Send + Sync {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), AppError>;
    fn get_secret(&self, key: &str) -> Result<String, AppError>;
    fn delete_secret(&self, key: &str) -> Result<(), AppError>;
}

fn set_file_permissions_secure(path: &Path) {
    #[cfg(unix)]
    {
        if let Ok(metadata) = fs::metadata(path) {
            let mut permissions = metadata.permissions();
            permissions.set_mode(0o600);
            let _ = fs::set_permissions(path, permissions);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
pub struct KeyringCredentialStore {
    service_name: &'static str,
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
impl KeyringCredentialStore {
    pub const fn new() -> Self {
        Self {
            // Only early versions under the former name kept secrets here.
            service_name: "com.teampulse.desktop",
        }
    }

    fn entry(&self, key: &str) -> Result<keyring::Entry, AppError> {
        keyring::Entry::new(self.service_name, key).map_err(|_| AppError::Credential)
    }
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
impl CredentialStore for KeyringCredentialStore {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), AppError> {
        self.entry(key)?
            .set_password(value)
            .map_err(|_| AppError::Credential)
    }

    fn get_secret(&self, key: &str) -> Result<String, AppError> {
        self.entry(key)?
            .get_password()
            .map_err(|_| AppError::Credential)
    }

    fn delete_secret(&self, key: &str) -> Result<(), AppError> {
        self.entry(key)?
            .delete_credential()
            .map_err(|_| AppError::Credential)
    }
}

/// Encrypted local vault credential store.
/// Stores secrets encrypted with AES-256-GCM in `.secrets.vault` using a 256-bit
/// key in `.secrets.key` (with strict 0600 file permissions). Keeps an in-memory
/// cache so repeated reads (such as during Jira sync and issue discovery) never
/// prompt the OS keychain password. Automatically migrates any legacy secrets from
/// OS Keyring on first access.
pub struct EncryptedVaultCredentialStore {
    vault_path: PathBuf,
    key: [u8; 32],
    cache: RwLock<HashMap<String, String>>,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    fallback_keyring: KeyringCredentialStore,
}

fn load_or_create_key(key_path: &Path) -> Result<[u8; 32], AppError> {
    if key_path.exists() {
        let bytes = fs::read(key_path).map_err(|e| AppError::Path(e.to_string()))?;
        if bytes.len() == 32 {
            let mut k = [0u8; 32];
            k.copy_from_slice(&bytes);
            return Ok(k);
        }
    }
    let new_k = generate_random_key()?;
    fs::write(key_path, new_k).map_err(|e| AppError::Path(e.to_string()))?;
    set_file_permissions_secure(key_path);
    Ok(new_k)
}

impl EncryptedVaultCredentialStore {
    pub fn open(data_dir: &Path) -> Result<Self, AppError> {
        let key_path = data_dir.join(".secrets.key");
        let vault_path = data_dir.join(".secrets.vault");

        let key = load_or_create_key(&key_path)?;

        let mut map: HashMap<String, String> = HashMap::new();
        if vault_path.exists() {
            if let Ok(encrypted) = fs::read(&vault_path) {
                if !encrypted.is_empty() {
                    if let Ok(decrypted) = decrypt_with_raw_key(&encrypted, &key) {
                        if let Ok(parsed) =
                            serde_json::from_slice::<HashMap<String, String>>(&decrypted)
                        {
                            map = parsed;
                        }
                    }
                }
            }
        }

        Ok(Self {
            vault_path,
            key,
            cache: RwLock::new(map),
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            fallback_keyring: KeyringCredentialStore::new(),
        })
    }

    fn persist(&self, map: &HashMap<String, String>) -> Result<(), AppError> {
        let json_bytes = serde_json::to_vec(map).map_err(|_| AppError::Credential)?;
        let encrypted = encrypt_with_raw_key(&json_bytes, &self.key)?;
        let temp_path = self.vault_path.with_extension("tmp");
        fs::write(&temp_path, encrypted).map_err(|e| AppError::Path(e.to_string()))?;
        set_file_permissions_secure(&temp_path);
        fs::rename(&temp_path, &self.vault_path).map_err(|e| AppError::Path(e.to_string()))?;
        set_file_permissions_secure(&self.vault_path);
        Ok(())
    }
}

impl CredentialStore for EncryptedVaultCredentialStore {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), AppError> {
        let mut guard = self.cache.write().map_err(|_| AppError::Credential)?;
        guard.insert(key.to_string(), value.to_string());
        self.persist(&guard)?;
        Ok(())
    }

    fn get_secret(&self, key: &str) -> Result<String, AppError> {
        // 1. Check in-memory / local vault cache first (zero OS keychain prompts)
        {
            let guard = self.cache.read().map_err(|_| AppError::Credential)?;
            if let Some(val) = guard.get(key) {
                return Ok(val.clone());
            }
        }

        // 2. Fallback to OS keyring (migrates older saved token once, then stores in vault)
        #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
        if let Ok(legacy_val) = self.fallback_keyring.get_secret(key) {
            let _ = self.set_secret(key, &legacy_val);
            return Ok(legacy_val);
        }

        Err(AppError::Credential)
    }

    fn delete_secret(&self, key: &str) -> Result<(), AppError> {
        {
            let mut guard = self.cache.write().map_err(|_| AppError::Credential)?;
            guard.remove(key);
            self.persist(&guard)?;
        }
        #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
        let _ = self.fallback_keyring.delete_secret(key);
        Ok(())
    }
}

#[allow(dead_code)]
#[derive(Default)]
pub struct MemoryCredentialStore {
    secrets: Mutex<HashMap<String, String>>,
}

impl CredentialStore for MemoryCredentialStore {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), AppError> {
        self.secrets
            .lock()
            .map_err(|_| AppError::Credential)?
            .insert(key.to_owned(), value.to_owned());
        Ok(())
    }

    fn get_secret(&self, key: &str) -> Result<String, AppError> {
        self.secrets
            .lock()
            .map_err(|_| AppError::Credential)?
            .get(key)
            .cloned()
            .ok_or(AppError::Credential)
    }

    fn delete_secret(&self, key: &str) -> Result<(), AppError> {
        self.secrets
            .lock()
            .map_err(|_| AppError::Credential)?
            .remove(key);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn test_encrypted_vault_credential_store() {
        let temp_dir = std::env::temp_dir().join(format!("teambin-cred-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();

        // 1. Open vault and save secrets
        let store = EncryptedVaultCredentialStore::open(&temp_dir).unwrap();
        store
            .set_secret("jira-token-1", "pat-secret-12345")
            .unwrap();
        store
            .set_secret("calendar-pass", "pass-secret-67890")
            .unwrap();

        assert_eq!(
            store.get_secret("jira-token-1").unwrap(),
            "pat-secret-12345"
        );
        assert_eq!(
            store.get_secret("calendar-pass").unwrap(),
            "pass-secret-67890"
        );
        assert!(store.get_secret("non-existent").is_err());

        // 2. Re-open vault from disk in another instance
        let store2 = EncryptedVaultCredentialStore::open(&temp_dir).unwrap();
        assert_eq!(
            store2.get_secret("jira-token-1").unwrap(),
            "pat-secret-12345"
        );
        assert_eq!(
            store2.get_secret("calendar-pass").unwrap(),
            "pass-secret-67890"
        );

        // 3. Delete secret and verify persistence
        store2.delete_secret("jira-token-1").unwrap();
        assert!(store2.get_secret("jira-token-1").is_err());

        let store3 = EncryptedVaultCredentialStore::open(&temp_dir).unwrap();
        assert!(store3.get_secret("jira-token-1").is_err());
        assert_eq!(
            store3.get_secret("calendar-pass").unwrap(),
            "pass-secret-67890"
        );

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
