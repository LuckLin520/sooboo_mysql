/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Pro 支付弹窗价格页地址：dev 为本地 file:// 路径，prod 为官网域名 */
  readonly VITE_PRICE_PAGE_URL: string
}
