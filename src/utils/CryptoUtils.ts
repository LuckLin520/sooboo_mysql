import CryptoJS from 'crypto-js'
import JSEncrypt from 'jsencrypt'

const IV_LEN = 16;
const IV_WORDS = IV_LEN / 4
class CryptoUtils {
  public static generateAESKey() {
    return CryptoJS.enc.Utf8.parse(CryptoJS.lib.WordArray.random(8).toString(CryptoJS.enc.Hex))
  }
  public static encryptRSA(key: CryptoJS.lib.WordArray) {
    const keyStr = CryptoJS.enc.Utf8.stringify(key)
    const encryptor = new JSEncrypt()
    encryptor.setPublicKey(import.meta.env.VITE_SERVER_PUBLIC_KEY)
    return encryptor.encrypt(keyStr)
  }
  public static encryptPayload(data: string) {
    const key = CryptoUtils.generateAESKey()
    const rsaKey = CryptoUtils.encryptRSA(key)!
    if (!rsaKey) throw new Error()
    const keyBlock = CryptoJS.enc.Base64.parse(rsaKey)
    const encrypted = CryptoJS.AES.encrypt(data, key, {
      iv: CryptoJS.lib.WordArray.random(IV_LEN),
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7
    })
    return {
      key,
      payload: CryptoJS.enc.Base64.stringify(encrypted.iv.clone().concat(keyBlock).concat(encrypted.ciphertext))
    }
  }
  public static encryptAES(data: string, key: CryptoJS.lib.WordArray) {
    const encrypted = CryptoJS.AES.encrypt(data, key, {
      iv: CryptoJS.lib.WordArray.random(IV_LEN),
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7
    })
    return CryptoJS.enc.Base64.stringify(encrypted.iv.clone().concat(encrypted.ciphertext))
  }
  public static decryptAES(data: string, key: CryptoJS.lib.WordArray) {
    const payload = CryptoJS.enc.Base64.parse(data);
    const iv = CryptoJS.lib.WordArray.create(payload.words.slice(0, IV_WORDS), IV_LEN);
    const ciphertext = CryptoJS.lib.WordArray.create(payload.words.slice(IV_WORDS), payload.sigBytes - IV_LEN);
    const decrypted = CryptoJS.AES.decrypt(CryptoJS.lib.CipherParams.create({ ciphertext }), key, {
      iv,
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7
    })
    return decrypted.toString(CryptoJS.enc.Utf8)
  }
}

export default CryptoUtils
