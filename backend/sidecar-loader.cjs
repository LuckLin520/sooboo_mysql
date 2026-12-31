/**
 * 侧车启动引导（打包专用）：
 * 内置 Node 可执行文件以自身为名运行，参数为 <loader> <bytecode.jsc>。
 * bytenode 读取 V8 字节码并执行，源码不落地。
 */
const path = require('node:path')
// 加载 bytenode 后，Node 的 .jsc 扩展名处理器才可用
require('bytenode')

const bytecodePath = process.argv[2]
if (!bytecodePath) {
  console.error('[sidecar] 缺少字节码路径')
  process.exit(1)
}

// 必须走 require：compileAsModule 的字节码需要 CommonJS 模块包装
require(path.resolve(bytecodePath))