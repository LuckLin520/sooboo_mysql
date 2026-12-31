import { defineConfig } from 'vite'
import path from 'node:path'
import react from '@vitejs/plugin-react'
// @ts-ignore
import {viteObfuscateFile} from 'vite-plugin-obfuscator'

const isProd = process.env.NODE_ENV === 'production'

// https://vitejs.dev/config/
// @ts-ignore
export default defineConfig(async() => {
  const tailwindcss = (await import('@tailwindcss/vite')).default;
  return {
    build: {
       rollupOptions: {
        output: {
          entryFileNames: 'assets/[name].js',
          chunkFileNames: 'assets/[name].js',
          assetFileNames: 'assets/[name].[ext]',
        }
      },
      chunkSizeWarningLimit: 500,
      // 启用代码分割
      cssCodeSplit: true,
      // 启用源码映射
      sourcemap: isProd ? false : true,
      // 压缩配置
      minify: 'terser'
    },
    plugins: [
      react(),
      tailwindcss(),
      viteObfuscateFile({
        compact: true, // 压缩代码
        debugProtection: true, // 保留调试保护
        debugProtectionInterval: 1000, // 调试保护间隔
        disableConsoleOutput: true, // 禁用控制台输出
        identifierNamesGenerator: 'mangled', // 标识符名称生成器
        log: false, // 是否显示混淆日志
        renameGlobals: true, // 重命名全局变量
        selfDefending: true, // 自我防御
        simplify: true, // 简化代码
        unicodeEscapeSequence: true, // Unicode转义
        ignoreImports: true, // 忽略导入
      })
    ],
    // Tauri dev 默认端口，固定端口避免 devUrl 与实际端口不一致
    server: {
      port: 5173,
      strictPort: true,
      watch: {
        ignored: ['**/src-tauri/**', '**/backend/**'],
      },
    },
    // Tauri 要求在终端保留日志，不清屏
    clearScreen: false,
    envPrefix: ['VITE_', 'TAURI_ENV_'],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    ssr: {
      // 👇 强制 Vite 将 @tailwindcss/vite 打包进 SSR bundle，
      // 从而以 ESM 方式处理，避免 require() 加载 Pure ESM 包
      noExternal: ['@tailwindcss/vite']
    }
  }
})
