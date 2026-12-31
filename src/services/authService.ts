import { http } from '@/utils/http'
import { Storage } from '@/utils/Storage'
import { AuthSession, AuthUser } from '@/types/auth'
import messageService from './messageService'

// POST /auth/userInfo 返回体
interface UserInfoData {
  id: number
  email: string
  /** Pro 到期时间 */
  proExpireTime?: string | null
  /** 账号创建时间 */
  createTime?: string | null
  /** 服务器当前时间 —— Pro 状态在拉取瞬间用它判定（防改本地时钟绕过过期判定） */
  serverTime?: string | number[] | null
}

/** 本地缓存的用户展示信息（每次拉取成功时更新）—— 断网启动时兜底显示 */
const USER_SNAPSHOT_KEY = 'user_snapshot'

/**
 * 解析后端 LocalDateTime（ISO 字符串或 [y,m,d,...] 数组两种序列化形态），返回毫秒时间戳。
 * 与 proExpireTime 的解析规则一致（无时区信息，按客户端本地时区解读），
 * 两者时区偏差在比较中抵消，判定结果不受客户端时区影响。
 */
function parseLocalDateTime(value?: string | number[] | null): number | null {
  if (Array.isArray(value) && value.length >= 3) {
    const [y, m, d, h = 0, mi = 0, s = 0] = value
    return new Date(y, m - 1, d, h, mi, s).getTime()
  }
  if (typeof value === 'string' && value) {
    const ms = Date.parse(value)
    return Number.isNaN(ms) ? null : ms
  }
  return null
}

class AuthService {
  private session: AuthSession | null = null
  private loaded = false
  private loading: Promise<void> | null = null

  async init(): Promise<void> {
    if (this.loaded) return
    if (this.loading) return this.loading

    this.loading = (async () => {
      try {
        const token = Storage.get('token')
        if (token) {
          const userInfo = await this.fetchUserInfo()
          this.session = this.buildSession(userInfo, token)
        }
      } catch (error) {
        // 两类失败区分处理：
        //  - token 失效（2001/2002）→ http 登出处理器已清 token，保持未登录态
        //  - 断网/接口异常 → 保留 token，用缓存的用户信息构建"获取失败"会话，权益按未开通处理
        console.warn('获取用户信息失败:', error)
        const token = Storage.get('token')
        const cached = token ? Storage.get(USER_SNAPSHOT_KEY) : null
        this.session = token && cached
          ? {
              token,
              loginAt: new Date().toISOString(),
              user: {
                id: '',
                email: cached.email || '',
                createdAt: cached.createdAt || '',
                plan: { tier: 'free', fetchFailed: true },
              },
            }
          : null
      } finally {
        this.loaded = true
        this.loading = null
      }
    })()

    return this.loading
  }

  getSession(): AuthSession | null {
    return this.session
      ? { ...this.session, user: { ...this.session.user, plan: { ...this.session.user.plan } } }
      : null
  }

  getCurrentUser(): AuthUser | null {
    return this.session ? { ...this.session.user, plan: { ...this.session.user.plan } } : null
  }

  async login(email: string, password: string): Promise<AuthSession | null> {
    const res = await http<R>('/sooboo/auth/login', { method: 'POST', body: { email, password } })
    if (!res.success) {
      messageService.error(res.msg || '登录失败')
      return null
    }
    return this.restoreSession()
  }

  async register(email: string, password: string, emailCode: string): Promise<AuthSession | null> {
    const res = await http<R>('/sooboo/auth/regist', { method: 'POST', body: { email, password, emailCode } })
    if (!res.success) {
      messageService.error(res.msg || '注册失败')
      return null
    }
    return this.restoreSession()
  }

