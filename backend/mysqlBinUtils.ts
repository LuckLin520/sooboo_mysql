import { spawn, execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { Transform } from 'node:stream'
import { DbSslConfig } from '@/types/db'
import dayjs from 'dayjs'

/**
 * 内置 mysql 客户端目录由宿主（Rust）通过环境变量注入：
 *  - 开发：项目根目录/resources/mysql-bin
 *  - 打包：资源目录/mysql-bin
 * 找不到内置目录时返回空串，继续走 PATH / 平台常见路径。
 */
function getBundledBinDir(): string {
  const fromEnv = process.env.SOOBOO_MYSQL_BIN_DIR
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv
  const fallback = path.join(process.cwd(), 'resources', 'mysql-bin')
  return fs.existsSync(fallback) ? fallback : ''
}

export function getBundledBin(name: string): string {
  const ext = process.platform === 'win32' ? '.exe' : ''
  const binName = `${name}${ext}`
  const binDir = getBundledBinDir()
  if (!binDir) return ''
  const binPath = path.join(binDir, binName)
  return fs.existsSync(binPath) ? binPath : ''
}

export function formatTime() {
  // return new Date().toLocaleTimeString('zh-CN', { hour12: false })
  return dayjs().format('YYYY-MM-DD HH:mm:ss')
}

export interface LogEntry {
  time: string
  level: 'info' | 'success' | 'error'
  message: string
}

/**
 * 把 DbSslConfig 转换为 mysqldump / mysql CLI 的 --ssl-* 参数数组。
 * - 未启用 SSL → 返回 [],调用方原样展开拼接即可
 * - 校验服务器证书 → --ssl-mode=VERIFY_CA(需要 CA 证书),否则 --ssl-mode=REQUIRED(仅加密)
 * - 三个证书路径任一为空都允许,空字符串视为未配置
 */
export function buildSslArgs(ssl?: DbSslConfig): string[] {
  if (!ssl?.enabled) return []
  const args: string[] = [`--ssl-mode=${ssl.verifyServerCert ? 'VERIFY_CA' : 'REQUIRED'}`]
  if (ssl.ca) args.push(`--ssl-ca=${ssl.ca}`)
  if (ssl.cert) args.push(`--ssl-cert=${ssl.cert}`)
  if (ssl.key) args.push(`--ssl-key=${ssl.key}`)
  return args
}

export function findMysqldump(): string | null {
  const bundled = getBundledBin('mysqldump')
  if (bundled) return bundled

  try {
    const cmd = process.platform === 'win32' ? 'where mysqldump' : 'which mysqldump'
    const result = execSync(cmd, { encoding: 'utf-8', timeout: 5000 }).trim()
    if (result) {
      const lines = result.split(/\r?\n/).filter(l => l.trim())
      if (lines.length > 0) return lines[0].trim()
    }
  } catch {}

  const fallbacks = getPlatformBinFallbacks('mysqldump')
  for (const p of fallbacks) {
    if (fs.existsSync(p)) return p
  }

  return null
}

/**
 * 返回各平台下 mysqldump / mysql 客户端的常见安装路径,
 * 供 PATH 查找失败时兜底使用。
 */
function getPlatformBinFallbacks(name: 'mysqldump' | 'mysql'): string[] {
  const result: string[] = []

  if (process.platform === 'win32') {
    const binName = `${name}.exe`
    const mysqlDir = 'C:\\Program Files\\MySQL'
    if (fs.existsSync(mysqlDir)) {
      try {
        for (const entry of fs.readdirSync(mysqlDir)) {
          result.push(path.join(mysqlDir, entry, 'bin', binName))
        }
      } catch {}
    }
    result.push(
      `C:\\xampp\\mysql\\bin\\${binName}`,
      `C:\\wamp64\\bin\\mysql\\${binName}`,
    )
    return result
  }

  if (process.platform === 'darwin') {
    // Apple Silicon Homebrew、Intel Homebrew、官方 .pkg、MacPorts、MAMP
    result.push(
      `/opt/homebrew/bin/${name}`,
      `/opt/homebrew/opt/mysql-client/bin/${name}`,
      `/usr/local/bin/${name}`,
      `/usr/local/mysql/bin/${name}`,
      `/opt/local/bin/${name}`,
      `/Applications/MAMP/Library/bin/${name}`,
    )
    // MAMP 在新版里把 mysql 客户端按版本分目录,顺手扫一下
    const mampVer = '/Applications/MAMP/Library/bin'
    if (fs.existsSync(mampVer)) {
      try {
        for (const entry of fs.readdirSync(mampVer)) {
          if (entry.startsWith('mysql')) {
            result.push(path.join(mampVer, entry, 'bin', name))
          }
        }
      } catch {}
    }
    return result
  }

  // linux / 其他类 Unix
  result.push(
    `/usr/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/opt/mysql/bin/${name}`,
  )
  return result
}

export function findMysqlClient(): string | null {
  const bundled = getBundledBin('mysql')
  if (bundled) return bundled

  const mysqldump = findMysqldump()
  if (mysqldump) {
    const dir = path.dirname(mysqldump)
    const ext = process.platform === 'win32' ? '.exe' : ''
    const clientPath = path.join(dir, `mysql${ext}`)
    if (fs.existsSync(clientPath)) return clientPath
  }
  try {
    const cmd = process.platform === 'win32' ? 'where mysql' : 'which mysql'
    const result = execSync(cmd, { encoding: 'utf-8', timeout: 5000 }).trim()
    if (result) {
      const lines = result.split(/\r?\n/).filter(l => l.trim())
      if (lines.length > 0) return lines[0].trim()
    }
  } catch {}

  const fallbacks = getPlatformBinFallbacks('mysql')
  for (const p of fallbacks) {
    if (fs.existsSync(p)) return p
  }
  return null
}

/**
 * 当 findMysqldump / findMysqlClient 返回 null 时,生成一段平台相关的友好提示,
 * 直接抛给前端显示。重点:macOS 用户大概率没装 mysql-client,给出 brew 命令。
 *
 * @param name 缺哪个二进制(mysqldump 或 mysql),用于错误文案
 */
export function getMissingBinMessage(name: 'mysqldump' | 'mysql'): string {
  if (process.platform === 'darwin') {
    return [
      `未找到 ${name} 客户端。`,
      '',
      'macOS 版本不内置 MySQL 命令行工具,请在终端执行以下任一命令安装:',
      '',
      '  brew install mysql-client      # 仅安装客户端(推荐,体积小)',
      '  brew install mysql             # 安装完整 MySQL',
      '',
      '安装后若仍提示找不到,可能需要把 brew 路径加入 PATH:',
      '  echo \'export PATH="/opt/homebrew/opt/mysql-client/bin:$PATH"\' >> ~/.zshrc',
      '',
      '安装完成后重启本应用即可。',
    ].join('\n')
  }

  if (process.platform === 'linux') {
    return [
      `未找到 ${name} 客户端。`,
      '',
      'Linux 版本不内置 MySQL 命令行工具,请根据发行版安装:',
      '',
      '  Debian/Ubuntu:  sudo apt install mysql-client',
      '  RHEL/CentOS:    sudo yum install mysql',
      '  Arch:           sudo pacman -S mysql-clients',
      '',
      '安装完成后重启本应用即可。',
    ].join('\n')
  }

  // Windows:走到这一步说明内置的 resources/mysql-bin/ 被破坏了
  return `未找到 ${name},请重新安装本应用以恢复内置 MySQL 客户端,或将系统 MySQL 安装目录加入 PATH。`
}

export function runMysqldump(
  mysqldumpPath: string,
  args: string[],
  password: string,
  outputPath: string,
  onProcess?: (proc: ReturnType<typeof spawn>) => void
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const proc = spawn(mysqldumpPath, args, {
      env: { ...process.env, MYSQL_PWD: password }
    })
    onProcess?.(proc)
    const outputStream = fs.createWriteStream(outputPath)
    let stderr = ''

    proc.stdout.pipe(outputStream)
    proc.stderr.on('data', (data: Buffer) => { stderr += data.toString() })

    proc.on('close', (code) => {
      outputStream.end()
      resolve({ code: code ?? 1, stderr })
    })

    proc.on('error', (err) => {
      outputStream.end()
      resolve({ code: 1, stderr: err.message })
    })
  })
}

