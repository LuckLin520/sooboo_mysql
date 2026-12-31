/**
 * 加密服务 - 通过 Electron safeStorage 对敏感字段(如数据库密码)做本机绑定加密。
 * 加密结果带 `enc:v1:` 前缀,便于与旧版明文数据共存。
 */
class CryptoService {
  async encrypt(plaintext: string): Promise<string> {
    if (!plaintext) return ''
    return window.ipcRenderer.invoke('crypto:encrypt', plaintext)
  }

  async decrypt(ciphertext: string): Promise<string> {
    if (!ciphertext) return ''
    return window.ipcRenderer.invoke('crypto:decrypt', ciphertext)
  }

  async isAvailable(): Promise<boolean> {
    return window.ipcRenderer.invoke('crypto:isAvailable')
  }
}

export const cryptoService = new CryptoService()
export default cryptoService
