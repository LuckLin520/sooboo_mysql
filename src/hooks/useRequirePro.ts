import { useCallback } from 'react'
import entitlementService from '@/services/entitlementService'
import useUserStore from '@/store/user'
import { Capability } from '@/types/auth'

const useRequirePro = () => {
  const user = useUserStore(state => state.user)
  const openLogin = useUserStore(state => state.openLogin)
  const openUpgradeModal = useUserStore(state => state.openUpgradeModal)

  const requirePro = useCallback((capability: Capability, onAllowed: () => void) => {
    const result = entitlementService.check(capability, user)
    if (result.allowed) {
      onAllowed()
      return true
    }

    if (result.requiredLogin && capability === 'cloudConnectionSync') {
      openLogin()
    } else {
      openUpgradeModal(result)
    }
    return false
  }, [openLogin, openUpgradeModal, user])

  const requireLogin = useCallback((capability: Capability, onAllowed: () => void) => {
    const result = entitlementService.check(capability, user)
    if (result.allowed) {
      onAllowed()
      return true
    }

    if (result.requiredLogin) {
      openLogin()
    } else {
      openUpgradeModal(result)
    }
    return false
  }, [openLogin, openUpgradeModal, user])

  return { requireLogin, requirePro }
}

export default useRequirePro
