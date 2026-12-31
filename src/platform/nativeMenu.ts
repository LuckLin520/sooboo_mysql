/**
 * 打包环境屏蔽 WebView2 原生的右键菜单。
 *
 * Rust 侧已在 release 下把 `AreDefaultContextMenusEnabled` 置为 false（Windows），
 * 这里再拦一层，原因：
 *  - 覆盖非 Windows 打包（macOS/Linux 的 webview 右键菜单行为不同）；
 *  - Rust 侧设置失败时仍有兜底，避免「检查」「重新加载」等原生项泄漏出去。
 *
 * 只阻止浏览器默认行为，不影响业务自己的右键菜单：树菜单、Tab 菜单、表格单元格
 * 菜单等都是 antd Dropdown / React onContextMenu 驱动的，事件照常冒泡到 React，
 * 菜单正常弹出。
 */
export function disableNativeContextMenuInProduction() {
  if (!import.meta.env.PROD) return
  document.addEventListener('contextmenu', (event) => {
    event.preventDefault()
  })
}