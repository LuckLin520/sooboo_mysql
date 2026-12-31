import React, { useEffect, useRef } from 'react'
import { Button, Input, Tooltip } from 'antd'
import type { InputRef } from 'antd'
import { CloseOutlined, DownOutlined, UpOutlined } from '@ant-design/icons'
import type { PageSearchState } from '@/hooks/usePageSearch'

/** 自定义放大镜：镜圈比 antd SearchOutlined 更大，视觉上更醒目 */
const SearchIcon: React.FC<{ style?: React.CSSProperties }> = ({ style }) => (
  <svg
    viewBox="0 0 24 24"
    width="1em"
    height="1em"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    aria-hidden="true"
    style={{ display: 'inline-block', verticalAlign: '-0.125em', ...style }}
  >
    <circle cx="10.5" cy="10.5" r="7.5" />
    <line x1="16" y1="16" x2="21" y2="21" />
  </svg>
)

export interface PageSearchControlProps {
  search: PageSearchState
  placeholder?: string
  inputWidth?: number
}

const preventBlur = (e: React.MouseEvent) => e.preventDefault()

/**
 * 搜索入口 + 搜索框。关闭态只显示一个搜索 icon；打开后显示输入框、
 * 匹配计数、上/下一个结果与关闭按钮。Enter 提交查询，Esc 关闭。
 */
export const PageSearchControl: React.FC<PageSearchControlProps> = ({
  search,
  placeholder = '搜索当前页',
  inputWidth = 150,
}) => {
  const inputRef = useRef<InputRef>(null)

  useEffect(() => {
    if (!search.open) return
    const raf = requestAnimationFrame(() => {
      const instance = inputRef.current
      const input = instance?.input as HTMLInputElement | undefined
      if (input) {
        input.focus()
        input.select()
      } else {
        instance?.focus?.()
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [search.open, search.focusToken])

  if (!search.open) {
    return (
      <Tooltip title="搜索 (Ctrl+F)">
        <Button type="text" icon={<SearchIcon />} onClick={search.openSearch} />
      </Tooltip>
    )
  }

  const total = search.matches.length
  return (
    <div
      style={{ display: 'flex', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          search.closeSearch()
        }
      }}
    >
      <Input
        ref={inputRef}
        size="small"
        style={{ width: inputWidth }}
        placeholder={placeholder}
        prefix={<SearchIcon style={{ color: '#999' }} />}
        value={search.query}
        onChange={(e) => search.setQuery(e.target.value)}
        onPressEnter={search.submit}
        onKeyDown={(e) => {
          // 输入法组词中的方向键用于选词，不拦截
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            search.closeSearch()
          } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && search.matches.length > 0) {
            // 搜索框聚焦且有结果时，上下键切换结果（与点击上下按钮同效）
            e.preventDefault()
            if (e.key === 'ArrowUp') search.prev()
            else search.next()
          }
        }}
      />
      {search.committedQuery !== '' && (
        <span style={{
          fontSize: 12,
          color: total > 0 ? '#666' : '#ff4d4f',
          minWidth: 32,
          textAlign: 'center',
        }}>
          {total > 0 ? `${search.activeIndex + 1}/${total}` : '0/0'}
        </span>
      )}
      <Tooltip title="上一个结果">
        <Button
          type="text"
          size="small"
          icon={<UpOutlined />}
          disabled={total === 0}
          onMouseDown={preventBlur}
          onClick={search.prev}
        />
      </Tooltip>
      <Tooltip title="下一个结果">
        <Button
          type="text"
          size="small"
          icon={<DownOutlined />}
          disabled={total === 0}
          onMouseDown={preventBlur}
          onClick={search.next}
        />
      </Tooltip>
      <Tooltip title="关闭搜索 (Esc)">
        <Button
          type="text"
          size="small"
          icon={<CloseOutlined />}
          onMouseDown={preventBlur}
          onClick={search.closeSearch}
        />
      </Tooltip>
    </div>
  )
}

export default PageSearchControl
