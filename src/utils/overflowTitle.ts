import type { MouseEvent } from 'react'

/**
 * mouseenter 处理器：当前元素文本被省略号截断（scrollWidth > clientWidth）时挂原生 title 显示全文，
 * 未截断则移除。只改 DOM 不 setState —— 用于虚拟表格单元格，悬浮不应触发重渲染。
 */
export const showOverflowTitle = (e: MouseEvent<HTMLElement>) => {
  const el = e.currentTarget
  if (el.scrollWidth > el.clientWidth) {
    el.title = el.textContent ?? ''
  } else {
    el.removeAttribute('title')
  }
}
