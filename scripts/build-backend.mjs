/**
 * 把 backend/ 打成一个 CJS 单文件，交给 Node 侧车运行。
 * - dev:   node backend/dist/backend.cjs
 * - prod:  由 Tauri 内置的 node 侧车执行同一产物
 *
 * 用法：node scripts/build-backend.mjs [--watch]
 */
import { build, context } from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const watch = process.argv.includes('--watch')

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: [path.join(root, 'backend/index.ts')],
  outfile: path.join(root, 'backend/dist/backend.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  sourcemap: process.env.NODE_ENV === 'production' ? false : 'inline',
  // 后端里仍在用 @/types/db 等前端类型路径
  alias: {
    '@': path.join(root, 'src'),
  },
  logLevel: 'info',
  // ExcelJS/mysql2 均为纯 JS，全部打入单文件；Node 内置模块由 platform:node 自动外置
  external: [],
}

// 侧车 loader（打包时由 Node 运行时执行，负责加载 .jsc 字节码）
/** @type {import('esbuild').BuildOptions} */
const loaderOptions = {
  entryPoints: [path.join(root, 'backend/sidecar-loader.cjs')],
  outfile: path.join(root, 'backend/dist/loader.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  logLevel: 'info',
  // bytenode 内部有 Electron 分支，打包时无此依赖；运行时不会走到该分支
  external: ['electron'],
}

if (watch) {
  const ctx = await context(options)
  await ctx.watch()
  console.log('[build-backend] watching...')
} else {
  await build(options)
  await build(loaderOptions)
  console.log('[build-backend] done -> backend/dist/{backend.cjs,loader.cjs}')
}