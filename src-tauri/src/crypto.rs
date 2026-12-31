//! 敏感字段加密（数据库密码等），保持与原 Electron 版完全兼容。
//!
//! Electron 30 的 `safeStorage` 在 Windows 上使用 Chromium OSCrypt 的 v10 格式：
//!   - 真实密钥随机生成，用 DPAPI 保护后以 base64 存在 `<userData>/Local State`
//!     的 `os_crypt.encrypted_key`（去掉 5 字节 "DPAPI" 前缀后做 CryptUnprotectData）
//!   - 密文 = `v10` + 12 字节 nonce + AES-256-GCM(ciphertext || tag)
//!   - 应用层再额外加 `enc:v1:` 前缀与 base64 编码
//!
//! 迁移策略：首次启动优先复用 Electron 的密钥并把它用 DPAPI 备份到
//! `~/.sooboo/data/.oscrypt_key`，之后不再依赖 Electron 目录；老密文无需重填。
//! 非 Windows 平台暂时返回不可用（与旧版 Linux 无 keyring 时降级明文一致）。

use base64::Engine;
use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;

const ENC_PREFIX: &str = "enc:v1:";
const OSCRYPT_V10: &[u8] = b"v10";
const NONCE_LEN: usize = 12;

static KEY: OnceLock<Option<Vec<u8>>> = OnceLock::new();

fn key() -> Option<&'static Vec<u8>> {
    KEY.get_or_init(load_key).as_ref()
}

pub fn is_available() -> bool {
    key().is_some()
}

pub fn encrypt(plaintext: &str) -> String {
    if plaintext.is_empty() {
        return String::new();
    }
    if plaintext.starts_with(ENC_PREFIX) {
        return plaintext.to_string();
    }
    let Some(key) = key() else {
        // 系统加密不可用时降级为明文，避免丢数据（与旧版行为一致）
        return plaintext.to_string();
    };

    let cipher = match aes_gcm::Aes256Gcm::new_from_slice(key) {
        Ok(c) => c,
        Err(_) => return plaintext.to_string(),
    };
    use aes_gcm::aead::Aead;
    use aes_gcm::{KeyInit, Nonce};

    let mut nonce_bytes = [0u8; NONCE_LEN];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let Ok(ciphertext) = cipher.encrypt(nonce, plaintext.as_bytes()) else {
        return plaintext.to_string();
    };

    let mut blob = Vec::with_capacity(OSCRYPT_V10.len() + NONCE_LEN + ciphertext.len());
    blob.extend_from_slice(OSCRYPT_V10);
    blob.extend_from_slice(&nonce_bytes);
    blob.extend_from_slice(&ciphertext);
    format!(
        "{ENC_PREFIX}{}",
        base64::engine::general_purpose::STANDARD.encode(blob)
    )
}

pub fn decrypt(ciphertext: &str) -> String {
    if ciphertext.is_empty() {
        return String::new();
    }
    if !ciphertext.starts_with(ENC_PREFIX) {
        return ciphertext.to_string();
    }
    let Some(key) = key() else {
        return String::new();
    };
    let Ok(blob) = base64::engine::general_purpose::STANDARD.decode(&ciphertext[ENC_PREFIX.len()..])
    else {
        return String::new();
    };
    if blob.len() < OSCRYPT_V10.len() + NONCE_LEN + 16 || !blob.starts_with(OSCRYPT_V10) {
        return String::new();
    }

    use aes_gcm::aead::Aead;
    use aes_gcm::{Aes256Gcm, KeyInit, Nonce};

    let Ok(cipher) = Aes256Gcm::new_from_slice(key) else {
        return String::new();
    };
    let nonce = Nonce::from_slice(&blob[OSCRYPT_V10.len()..OSCRYPT_V10.len() + NONCE_LEN]);
    let data = &blob[OSCRYPT_V10.len() + NONCE_LEN..];
    match cipher.decrypt(nonce, data) {
        Ok(plain) => String::from_utf8_lossy(&plain).to_string(),
        Err(_) => String::new(),
    }
}

