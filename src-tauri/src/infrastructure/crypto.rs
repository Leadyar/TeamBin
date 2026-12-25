use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use ring::pbkdf2;
use ring::rand::{SecureRandom, SystemRandom};
use std::num::NonZeroU32;
use std::path::Path;

use crate::domain::attachment_digest;
use crate::error::AppError;

const MAGIC_PASSPHRASE: &[u8; 6] = b"TPBK01";
const MAGIC_RAW_KEY: &[u8; 6] = b"TPBK02";
const SALT_LEN: usize = 16;
const PBKDF2_ITERATIONS: u32 = 100_000;

pub fn sha256_file(path: &Path) -> Result<String, AppError> {
    let content = std::fs::read(path).map_err(|error| AppError::Path(error.to_string()))?;
    Ok(attachment_digest(&content))
}

pub fn generate_random_key() -> Result<[u8; 32], AppError> {
    let rng = SystemRandom::new();
    let mut key = [0u8; 32];
    rng.fill(&mut key).map_err(|_| AppError::Credential)?;
    Ok(key)
}

fn derive_key(passphrase: &str, salt: &[u8]) -> Result<[u8; 32], AppError> {
    if passphrase.trim().is_empty() {
        return Err(AppError::InvalidInput(
            "backup passphrase cannot be empty".to_owned(),
        ));
    }
    let iterations = NonZeroU32::new(PBKDF2_ITERATIONS).expect("non-zero iterations");
    let mut key = [0u8; 32];
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        iterations,
        salt,
        passphrase.as_bytes(),
        &mut key,
    );
    Ok(key)
}

fn seal_with_key(
    key_bytes: &[u8; 32],
    aad: &[u8],
    plaintext: &[u8],
) -> Result<(Vec<u8>, [u8; NONCE_LEN]), AppError> {
    let rng = SystemRandom::new();
    let mut nonce_bytes = [0u8; NONCE_LEN];
    rng.fill(&mut nonce_bytes)
        .map_err(|_| AppError::InvalidInput("could not generate encryption nonce".to_owned()))?;
    let unbound = UnboundKey::new(&AES_256_GCM, key_bytes)
        .map_err(|_| AppError::InvalidInput("invalid encryption key".to_owned()))?;
    let key = LessSafeKey::new(unbound);
    let mut in_out = plaintext.to_vec();
    key.seal_in_place_append_tag(
        Nonce::assume_unique_for_key(nonce_bytes),
        Aad::from(aad),
        &mut in_out,
    )
    .map_err(|_| AppError::InvalidInput("encryption failed".to_owned()))?;
    Ok((in_out, nonce_bytes))
}

fn open_with_key(
    key_bytes: &[u8; 32],
    aad: &[u8],
    nonce_bytes: [u8; NONCE_LEN],
    ciphertext: &[u8],
) -> Result<Vec<u8>, AppError> {
    let unbound = UnboundKey::new(&AES_256_GCM, key_bytes)
        .map_err(|_| AppError::invalid("errors.invalid.decryptionKey"))?;
    let key = LessSafeKey::new(unbound);
    let mut in_out = ciphertext.to_vec();
    let decrypted = key
        .open_in_place(
            Nonce::assume_unique_for_key(nonce_bytes),
            Aad::from(aad),
            &mut in_out,
        )
        .map_err(|_| {
            AppError::InvalidInput(
                "invalid backup passphrase, key, or corrupted backup archive".to_owned(),
            )
        })?;
    Ok(decrypted.to_vec())
}

pub fn encrypt_with_passphrase(plaintext: &[u8], passphrase: &str) -> Result<Vec<u8>, AppError> {
    let rng = SystemRandom::new();
    let mut salt = [0u8; SALT_LEN];
    rng.fill(&mut salt)
        .map_err(|_| AppError::InvalidInput("could not generate salt".to_owned()))?;
    let key = derive_key(passphrase, &salt)?;
    let (ciphertext, nonce) = seal_with_key(&key, MAGIC_PASSPHRASE, plaintext)?;
    let mut out =
        Vec::with_capacity(MAGIC_PASSPHRASE.len() + SALT_LEN + NONCE_LEN + ciphertext.len());
    out.extend_from_slice(MAGIC_PASSPHRASE);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn decrypt_with_passphrase(blob: &[u8], passphrase: &str) -> Result<Vec<u8>, AppError> {
    let header_len = MAGIC_PASSPHRASE.len() + SALT_LEN + NONCE_LEN;
    if blob.len() <= header_len || &blob[0..MAGIC_PASSPHRASE.len()] != MAGIC_PASSPHRASE {
        return Err(AppError::InvalidInput(
            "invalid passphrase-encrypted backup format".to_owned(),
        ));
    }
    let salt = &blob[MAGIC_PASSPHRASE.len()..MAGIC_PASSPHRASE.len() + SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    nonce.copy_from_slice(&blob[MAGIC_PASSPHRASE.len() + SALT_LEN..header_len]);
    let key = derive_key(passphrase, salt)?;
    open_with_key(&key, MAGIC_PASSPHRASE, nonce, &blob[header_len..])
}

pub fn encrypt_with_raw_key(plaintext: &[u8], key: &[u8; 32]) -> Result<Vec<u8>, AppError> {
    let (ciphertext, nonce) = seal_with_key(key, MAGIC_RAW_KEY, plaintext)?;
    let mut out = Vec::with_capacity(MAGIC_RAW_KEY.len() + NONCE_LEN + ciphertext.len());
    out.extend_from_slice(MAGIC_RAW_KEY);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn decrypt_with_raw_key(blob: &[u8], key: &[u8; 32]) -> Result<Vec<u8>, AppError> {
    let header_len = MAGIC_RAW_KEY.len() + NONCE_LEN;
    if blob.len() <= header_len || &blob[0..MAGIC_RAW_KEY.len()] != MAGIC_RAW_KEY {
        return Err(AppError::InvalidInput(
            "invalid key-encrypted backup format".to_owned(),
        ));
    }
    let mut nonce = [0u8; NONCE_LEN];
    nonce.copy_from_slice(&blob[MAGIC_RAW_KEY.len()..header_len]);
    open_with_key(key, MAGIC_RAW_KEY, nonce, &blob[header_len..])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_passphrase_and_key_encryption() {
        let payload = b"teambin-backup-payload";
        let encrypted = encrypt_with_passphrase(payload, "correct-horse-battery-staple").unwrap();
        assert_eq!(
            decrypt_with_passphrase(&encrypted, "correct-horse-battery-staple").unwrap(),
            payload
        );
        assert!(decrypt_with_passphrase(&encrypted, "wrong-passphrase").is_err());

        let key = generate_random_key().unwrap();
        let sealed = encrypt_with_raw_key(payload, &key).unwrap();
        assert_eq!(decrypt_with_raw_key(&sealed, &key).unwrap(), payload);
        let mut wrong_key = key;
        wrong_key[0] ^= 0xff;
        assert!(decrypt_with_raw_key(&sealed, &wrong_key).is_err());
    }
}
