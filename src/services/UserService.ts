import dbService from '@/services/MysqlService'
import { MySQLUser, UserPermission, PrivilegeInfo } from '@/components/UserManager/sqlGenerator'

class UserService {
  /** 获取 MySQL 支持的权限列表 */
  async getPrivileges(dataSourceId: string): Promise<PrivilegeInfo[]> {
    try {
      const rows = await dbService.execute(dataSourceId, 'SHOW PRIVILEGES;')
      if (!Array.isArray(rows)) return []
      return rows.map((r: Record<string, string>) => ({
        name: r.Privilege || r.privilege || '',
        context: r.Context || r.context || '',
        comment: r.Comment || r.comment || '',
      })).filter((p: PrivilegeInfo) => p.name && p.name !== 'Usage')
    } catch {
      return []
    }
  }
  /** 获取所有用户 */
  async getAllUsers(dataSourceId: string): Promise<MySQLUser[]> {
    const rows = await dbService.execute(dataSourceId,
      `SELECT
        User AS \`user\`,
        Host AS host,
        plugin,
        password_expired AS passwordExpired,
        IFNULL(max_questions, 0) AS maxQuestions,
        IFNULL(max_updates, 0) AS maxUpdates,
        IFNULL(max_connections, 0) AS maxConnections,
        IFNULL(max_user_connections, 0) AS maxUserConnections,
        IFNULL(ssl_type, '') AS sslType,
        IFNULL(ssl_cipher, '') AS sslCipher,
        IFNULL(x509_issuer, '') AS x509Issuer,
        IFNULL(x509_subject, '') AS x509Subject,
        IF(Super_priv = 'Y', 1, 0) AS isSuper
      FROM mysql.user
      ORDER BY User, Host;`
    )
    return rows || []
  }

  /** 获取用户服务器级别权限 */
  async getUserServerPrivileges(dataSourceId: string, user: string, host: string, knownPrivNames?: string[]): Promise<string[]> {
    try {
      const rows = await dbService.execute(dataSourceId,
        `SHOW GRANTS FOR '${user.replace(/'/g, "''")}'@'${host.replace(/'/g, "''")}';`
      )
      if (!rows || rows.length === 0) return []

      // 构建大小写不敏感的权限名映射
      const nameMap = new Map<string, string>()
      for (const name of knownPrivNames || []) {
        nameMap.set(name.toUpperCase(), name)
      }

      const privileges: string[] = []
      for (const row of rows) {
        const grantStr = Object.values(row)[0] as string

        // 匹配 *.* 的服务器级别权限
        const match = grantStr.match(/^GRANT\s+(.+?)\s+ON\s+\*\.\*\s+TO/i)
        if (match) {
          const privs = match[1].split(',').map((p: string) => p.trim())
          for (const p of privs) {
            const normalized = p.toUpperCase()
            if (normalized === 'ALL' || normalized === 'ALL PRIVILEGES') {
              // ALL 展开为所有已知权限 + Grant Option（如果有）
              const allPrivs = [...(knownPrivNames || [])]
              if (/\bWITH\s+GRANT\s+OPTION\b/i.test(grantStr)) {
                const grantOptName = nameMap.get('GRANT OPTION')
                if (grantOptName && !allPrivs.includes(grantOptName)) allPrivs.push(grantOptName)
              }
              return allPrivs
            }
            const canonicalName = nameMap.get(normalized) || p
            privileges.push(canonicalName)
          }
        }

        // 匹配 WITH GRANT OPTION（Grant Option 不在 GRANT ... ON 之间，而在末尾）
        if (/\bWITH\s+GRANT\s+OPTION\b/i.test(grantStr)) {
          const grantOptName = nameMap.get('GRANT OPTION') || 'Grant Option'
          if (!privileges.includes(grantOptName)) {
            privileges.push(grantOptName)
          }
        }

        // 匹配 PROXY 权限: GRANT PROXY ON ... TO ...
        const proxyMatch = grantStr.match(/^GRANT\s+PROXY\s+ON\s+(.+?)\s+TO/i)
        if (proxyMatch) {
          const proxyName = nameMap.get('PROXY') || 'Proxy'
          if (!privileges.includes(proxyName)) {
            privileges.push(proxyName)
          }
        }
      }
      return privileges
    } catch {
      return []
    }
  }