  /**
   * 发送邮箱验证码（注册用）。后端 @RequestParam email 走 query 参数。
   * 成功返回 true，失败由 http 全局 / 此处提示。
   */
  async sendCode(email: string): Promise<boolean> {
    const res = await http<R>('/sooboo/auth/sendCode', { method: 'POST', params: { email } })
    if (!res.success) {
      messageService.error(res.msg || '验证码发送失败')
      return false
    }
    messageService.success('验证码已发送，请查收邮箱')
    return true
  }

  /**
   * 重新拉取用户信息并刷新本地会话（用于 popover 中手动刷新）。
   * 未登录时返回 null。拉取失败不清会话：保留旧用户信息并标记 fetchFailed，
   * 权益按未开通处理，popover Pro 状态显示"获取失败"。
   */
  async refresh(): Promise<AuthSession | null> {
    if (!this.session) return null
    const token = Storage.get('token') || this.session.token
    try {
      const userInfo = await this.fetchUserInfo()
      this.session = this.buildSession(userInfo, token)
    } catch (error) {
      console.warn('刷新用户信息失败:', error)
      // token 失效（2001/2002）已被登出处理器清会话 → 直接返回未登录
      if (!this.session) return null
      this.session = {
        ...this.session,
        token,
        user: { ...this.session.user, plan: { ...this.session.user.plan, fetchFailed: true } },
      }
    }
    return this.getSession()
  }

  async logout(): Promise<void> {
    await http<R>('/sooboo/auth/logout', { method: 'POST' })
    this.clearSession()
  }

  /**
   * 仅清本地会话（token + service 缓存），不调 /logout 接口。
   * 用于 token 已失效（401 等）场景：再调 /logout 只会再次失败，无意义。
   */
  clearSession(): void {
    Storage.remove('token')
    this.session = null
    this.loaded = true
    this.loading = null
  }

  /**
   * 本地开通 Pro（后端暂无 plan 概念，仅作演示/体验用）。
   */
  async activateMockPro(): Promise<AuthSession> {
    if (!this.session) {
      throw new Error('请先登录')
    }

    const expiresAt = new Date()
    expiresAt.setFullYear(expiresAt.getFullYear() + 1)
    this.session = {
      ...this.session,
      user: {
        ...this.session.user,
        plan: { tier: 'pro', proExpiresAt: expiresAt.toISOString() },
      },
    }
    return this.getSession() as AuthSession
  }

  /** 登录/注册成功后，拉取用户信息并构建本地会话 */
  private async restoreSession(): Promise<AuthSession> {
    const token = Storage.get('token') || ''
    const userInfo = await this.fetchUserInfo()
    this.session = this.buildSession(userInfo, token)
    return this.getSession() as AuthSession
  }

  private async fetchUserInfo(): Promise<UserInfoData> {
    const res = await http<R<UserInfoData>>('/sooboo/auth/userInfo', { method: 'POST' })
    return res.data
  }

  private buildSession(userInfo: UserInfoData, token: string): AuthSession {
    const user = this.toAuthUser(userInfo)
    // 缓存展示信息，断网启动拉取失败时兜底（见 init 的 catch 分支）
    Storage.set(USER_SNAPSHOT_KEY, { email: user.email, createdAt: user.createdAt })
    return {
      token,
      loginAt: new Date().toISOString(),
      user,
    }
  }

  private toAuthUser(info: UserInfoData): AuthUser {
    const proExpiresAt = info.proExpireTime || undefined
    // Pro 状态只在拉取瞬间用响应内的 serverTime 判定（后端旧版本未返回时退化为本地时间），
    // 之后不再用本地时间重判 —— 拉取失败走 fetchFailed（未开通）逻辑
    const nowMs = parseLocalDateTime(info.serverTime) ?? Date.now()
    const isPro = proExpiresAt ? new Date(proExpiresAt).getTime() >= nowMs : false
    return {
      id: String(info.id),
      email: info.email,
      createdAt: info.createTime || '',
      plan: {
        tier: isPro ? 'pro' : 'free',
        proExpiresAt,
      },
    }
  }
}

export const authService = new AuthService()
export default authService
