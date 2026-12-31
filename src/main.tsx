import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { installIpcBridge } from './platform/ipcBridge'
import { installDevToolsShortcut } from './platform/devtoolsShortcut'
import { disableNativeContextMenuInProduction } from './platform/nativeMenu'
import { initConnectionStatusListeners } from './store/common'
// antd DatePicker/TimePicker 面板中的月份名/星期名读取的是 dayjs locale（默认 en），
// ConfigProvider 的 zhCN 只管 antd 自身文案，这里必须单独设置 dayjs 中文
import 'dayjs/locale/zh-cn'
import dayjs from 'dayjs'

dayjs.locale('zh-cn')

// 必须在 App 渲染前注入：service 层在初始化阶段就会调用 ipcRenderer
installIpcBridge()
installDevToolsShortcut()
// 连接状态监听依赖上面的桥，不能放在 store/common 的模块顶层（那里早于此处求值）
initConnectionStatusListeners()
// 打包环境屏蔽 WebView2 原生右键菜单（业务自己的右键菜单不受影响）
disableNativeContextMenuInProduction()

ReactDOM.createRoot(document.getElementById('root')!).render(
  // <React.StrictMode>
  //   <App />
  // </React.StrictMode>
  <App />
)