export class DatabaseReplaceTransform extends Transform {
  private targetDb: string
  private leftover: string = ''

  constructor(targetDb: string) {
    super()
    this.targetDb = targetDb
  }

  _transform(chunk: Buffer, _encoding: string, callback: Function) {
    const data = this.leftover + chunk.toString()
    const lines = data.split('\n')
    this.leftover = lines.pop() || ''

    for (const line of lines) {
      const modified = this.processLine(line)
      if (modified !== null) {
        this.push(modified + '\n')
      }
    }
    callback()
  }

  _flush(callback: Function) {
    if (this.leftover) {
      const modified = this.processLine(this.leftover)
      if (modified !== null) {
        this.push(modified)
      }
    }
    callback()
  }

  private processLine(line: string): string | null {
    if (/^\s*CREATE\s+DATABASE\s+/i.test(line)) {
      return line.replace(/`[^`]+`/, `\`${this.targetDb}\``)
    }
    if (/^\s*USE\s+/i.test(line)) {
      return `USE \`${this.targetDb}\`;`
    }
    return line
  }
}

export function runMysqlClient(
  mysqlPath: string,
  args: string[],
  password: string,
  inputPath: string,
  targetDb?: string
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const proc = spawn(mysqlPath, args, {
      env: { ...process.env, MYSQL_PWD: password }
    })
    let stderr = ''

    const inputStream = fs.createReadStream(inputPath)

    if (targetDb) {
      const transform = new DatabaseReplaceTransform(targetDb)
      inputStream.pipe(transform).pipe(proc.stdin)
    } else {
      inputStream.pipe(proc.stdin)
    }

    proc.stdin?.on('error', () => {})
    inputStream.on('error', (err) => {
      stderr += `读取文件失败: ${err.message}`
      try { proc.kill() } catch {}
    })

    proc.stderr.on('data', (data: Buffer) => { stderr += data.toString() })

    proc.on('close', (code) => {
      resolve({ code: code ?? 1, stderr })
    })

    proc.on('error', (err) => {
      resolve({ code: 1, stderr: err.message })
    })
  })
}