// ===== 密钥加载 =====

fn load_key() -> Option<Vec<u8>> {
    let key_file = key_file_path();
    if let Ok(blob) = fs::read(&key_file) {
        if let Some(key) = dpapi_unprotect(&blob) {
            if key.len() == 32 {
                return Some(key);
            }
        }
    }

    if let Some(key) = load_electron_key() {
        save_key(&key);
        return Some(key);
    }

    // 全新安装（没有旧 Electron 数据）：生成新密钥并持久化
    let mut key = vec![0u8; 32];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut key);
    save_key(&key);
    Some(key)
}

fn save_key(key: &[u8]) {
    let path = key_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Some(blob) = dpapi_protect(key) {
        let _ = fs::write(&path, blob);
    }
}

fn key_file_path() -> PathBuf {
    home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".sooboo")
        .join("data")
        .join(".oscrypt_key")
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

/// 从 Electron 的 `<userData>/Local State` 读取 os_crypt 密钥
fn load_electron_key() -> Option<Vec<u8>> {
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from)?;
    let mut candidates: Vec<PathBuf> = vec![
        appdata.join("sooboo-mysql"),
        appdata.join("SooBoo Mysql"),
        appdata.join("SooBoo Mysql Client"),
    ];

    // 兜底扫描：目录名包含 sooboo 的都试一遍（应对产品名调整）
    if let Ok(entries) = fs::read_dir(&appdata) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name.contains("sooboo") {
                candidates.push(entry.path());
            }
        }
    }

    for dir in candidates {
        let local_state = dir.join("Local State");
        let Ok(text) = fs::read_to_string(&local_state) else {
            continue;
        };
        let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        let Some(encoded) = json
            .get("os_crypt")
            .and_then(|v| v.get("encrypted_key"))
            .and_then(|v| v.as_str())
        else {
            continue;
        };
        let Ok(mut blob) = base64::engine::general_purpose::STANDARD.decode(encoded) else {
            continue;
        };
        // 前缀 "DPAPI" 表示密钥本身被 DPAPI 保护
        if blob.len() > 5 && &blob[..5] == b"DPAPI" {
            blob.drain(..5);
        }
        if let Some(key) = dpapi_unprotect(&blob) {
            if key.len() == 32 {
                return Some(key);
            }
        }
    }
    None
}

// ===== Windows DPAPI =====

#[cfg(windows)]
mod dpapi {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB,
    };

    fn input_blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB {
            cbData: data.len() as u32,
            pbData: data.as_ptr() as *mut u8,
        }
    }

    unsafe fn take_output(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(HLOCAL(out.pbData as *mut core::ffi::c_void));
        bytes
    }

    pub fn protect(data: &[u8]) -> Option<Vec<u8>> {
        unsafe {
            let input = input_blob(data);
            let mut output = CRYPT_INTEGER_BLOB::default();
            CryptProtectData(
                &input,
                None,
                None,
                None,
                None,
                0,
                &mut output,
            )
            .ok()?;
            Some(take_output(output))
        }
    }

    pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
        unsafe {
            let input = input_blob(data);
            let mut output = CRYPT_INTEGER_BLOB::default();
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                0,
                &mut output,
            )
            .ok()?;
            Some(take_output(output))
        }
    }
}

#[cfg(windows)]
fn dpapi_protect(data: &[u8]) -> Option<Vec<u8>> {
    dpapi::protect(data)
}

#[cfg(windows)]
fn dpapi_unprotect(data: &[u8]) -> Option<Vec<u8>> {
    dpapi::unprotect(data)
}

#[cfg(not(windows))]
fn dpapi_protect(_data: &[u8]) -> Option<Vec<u8>> {
    None
}

#[cfg(not(windows))]
fn dpapi_unprotect(_data: &[u8]) -> Option<Vec<u8>> {
    None
}