import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { Menu, MenuProps } from 'antd'
import { TabItem } from '@/store/common'
import modalService from '@/services/ModalService'

/** 从可能为 string / ReactElement 的 label 中提取纯文本 */
const getPlainText = (label: React.ReactNode): string => {
  if (typeof label === 'string') return label
  if (typeof label === 'number') return String(label)
  if (Array.isArray(label)) return label.map(getPlainText).join('')
  if (React.isValidElement(label)) {
    const props = label.props as any
    if (props?.children) {
      return Array.isArray(props.children)
        ? props.children.map(getPlainText).join('')
        : getPlainText(props.children)
    }
  }
  return ''
}

interface UseTabContextMenuProps {
  tabs: TabItem[]
  activeTab: string
  setTabs: (tabs: TabItem[] | ((prevTabs: TabItem[]) => TabItem[])) => void
  setActiveTab: (activeTab: string) => void
}

interface UseTabContextMenuReturn {
  menuVisible: boolean
  menuPosition: { x: number; y: number }
  handleContextMenu: (e: React.MouseEvent, tabKey: string) => void
  handleCloseMenu: () => void
  ContextMenu: React.FC
}

type MenuItem = NonNullable<MenuProps['items']>[number]

const ContextMenuOverlay: React.FC<{
  visible: boolean
  position: { x: number; y: number }
  items: MenuItem[]
  onClose: () => void
}> = ({ visible, position, items, onClose }) => {
  useEffect(() => {
    if (!visible) return
    const handleClick = () => onClose()
    document.addEventListener('click', handleClick)
    return () => document.removeEventListener('click', handleClick)
  }, [visible, onClose])

  if (!visible) return null

  return (
    <div
      style={{
        position: 'fixed',
        left: position.x,
        top: position.y,
        zIndex: 9999,
        backgroundColor: '#fff',
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <Menu mode="vertical" items={items} />
    </div>
  )
}

const useTabContextMenu = ({
  tabs,
  activeTab,
  setTabs,
  setActiveTab,
}: UseTabContextMenuProps): UseTabContextMenuReturn => {
  const [menuVisible, setMenuVisible] = useState(false)
  const [menuPosition, setMenuPosition] = useState({ x: 0, y: 0 })
  const [currentTabKey, setCurrentTabKey] = useState<string>('')

  const handleContextMenu = useCallback((e: React.MouseEvent, tabKey: string) => {
    e.preventDefault()
    e.stopPropagation()
    setCurrentTabKey(tabKey)
    setMenuPosition({ x: e.clientX, y: e.clientY })
    setMenuVisible(true)
  }, [])

  const handleCloseMenu = useCallback(() => {
    setMenuVisible(false)
    setCurrentTabKey('')
  }, [])

  /**
   * 批量关闭 tab 的通用逻辑：
   * 1. 检查待关闭 tab 中有无 isModified
   * 2. 有则弹确认框，列出不保存的 tab 名
   * 3. 确认后执行真正的关闭
   */
  const closeTabsWithConfirm = useCallback((tabKeysToClose: string[]) => {
    if (tabKeysToClose.length === 0) return

    const modifiedTabs = tabs.filter(
      (tab) => tabKeysToClose.includes(tab.key) && tab.isModified,
    )

    const doClose = () => {
      setTabs((prevTabs) => {
        const closeSet = new Set(tabKeysToClose)
        const newTabs = prevTabs.filter((tab) => !closeSet.has(tab.key))
        if (!newTabs.some((tab) => tab.key === activeTab)) {
          setActiveTab(newTabs.length > 0 ? newTabs[newTabs.length - 1].key : '')
        }
        return newTabs
      })
    }

    if (modifiedTabs.length === 0) {
      doClose()
    } else {
      const names = modifiedTabs.map((t) => getPlainText(t.label)).filter(Boolean).join('、')
      modalService.confirm({
        title: '确认关闭',
        content: `以下标签页有未保存的修改：${names}。关闭后将丢失修改，是否继续？`,
        okText: '关闭',
        cancelText: '取消',
        okType: 'danger',
        onOk: doClose,
      })
    }
  }, [tabs, activeTab, setTabs, setActiveTab])

  const handleCloseLeft = useCallback(() => {
    const currentIndex = tabs.findIndex((tab) => tab.key === currentTabKey)
    if (currentIndex === -1) { handleCloseMenu(); return }

    const keysToClose = tabs
      .filter((tab, index) => index < currentIndex && tab.closable)
      .map((tab) => tab.key)

    closeTabsWithConfirm(keysToClose)
    handleCloseMenu()
  }, [tabs, currentTabKey, closeTabsWithConfirm, handleCloseMenu])

  const handleCloseRight = useCallback(() => {
    const currentIndex = tabs.findIndex((tab) => tab.key === currentTabKey)
    if (currentIndex === -1) { handleCloseMenu(); return }

    const keysToClose = tabs
      .filter((tab, index) => index > currentIndex && tab.closable)
      .map((tab) => tab.key)

    closeTabsWithConfirm(keysToClose)
    handleCloseMenu()
  }, [tabs, currentTabKey, closeTabsWithConfirm, handleCloseMenu])

  const handleCloseOthers = useCallback(() => {
    const keysToClose = tabs
      .filter((tab) => tab.key !== currentTabKey && tab.closable)
      .map((tab) => tab.key)

    closeTabsWithConfirm(keysToClose)
    handleCloseMenu()
  }, [tabs, currentTabKey, closeTabsWithConfirm, handleCloseMenu])

  const handleCloseAll = useCallback(() => {
    const keysToClose = tabs
      .filter((tab) => tab.closable)
      .map((tab) => tab.key)

    closeTabsWithConfirm(keysToClose)
    handleCloseMenu()
  }, [tabs, closeTabsWithConfirm, handleCloseMenu])

  const currentIndex = tabs.findIndex((t) => t.key === currentTabKey)
  const currentTab = currentIndex >= 0 ? tabs[currentIndex] : undefined
  const hasLeftTabs = currentIndex > 0 && tabs.some((tab, index) => index < currentIndex && tab.closable)
  const hasRightTabs = currentIndex >= 0 && currentIndex < tabs.length - 1 && tabs.some((tab, index) => index > currentIndex && tab.closable)
  const hasOtherTabs = tabs.some((tab) => tab.key !== currentTabKey && tab.closable)
  const hasClosableTabs = tabs.some((tab) => tab.closable)

  const menuItems = useMemo((): MenuItem[] => [
    {
      key: 'closeLeft',
      label: '关闭左侧',
      onClick: handleCloseLeft,
      disabled: !currentTab?.closable || !hasLeftTabs,
    },
    {
      key: 'closeRight',
      label: '关闭右侧',
      onClick: handleCloseRight,
      disabled: !hasRightTabs,
    },
    {
      key: 'closeOthers',
      label: '关闭其他',
      onClick: handleCloseOthers,
      disabled: !hasOtherTabs,
    },
    {
      key: 'closeAll',
      label: '全部关闭',
      onClick: handleCloseAll,
      disabled: !hasClosableTabs,
    },
  ], [handleCloseLeft, handleCloseRight, handleCloseOthers, handleCloseAll, currentTab?.closable, hasLeftTabs, hasRightTabs, hasOtherTabs, hasClosableTabs])

  const ContextMenu: React.FC = useCallback(() => (
    <ContextMenuOverlay
      visible={menuVisible}
      position={menuPosition}
      items={menuItems}
      onClose={handleCloseMenu}
    />
  ), [menuVisible, menuPosition, menuItems, handleCloseMenu])

  return {
    menuVisible,
    menuPosition,
    handleContextMenu,
    handleCloseMenu,
    ContextMenu,
  }
}

export default useTabContextMenu
