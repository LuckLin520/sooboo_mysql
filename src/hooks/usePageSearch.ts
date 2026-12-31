import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export interface PageSearchMatch {
  /** 数据行下标（0 基） */
  row: number
  /** 命中的字段名 */
  field: string
}

interface UsePageSearchOptions {
  /** 单元格文本提取。默认 null/undefined -> 'NULL'，其余 String(value) */
  getText?: (value: unknown, field: string) => string
  /** 变化时自动关闭并清空搜索（切换数据源/库/表/分页等） */
  resetKey?: unknown
}

export interface PageSearchState {
  open: boolean
  /** 输入框中的实时文本 */
  query: string
  /** 已提交（Enter 触发）的查询文本 */
  committedQuery: string
  matches: PageSearchMatch[]
  /** 当前高亮结果下标（0 基，无结果为 -1） */
  activeIndex: number
  activeMatch: PageSearchMatch | null
  /** 每次打开/重新聚焦递增，用于让输入框重新获取焦点 */
  focusToken: number
  /** 每次提交查询递增，用于即使结果不变也重新滚动到首个结果 */
  searchToken: number
  openSearch: () => void
  closeSearch: () => void
  setQuery: (value: string) => void
  submit: () => void
  next: () => void
  prev: () => void
}

const defaultGetText = (value: unknown): string => (
  value === null || value === undefined ? 'NULL' : String(value)
)

/** 输入即时搜索的防抖间隔（ms） */
const SEARCH_DEBOUNCE_MS = 200

/**
 * 页内搜索状态：仅对传入的 rows（当前页数据）做大小写不敏感的子串匹配。
 * 高亮/滚动由宿主根据 matches / activeMatch 自行实现。
 */
export function usePageSearch<T>(
  rows: readonly T[],
  fields: readonly string[],
  options: UsePageSearchOptions = {},
): PageSearchState {
  const { getText, resetKey } = options
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [committedQuery, setCommittedQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [focusToken, setFocusToken] = useState(0)
  const [searchToken, setSearchToken] = useState(0)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const queryRef = useRef('')

  const normalizeText = getText ?? defaultGetText

  const matches = useMemo(() => {
    if (!committedQuery) return []
    const needle = committedQuery.toLowerCase()
    const result: PageSearchMatch[] = []
    for (let row = 0; row < rows.length; row++) {
      const record = rows[row] as unknown as Record<string, unknown> | null | undefined
      for (const field of fields) {
        if (normalizeText(record?.[field], field).toLowerCase().includes(needle)) {
          result.push({ row, field })
        }
      }
    }
    return result
  }, [rows, fields, committedQuery, normalizeText])

  const safeIndex = matches.length === 0 ? -1 : Math.min(activeIndex, matches.length - 1)
  const activeMatch = safeIndex >= 0 ? matches[safeIndex] : null

  const openSearch = useCallback(() => {
    setOpen(true)
    setFocusToken((t) => t + 1)
  }, [])

  const cancelPendingSearch = useCallback(() => {
    if (debounceRef.current != null) {
      clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
  }, [])

  const closeSearch = useCallback(() => {
    cancelPendingSearch()
    queryRef.current = ''
    setOpen(false)
    setQuery('')
    setCommittedQuery('')
    setActiveIndex(0)
  }, [cancelPendingSearch])

  /** 输入即时搜索：防抖后提交，避免每敲一个字符都重算 + 滚动 */
  const setQueryText = useCallback((value: string) => {
    setQuery(value)
    queryRef.current = value
    cancelPendingSearch()
    const trimmed = value.trim()
    if (trimmed === '') {
      // 清空立即生效，避免旧高亮残留
      setCommittedQuery('')
      setActiveIndex(0)
      return
    }
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null
      setCommittedQuery(queryRef.current.trim())
      setActiveIndex(0)
      setSearchToken((t) => t + 1)
    }, SEARCH_DEBOUNCE_MS)
  }, [cancelPendingSearch])

  /** Enter 立即搜索（跳过防抖），并回到第一个结果 */
  const submit = useCallback(() => {
    cancelPendingSearch()
    setCommittedQuery(queryRef.current.trim())
    setActiveIndex(0)
    setSearchToken((t) => t + 1)
  }, [cancelPendingSearch])

  // 卸载时清掉未触发的防抖
  useEffect(() => () => cancelPendingSearch(), [cancelPendingSearch])

  const next = useCallback(() => {
    setActiveIndex((i) => {
      if (matches.length === 0) return 0
      return (Math.min(i, matches.length - 1) + 1) % matches.length
    })
  }, [matches.length])

  const prev = useCallback(() => {
    setActiveIndex((i) => {
      if (matches.length === 0) return 0
      return (Math.min(i, matches.length - 1) - 1 + matches.length) % matches.length
    })
  }, [matches.length])

  // 切换数据源/库/表/分页后关闭搜索，避免结果指向旧数据
  useEffect(() => {
    closeSearch()
  }, [resetKey, closeSearch])

  return {
    open,
    query,
    committedQuery,
    matches,
    activeIndex: safeIndex,
    activeMatch,
    focusToken,
    searchToken,
    openSearch,
    closeSearch,
    setQuery: setQueryText,
    submit,
    next,
    prev,
  }
}

export default usePageSearch
