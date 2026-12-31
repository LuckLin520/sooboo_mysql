import { ofetch } from 'ofetch'
import type { ResponseType } from 'ofetch'
import CryptoUtils from '@/utils/CryptoUtils'
import { Storage } from '@/utils/Storage'

const TOKEN_SUBJECT = 'Authorization'
const TOKEN_PREFIX = 'Bearer '

type HttpExtra = {
  isEncry?: boolean
  aesKey?: ReturnType<typeof CryptoUtils.generateAESKey>
}

declare module 'ofetch' {
  interface FetchOptions<R extends ResponseType = ResponseType, T = any> {
    extra?: HttpExtra
  }
}

// 登出处理器：可由上层（store）注入，做完整登出（清 token + 清 service 会话 + 清 store 状态）。
// 默认只清 token 兜底；store 初始化时通过 setLogoutHandler 注入完整实现，避免 http 直接依赖 store 造成循环依赖。
let logoutHandler: () => void = () => {
  Storage.remove('token')
}

export function setLogoutHandler(handler: () => void) {
  logoutHandler = handler
}

// 创建自定义实例
export const http = ofetch.create({
  baseURL: import.meta.env.VITE_API_URL,
  timeout: 10000,

  onRequest({ request, options }) {
    const token = Storage.get('token')
    token && options.headers.set(TOKEN_SUBJECT, TOKEN_PREFIX + token)

    console.log(`request-${request}`, options)

    if (import.meta.env.VITE_IS_ENCRY === '1' && options.extra?.isEncry !== false) {
      options.responseType = 'text'
      const method = (options.method || 'GET').toUpperCase()
      if (method === 'GET' || method === 'HEAD') {
        throw new Error(`${method}不支持的加密`)
      }
      const { payload, key } = CryptoUtils.encryptPayload(JSON.stringify(options.body || ''))
      options.body = payload
      options.extra = { ...options.extra, aesKey: key }
    }
  },

  onResponse({ request, options, response }) {
    let data = response._data

    if (import.meta.env.VITE_IS_ENCRY === '1' && options.extra?.isEncry !== false && options.extra?.aesKey) {
      const plainText = CryptoUtils.decryptAES(String(data || ''), options.extra.aesKey)
      data = plainText ? JSON.parse(plainText) : null
      response._data = data
    }
    console.log(`response-${request}`, response._data)

    const nextToken = response.headers.get(TOKEN_SUBJECT)
    if (nextToken) {
      Storage.set('token', nextToken)
    }

    if (data?.code === 2001 || data?.code === 2002) {
      logoutHandler()
    }
  },

  onResponseError(ctx) {
    const status = ctx.response.status
    const data = ctx.response._data
    throw new Error(`API Error: ${status} - ${data?.msg || data?.message || ''}`)
  }
})
