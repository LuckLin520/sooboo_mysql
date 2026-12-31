import { create } from 'zustand'
import authService from '@/services/authService'
import cloudSyncService, { CloudSyncState } from '@/services/cloudSyncService'
import messageService from '@/services/messageService'
import { setLogoutHandler } from '@/utils/http'
import { syncCloudData } from '@/services/userScope'
import { AuthModalMode, AuthSession, AuthUser, Capability, EntitlementResult } from '@/types/auth'


interface UserStore {
  initialized: boolean
  loading: boolean
  user: AuthUser | null
  session: AuthSession | null
  authModalOpen: boolean
  authModalMode: AuthModalMode
  upgradeModalOpen: boolean
  upgradeReason: EntitlementResult | null
  upgradeContactOnly: boolean
  cloudSyncState: CloudSyncState
  initAuth: () => Promise<void>
  openLogin: () => void
  openRegister: () => void
  closeAuthModal: () => void
  openUpgradeModal: (reason: EntitlementResult) => void
  openUpgradeContact: () => void
  closeUpgradeModal: () => void
  login: (email: string, password: string) => Promise<boolean>
  register: (email: string, password: string, emailCode: string) => Promise<boolean>
  logout: () => Promise<void>
  activateMockPro: () => Promise<void>
  refreshUserInfo: () => Promise<void>
  setCloudSyncState: (state: CloudSyncState) => void
  isLoggedIn: () => boolean
  isPro: () => boolean
}

const isProUser = (user: AuthUser | null) => {
  // 获取失败（断网/接口异常）Pro 状态不可信，按未开通处理；
  // tier 是拉取 userinfo 时用服务器时间判定的结果，本地不再重判
  if (!user || user.plan.fetchFailed || user.plan.tier !== 'pro') return false
  return true
}

const useUserStore = create<UserStore>((set, get) => ({
  initialized: false,
  loading: false,
  user: null,
  session: null,
  authModalOpen: false,
  authModalMode: 'login',
  upgradeModalOpen: false,
  upgradeReason: null,
  upgradeContactOnly: false,
  cloudSyncState: cloudSyncService.getState(),

  initAuth: async () => {
    set({ loading: true })
    try {
      await authService.init()
      const session = authService.getSession()
      set({
        session,
        user: session?.user || null,
        initialized: true,
        cloudSyncState: cloudSyncService.getState(),
      })
    } catch (error) {
      console.error('初始化登录状态失败:', error)
      set({ session: null, user: null, initialized: true })
    } finally {
      set({ loading: false })
    }
  },

  openLogin: () => set({ authModalOpen: true, authModalMode: 'login' }),
  openRegister: () => set({ authModalOpen: true, authModalMode: 'register' }),
  closeAuthModal: () => set({ authModalOpen: false }),
  openUpgradeModal: (reason) => set({ upgradeModalOpen: true, upgradeReason: reason, upgradeContactOnly: false }),
  openUpgradeContact: () => set({ upgradeModalOpen: true, upgradeContactOnly: true }),
  closeUpgradeModal: () => set({ upgradeModalOpen: false, upgradeReason: null, upgradeContactOnly: false }),

  login: async (email, password) => {
    set({ loading: true })
    try {
      const session = await authService.login(email, password)
      if (!session) return false
      set({ session, user: session.user, authModalOpen: false })
      // 本地整机共享无需重载；拉取云端数据（失败不阻塞登录，提示后可稍后手动刷新恢复）
      try {
        await syncCloudData(session.user.email)
        messageService.success('登录成功')
      } catch (error) {
        console.error('登录后云端同步失败:', error)
        messageService.warning('登录成功，但云端数据同步失败，请检查网络后重试')
      }
      return true
    } finally {
      set({ loading: false })
    }
  },

  register: async (email, password, emailCode) => {
    set({ loading: true })
    try {
      const session = await authService.register(email, password, emailCode)
      if (!session) return false
      set({ session, user: session.user, authModalOpen: false })
      // 新注册即登录，拉取云端数据（失败不阻塞注册流程）
      try {
        await syncCloudData(session.user.email)
        messageService.success('注册成功')
      } catch (error) {
        console.error('注册后云端同步失败:', error)
        messageService.warning('注册成功，但云端数据同步失败，请检查网络后重试')
      }
      return true
    } finally {
      set({ loading: false })
    }
  },

  logout: async () => {
    await authService.logout()
    set({ session: null, user: null })
    // 显式登出：清空云端内存缓存（云端数据仍保留在后端）
    await syncCloudData(null)
  },

  activateMockPro: async () => {
    const session = await authService.activateMockPro()
    set({ session, user: session.user, upgradeModalOpen: false, upgradeReason: null })
    messageService.success('已开通 Pro，有效期 1 年')
  },

  refreshUserInfo: async () => {
    try {
      const session = await authService.refresh()
      if (session) {
        set({ session, user: session.user })
      }
    } catch {
      // 接口错误由 http 全局提示
    }
  },

  setCloudSyncState: (state) => set({ cloudSyncState: state }),
  isLoggedIn: () => !!get().user,
  isPro: () => isProUser(get().user),
}))

export const getCapabilityLabel = (capability?: Capability) => {
  switch (capability) {
    case 'dataTransfer': return '数据传输'
    case 'structureSync': return '结构同步'
    case 'dataSync': return '数据同步'
    case 'cloudConnectionSync': return '数据源连接云同步'
    case 'cloudSavedQuerySync': return '已保存查询云同步'
    default: return 'Pro 能力'
  }
}

// 注册 http 拦截器的登出回调：token 失效（code 2001/2002）时做完整登出 ——
// 清 service 本地会话 + 清 store 状态，避免两层会话残留。
// 不直接在 http.ts 调 store 是为避免 store→authService→http→store 循环依赖。
setLogoutHandler(() => {
  authService.clearSession()
  useUserStore.setState({ session: null, user: null })
})

export default useUserStore
