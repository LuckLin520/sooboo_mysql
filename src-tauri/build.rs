use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;

/// 把打包资源的内容哈希编译进二进制，运行时校验资源是否被替换。
/// 资源由 `npm run build:sidecar` / `npm run build:web` 生成。
fn main() {
    tauri_build::build();

    let loader = hash_file("resources/backend/loader.cjs");
    let bytecode = hash_file("resources/backend/backend.jsc");

    let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR missing"));
    let code = format!(
        "pub const LOADER_CJS_SHA256: Option<&str> = {};\n\
         pub const BACKEND_JSC_SHA256: Option<&str> = {};\n",
        option_literal(loader),
        option_literal(bytecode),
    );
    fs::write(out_dir.join("integrity_hashes.rs"), code).expect("write integrity hashes");

    // 资源变化时重新计算哈希
    println!("cargo:rerun-if-changed=resources/backend/loader.cjs");
    println!("cargo:rerun-if-changed=resources/backend/backend.jsc");
}

fn hash_file(path: &str) -> Option<String> {
    let data = fs::read(path).ok()?;
    let mut hasher = Sha256::new();
    hasher.update(&data);
    Some(format!("{:x}", hasher.finalize()))
}

fn option_literal(value: Option<String>) -> String {
    match value {
        Some(hash) => format!("Some(\"{hash}\")"),
        None => "None".to_string(),
    }
}