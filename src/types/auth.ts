export type PlanTier = 'free' | 'pro'

export interface UserPlan {
  tier: PlanTier
  proExpiresAt?: string
  /** userinfo 获取失败（断网/接口异常）—— Pro 状态不可信，权益按未开通处理 */
  fetchFailed?: boolean
}

export interface AuthUser {
  id: string
  email: string
  createdAt: string
  plan: UserPlan
}

export interface AuthSession {
  user: AuthUser
  token: string
  loginAt: string
}

export type AuthModalMode = 'login' | 'register'

export type Capability =
  | 'dataTransfer'
  | 'structureSync'
  | 'dataSync'
  | 'cloudConnectionSync'
  | 'cloudSavedQuerySync'

export interface EntitlementResult {
  allowed: boolean
  capability: Capability
  requiredLogin?: boolean
  requiredPlan?: PlanTier
  reason?: 'login_required' | 'upgrade_required' | 'pro_expired'
  title?: string
}
