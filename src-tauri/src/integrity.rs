//! 打包资源完整性校验。
//!
//! `build.rs` 在编译期把 `resources/backend/loader.cjs` 与 `backend.jsc` 的
//! SHA-256 写进二进制；运行时逐字节校验，防止直接替换侧车资源注入代码。
//! 注意：这挡不住“同时 patch 主程序跳过校验”的高级攻击，只提高篡改成本。

use sha2::{Digest, Sha256};
use std::path::Path;

include!(concat!(env!("OUT_DIR"), "/integrity_hashes.rs"));

pub fn verify_backend_resources(loader: &Path, bytecode: &Path) -> Result<(), String> {
    verify_file(loader, LOADER_CJS_SHA256)?;
    verify_file(bytecode, BACKEND_JSC_SHA256)?;
    Ok(())
}

fn verify_file(path: &Path, expected: Option<&str>) -> Result<(), String> {
    let expected = expected.ok_or_else(|| {
        "后端资源哈希未嵌入（构建时未执行 build:sidecar？），请重新构建应用".to_string()
    })?;
    let data = std::fs::read(path)
        .map_err(|e| format!("读取后端资源失败 {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    hasher.update(&data);
    let actual = format!("{:x}", hasher.finalize());
    if actual == expected {
        Ok(())
    } else {
        Err(format!(
            "后端资源完整性校验失败（{}），文件可能被替换，请重新安装应用",
            path.display()
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::verify_backend_resources;
    use std::path::Path;

    #[test]
    fn bundled_sidecar_matches_compiled_hashes() {
        let loader = Path::new("resources/backend/loader.cjs");
        let bytecode = Path::new("resources/backend/backend.jsc");
        // 未执行 build:sidecar 的干净仓库跳过（发布构建一定会有）
        if !loader.exists() || !bytecode.exists() {
            return;
        }
        verify_backend_resources(loader, bytecode).expect("哈希应与构建产物一致");
    }
}