export async function createDatabaseIfNeeded(
  mysqlPath: string,
  host: string,
  port: number,
  user: string,
  password: string,
  dbName: string,
  sendLog: (entry: LogEntry) => void,
  ssl?: DbSslConfig
): Promise<boolean> {
  return new Promise((resolve) => {
    const args = [
      '-h', host,
      '-P', String(port),
      '-u', user,
      ...buildSslArgs(ssl),
      '-e', `CREATE DATABASE IF NOT EXISTS \`${dbName}\``,
    ]
    const proc = spawn(mysqlPath, args, {
      env: { ...process.env, MYSQL_PWD: password }
    })
    let stderr = ''
    proc.stderr.on('data', (data: Buffer) => { stderr += data.toString() })
    proc.on('close', (code) => {
      if (code === 0) {
        sendLog({ time: formatTime(), level: 'info', message: `确保数据库 \`${dbName}\` 存在` })
        resolve(true)
      } else {
        sendLog({ time: formatTime(), level: 'error', message: `创建数据库 \`${dbName}\` 失败: ${stderr.trim()}` })
        resolve(false)
      }
    })
    proc.on('error', (err) => {
      sendLog({ time: formatTime(), level: 'error', message: `创建数据库 \`${dbName}\` 异常: ${err.message}` })
      resolve(false)
    })
  })
}

export async function queryViews(
  host: string,
  port: number,
  user: string,
  password: string,
  dbName: string,
  sendLog?: (entry: LogEntry) => void,
  ssl?: DbSslConfig
): Promise<string[]> {
  const mysqlPath = findMysqlClient()
  if (!mysqlPath) return []

  return new Promise((resolve) => {
    const args = [
      '-h', host,
      '-P', String(port),
      '-u', user,
      ...buildSslArgs(ssl),
      '-e', `SHOW FULL TABLES IN \`${dbName}\` WHERE Table_type = 'VIEW'`,
      '--batch',
    ]
    const proc = spawn(mysqlPath, args, {
      env: { ...process.env, MYSQL_PWD: password }
    })
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (data: Buffer) => { stdout += data.toString() })
    proc.stderr.on('data', (data: Buffer) => { stderr += data.toString() })
    proc.on('close', (code) => {
      if (code === 0) {
        const lines = stdout.split('\n').slice(1).map(l => l.split('\t')[0]?.trim()).filter(Boolean)
        resolve(lines)
      } else {
        if (sendLog) {
          sendLog({ time: formatTime(), level: 'error', message: `查询 ${dbName} 视图列表失败: ${stderr.trim()}` })
        }
        resolve([])
      }
    })
    proc.on('error', () => { resolve([]) })
  })
}
