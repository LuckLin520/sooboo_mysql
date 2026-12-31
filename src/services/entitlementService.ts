import { AuthUser, Capability, EntitlementResult } from '@/types/auth'

const FEATURE_TITLES: Record<Capability, string> = {
  dataTransfer: '数据传输',
  structureSync: '结构同步',
  dataSync: '数据同步',
  cloudConnectionSync: '数据源连接云同步',
  cloudSavedQuerySync: '已保存查询云同步',
}

class EntitlementService {
  check(capability: Capability, user: AuthUser | null): EntitlementResult {
    const needsLogin = capability === 'cloudConnectionSync' || capability === 'cloudSavedQuerySync'
    const needsPro = capability !== 'cloudConnectionSync'

    if (needsLogin && !user) {
      return {
        allowed: false,
        capability,
        requiredLogin: true,
        reason: 'login_required',
        title: `${FEATURE_TITLES[capability]}需要登录`
      }
    }

    if (needsPro) {
      if (!user) {
        return {
          allowed: false,
          capability,
          requiredLogin: true,
          requiredPlan: 'pro',
          reason: 'login_required',
          title: `${FEATURE_TITLES[capability]}是Pro能力，升级Pro后可享以下全部功能：`,
        }
      }

      // tier 是拉取 userinfo 时用服务器时间判定的结果（已过期 → free）；
      // 获取失败（断网/接口异常）Pro 状态不可信，同样按未开通处理
      if (user.plan.fetchFailed || user.plan.tier !== 'pro') {
        // 有到期记录 = 开通过但已到期 → 弹"续费"文案
        const expired = !user.plan.fetchFailed && !!user.plan.proExpiresAt
        return {
          allowed: false,
          capability,
          requiredPlan: 'pro',
          reason: expired ? 'pro_expired' : 'upgrade_required',
          title: user.plan.fetchFailed
            ? '暂时无法确认 Pro 状态（网络异常），请检查网络后重试'
            : (expired ? 'Pro 已到期' : `${FEATURE_TITLES[capability]}是Pro能力，升级Pro后可享以下全部功能：`),
        }
      }
    }

    return {
      allowed: true,
      capability,
    }
  }
}

export const entitlementService = new EntitlementService()
export default entitlementService
