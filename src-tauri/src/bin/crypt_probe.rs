// 迁移验证用小工具：只报告解密是否成功与长度，不输出明文。
// 用法：cargo run --bin crypt_probe -- <enc:v1:...>
fn main() {
    println!("available={}", sooboo_mysql_lib::crypto::is_available());
    if let Some(cipher) = std::env::args().nth(1) {
        let plain = sooboo_mysql_lib::crypto::decrypt(&cipher);
        println!("decrypt_ok={}", !plain.is_empty());
        println!("plain_len={}", plain.chars().count());
    }
}