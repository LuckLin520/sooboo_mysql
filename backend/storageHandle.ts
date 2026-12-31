import { ipcMain } from './ipcCompat'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

// 本地数据整机共享：所有用户共用 ~/.sooboo/data/ 平铺目录（云端才按账号隔离）
const DATA_DIR = path.join(os.homedir(), '.sooboo', 'data')

// 确保数据目录存在
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
}

/**
 * 一次性迁移：把之前“按用户隔离”版本产生的 guest/ 及各用户子目录下的 .json
 * 迁回平铺根目录（仅当根目录无同名文件时），迁完删空目录。幂等，已迁完即 no-op。
 */
;(() => {
  let entries: string[] = []
  try { entries = fs.readdirSync(DATA_DIR) } catch { return }
  for (const name of entries) {
    const full = path.join(DATA_DIR, name)
    let stat
    try { stat = fs.statSync(full) } catch { continue }
    if (!stat.isDirectory()) continue
    let subEntries: string[] = []
    try { subEntries = fs.readdirSync(full) } catch { continue }
    for (const fname of subEntries) {
      if (!fname.endsWith('.json')) continue
      const src = path.join(full, fname)
      const dst = path.join(DATA_DIR, fname)
      if (!fs.existsSync(dst)) {
        fs.renameSync(src, dst)
      }
    }
    // 子目录空了就删（含非 json 残留则保留）
    try {
      if (fs.readdirSync(full).length === 0) fs.rmdirSync(full)
    } catch {
      // ignore
    }
  }
})()

const getFilePath = (key: string) => path.join(DATA_DIR, `${key}.json`)

export const registerStorageIpcHandlers = () => {
  ipcMain.handle('storage:get', async (_, key: string) => {
    try {
      const filePath = getFilePath(key)
      if (!fs.existsSync(filePath)) return null
      const content = fs.readFileSync(filePath, 'utf-8')
      return JSON.parse(content)
    } catch {
      return null
    }
  })

  ipcMain.handle('storage:set', async (_, key: string, value: any) => {
    const filePath = getFilePath(key)
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf-8')
  })

  ipcMain.handle('storage:remove', async (_, key: string) => {
    const filePath = getFilePath(key)
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath)
    }
  })
}