  /** 获取用户数据库/表级别权限 */
  async getUserDbPrivileges(dataSourceId: string, user: string, host: string, allPrivNames?: string[]): Promise<UserPermission[]> {
    try {
      const rows = await dbService.execute(dataSourceId,
        `SHOW GRANTS FOR '${user.replace(/'/g, "''")}'@'${host.replace(/'/g, "''")}';`
      )
      if (!rows || rows.length === 0) return []

      // 构建大小写不敏感的权限名映射
      const nameMap = new Map<string, string>()
      for (const name of allPrivNames || []) {
        nameMap.set(name.toUpperCase(), name)
      }

      const permissions: UserPermission[] = []
      let idCounter = 0

      for (const row of rows) {
        const grantStr = Object.values(row)[0] as string
        // 匹配数据库/表级别权限: GRANT ... ON `db`.`table` TO ...
        const match = grantStr.match(/^GRANT\s+(.+?)\s+ON\s+(.+?)\s+TO/i)
        if (!match) continue

        const privsStr = match[1]
        const targetStr = match[2].trim()

        // 跳过 *.* (服务器级别)
        if (targetStr === '*.*') continue

        // 解析目标: `db`.* 或 `db`.`table`
        const targetMatch = targetStr.match(/^`(.+?)`\.(?:`(.+?)`|\*)$/)
        if (!targetMatch) continue

        const database = targetMatch[1]
        const table = targetMatch[2] || '*'

        const privs = privsStr.split(',').map((p: string) => p.trim())
        const privileges: string[] = []
        for (const p of privs) {
          const normalized = p.toUpperCase()
          if (normalized === 'ALL' || normalized === 'ALL PRIVILEGES') {
            // ALL 展开为所有数据库/表级别权限
            privileges.push(...(allPrivNames || []))
            break
          }
          // 归一化为 SHOW PRIVILEGES 的大小写格式
          const canonicalName = nameMap.get(normalized) || p
          privileges.push(canonicalName)
        }

        // WITH GRANT OPTION 也属于该数据库/表级别
        if (/\bWITH\s+GRANT\s+OPTION\b/i.test(grantStr)) {
          const grantOptName = nameMap.get('GRANT OPTION') || 'Grant Option'
          if (!privileges.includes(grantOptName)) {
            privileges.push(grantOptName)
          }
        }

        permissions.push({
          id: `perm_${idCounter++}`,
          database,
          table,
          privileges,
        })
      }

      return permissions
    } catch {
      return []
    }
  }

  /** 执行多条 SQL 语句（仅依赖换行+分号切分，避免误切字符串字面量中的 `;`） */
  async executeStatements(dataSourceId: string, sql: string): Promise<void> {
    const statements = this.splitStatements(sql)
    for (const stmt of statements) {
      // showMsg=false：失败不在 dbService 内部弹 message，由调用方 catch 统一展示，避免重复弹窗
      await dbService.execute(dataSourceId, stmt + ';', undefined, false, true)
    }
  }

  /**
   * 把多条 SQL 拆成单条；遵循 MySQL 语法：跳过引号字符串内的 `;`、行/块注释等。
   * 仅在真正的语句终结分号处切分。
   */
  private splitStatements(sql: string): string[] {
    const out: string[] = []
    let buf = ''
    let quote: string | null = null   // ' | " | `
    let i = 0
    const len = sql.length
    while (i < len) {
      const ch = sql[i]
      const next = sql[i + 1]
      if (quote) {
        buf += ch
        if (ch === '\\' && i + 1 < len) {
          // 转义字符，连同下一个字符一起追加
          buf += next
          i += 2
          continue
        }
        // 引号内的双引号转义：例如 '' 表示一个 '
        if (ch === quote && next === quote) {
          buf += next
          i += 2
          continue
        }
        if (ch === quote) {
          quote = null
        }
        i++
        continue
      }
      // 行注释 -- 至行尾
      if (ch === '-' && next === '-') {
        while (i < len && sql[i] !== '\n') {
          buf += sql[i]
          i++
        }
        continue
      }
      // 块注释 /* ... */
      if (ch === '/' && next === '*') {
        buf += ch
        buf += next
        i += 2
        while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) {
          buf += sql[i]
          i++
        }
        if (i < len) {
          buf += sql[i]
          buf += sql[i + 1]
          i += 2
        }
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch
        buf += ch
        i++
        continue
      }
      if (ch === ';') {
        const trimmed = buf.trim()
        if (trimmed) out.push(trimmed)
        buf = ''
        i++
        continue
      }
      buf += ch
      i++
    }
    const trimmedTail = buf.trim()
    if (trimmedTail) out.push(trimmedTail)
    return out
  }

  /** 删除用户 */
  async dropUser(dataSourceId: string, user: string, host: string): Promise<void> {
    await dbService.execute(dataSourceId,
      `DROP USER '${user.replace(/'/g, "''")}'@'${host.replace(/'/g, "''")}';`,
      undefined,
      false,
      true
    )
  }

  /** 切换超级用户权限 */
  async toggleSuperUser(dataSourceId: string, user: string, host: string, isSuper: boolean): Promise<void> {
    const userHost = `'${user.replace(/'/g, "''")}'@'${host.replace(/'/g, "''")}'`
    if (isSuper) {
      await dbService.execute(dataSourceId, `GRANT SUPER ON *.* TO ${userHost};`, undefined, false, true)
    } else {
      await dbService.execute(dataSourceId, `REVOKE SUPER ON *.* FROM ${userHost};`, undefined, false, true)
    }
  }
}

export const userService = new UserService()
export default userService
