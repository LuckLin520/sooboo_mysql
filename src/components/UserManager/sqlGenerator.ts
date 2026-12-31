export interface MySQLUser {
  user: string
  host: string
  plugin: string
  passwordExpired: string
  maxQuestions: number
  maxUpdates: number
  maxConnections: number
  maxUserConnections: number
  sslType: string
  sslCipher: string
  x509Issuer: string
  x509Subject: string
  isSuper?: number
}

export interface UserPermission {
  id: string
  database: string
  table: string // '*' 表示数据库级别
  privileges: string[]
}

export interface UserData {
  user: string
  host: string
  plugin: string
  password: string
  confirmPassword: string
  maxQuestions: number
  maxUpdates: number
  maxConnections: number
  maxUserConnections: number
  /** MySQL ssl_type 字段：''(无要求) | 'ANY' | 'X509' | 'SPECIFIED' */
  sslType: string
  sslCipher: string
  x509Issuer: string
  x509Subject: string
  serverPrivileges: string[]
  permissions: UserPermission[]
}

/** 权限信息（从 SHOW PRIVILEGES 动态获取） */
export interface PrivilegeInfo {
  name: string       // 权限名称，如 Select, Insert
  context: string    // 上下文，如 Server Admin, Databases, Tables, Columns
  comment: string    // 描述
}

/** 判断权限是否适用于数据库级别（可授予 db.*） */
export function isDbLevelPrivilege(priv: PrivilegeInfo): boolean {
  const ctx = priv.context.toLowerCase()
  // 排除仅服务器级别的权限（如 SHUTDOWN, RELOAD, SUPER 等）
  if (ctx === 'server admin') return false
  // Databases, Tables, Columns, Procedures, Functions 上下文的权限都可授予 db.*
  return ctx.includes('databases') || ctx.includes('tables') || ctx.includes('procedures') || ctx.includes('functions')
}

/** 判断权限是否适用于表级别（可授予 db.table） */
export function isTableLevelPrivilege(priv: PrivilegeInfo): boolean {
  const ctx = priv.context.toLowerCase()
  // 仅 Tables 和 Columns 上下文的权限可授予 db.table
  return ctx.includes('tables')
}

// 将权限名转为 GRANT 语句中的格式
function privilegeToSql(priv: string): string {
  return priv === 'Grant Option' ? 'GRANT OPTION' : priv
}

function quoteUser(user: string, host: string): string {
  return `'${user.replace(/'/g, "''")}'@'${host.replace(/'/g, "''")}'`
}

function quoteIdentifier(name: string): string {
  return '`' + name.replace(/`/g, '``') + '`'
}

/** 生成 REQUIRE 子句（不包含 REQUIRE 关键字本身）；返回 null 表示无需追加 REQUIRE */
function buildRequireClause(data: UserData): string | null {
  const type = (data.sslType || '').toUpperCase()
  if (type === 'ANY') return 'SSL'
  if (type === 'X509') return 'X509'
  if (type === 'SPECIFIED') {
    const parts: string[] = []
    if (data.x509Subject) parts.push(`SUBJECT '${data.x509Subject.replace(/'/g, "''")}'`)
    if (data.x509Issuer) parts.push(`ISSUER '${data.x509Issuer.replace(/'/g, "''")}'`)
    if (data.sslCipher) parts.push(`CIPHER '${data.sslCipher.replace(/'/g, "''")}'`)
    // SPECIFIED 但未填任何项时回退为不限制
    return parts.length > 0 ? parts.join(' AND ') : 'NONE'
  }
  // '' 或 'NONE' 都表示不限制
  return 'NONE'
}

/** 生成新建用户 SQL */
export function generateCreateUserSQL(data: UserData): string {
  const statements: string[] = []
  const userHost = quoteUser(data.user, data.host)

  // MySQL 语法：CREATE USER ... IDENTIFIED ... [REQUIRE ...] [WITH resource_option ...]
  const identifyPart = data.password
    ? `IDENTIFIED WITH ${data.plugin} BY '${data.password.replace(/'/g, "''")}'`
    : `IDENTIFIED WITH ${data.plugin}`

  const mq = Number(data.maxQuestions) || 0
  const mu = Number(data.maxUpdates) || 0
  const mc = Number(data.maxConnections) || 0
  const muc = Number(data.maxUserConnections) || 0
  const resourceClauses: string[] = []
  if (mq !== 0) resourceClauses.push(`MAX_QUERIES_PER_HOUR ${mq}`)
  if (mu !== 0) resourceClauses.push(`MAX_UPDATES_PER_HOUR ${mu}`)
  if (mc !== 0) resourceClauses.push(`MAX_CONNECTIONS_PER_HOUR ${mc}`)
  if (muc !== 0) resourceClauses.push(`MAX_USER_CONNECTIONS ${muc}`)

  const requireClause = buildRequireClause(data)
  const requirePart = requireClause && requireClause !== 'NONE' ? `\n  REQUIRE ${requireClause}` : ''
  const withPart = resourceClauses.length > 0 ? `\n  WITH ${resourceClauses.join(' ')}` : ''

  statements.push(`CREATE USER ${userHost} ${identifyPart}${requirePart}${withPart};`)

  // 服务器权限
  const serverPrivs = data.serverPrivileges
    .filter(p => p !== 'Usage')
    .map(privilegeToSql)
  if (serverPrivs.length > 0) {
    statements.push(`GRANT ${serverPrivs.join(', ')} ON *.* TO ${userHost};`)
  }

  // 数据库/表权限
  for (const perm of data.permissions) {
    const privs = perm.privileges.map(privilegeToSql)
    if (privs.length === 0) continue
    const target = perm.table === '*'
      ? `${quoteIdentifier(perm.database)}.*`
      : `${quoteIdentifier(perm.database)}.${quoteIdentifier(perm.table)}`
    statements.push(`GRANT ${privs.join(', ')} ON ${target} TO ${userHost};`)
  }

  return statements.join('\n')
}

/** 生成编辑用户 SQL（仅生成实际变更的部分） */
export function generateAlterUserSQL(
  originalUser: string,
  originalHost: string,
  originalPlugin: string,
  data: UserData,
  originalServerPrivileges: string[],
  originalPermissions: UserPermission[],
  originalResourceLimits: {
    maxQuestions: number
    maxUpdates: number
    maxConnections: number
    maxUserConnections: number
  },
  originalSsl: {
    sslType: string
    sslCipher: string
    x509Issuer: string
    x509Subject: string
  }
): string {
  const statements: string[] = []
  const oldUserHost = quoteUser(originalUser, originalHost)
  const newUserHost = quoteUser(data.user, data.host)

  // 重命名
  if (originalUser !== data.user || originalHost !== data.host) {
    statements.push(`RENAME USER ${oldUserHost} TO ${newUserHost};`)
  }

  // 修改密码/插件
  if (data.password) {
    statements.push(
      `ALTER USER ${newUserHost} IDENTIFIED WITH ${data.plugin} BY '${data.password.replace(/'/g, "''")}';`
    )
  } else if (originalPlugin !== data.plugin) {
    statements.push(
      `ALTER USER ${newUserHost} IDENTIFIED WITH ${data.plugin};`
    )
  }

  // 资源限制（仅生成与原始值不同的项；数值统一归一化为 Number 防止 mysql2 返回字符串导致比较失败）
  const mq = Number(data.maxQuestions) || 0
  const mu = Number(data.maxUpdates) || 0
  const mc = Number(data.maxConnections) || 0
  const muc = Number(data.maxUserConnections) || 0
  const oMq = Number(originalResourceLimits.maxQuestions) || 0
  const oMu = Number(originalResourceLimits.maxUpdates) || 0
  const oMc = Number(originalResourceLimits.maxConnections) || 0
  const oMuc = Number(originalResourceLimits.maxUserConnections) || 0
  const withClauses: string[] = []
  if (mq !== oMq) withClauses.push(`MAX_QUERIES_PER_HOUR ${mq}`)
  if (mu !== oMu) withClauses.push(`MAX_UPDATES_PER_HOUR ${mu}`)
  if (mc !== oMc) withClauses.push(`MAX_CONNECTIONS_PER_HOUR ${mc}`)
  if (muc !== oMuc) withClauses.push(`MAX_USER_CONNECTIONS ${muc}`)
  if (withClauses.length > 0) {
    statements.push(`ALTER USER ${newUserHost} WITH ${withClauses.join(' ')};`)
  }

  // SSL：仅当任何 SSL 相关字段变化时生成 REQUIRE 子句
  const sslChanged =
    (data.sslType || '').toUpperCase() !== (originalSsl.sslType || '').toUpperCase() ||
    (data.sslCipher || '') !== (originalSsl.sslCipher || '') ||
    (data.x509Issuer || '') !== (originalSsl.x509Issuer || '') ||
    (data.x509Subject || '') !== (originalSsl.x509Subject || '')
  if (sslChanged) {
    const requireClause = buildRequireClause(data) || 'NONE'
    statements.push(`ALTER USER ${newUserHost} REQUIRE ${requireClause};`)
  }

  // 服务器权限 diff：只处理变更部分
  const oldSet = new Set(originalServerPrivileges.filter(p => p !== 'Usage'))
  const newSet = new Set(data.serverPrivileges.filter(p => p !== 'Usage'))
  const removed = [...oldSet].filter(p => !newSet.has(p)).map(privilegeToSql)
  const added = [...newSet].filter(p => !oldSet.has(p)).map(privilegeToSql)
  if (removed.length > 0) {
    statements.push(`REVOKE ${removed.join(', ')} ON *.* FROM ${newUserHost};`)
  }
  if (added.length > 0) {
    statements.push(`GRANT ${added.join(', ')} ON *.* TO ${newUserHost};`)
  }

  // 数据库/表权限 diff
  const oldPermMap = new Map(originalPermissions.map(p => [`${p.database}.${p.table}`, p]))
  const newPermMap = new Map(data.permissions.map(p => [`${p.database}.${p.table}`, p]))

  // 被删除的权限行
  for (const [key, perm] of oldPermMap) {
    if (!newPermMap.has(key)) {
      const target = perm.table === '*'
        ? `${quoteIdentifier(perm.database)}.*`
        : `${quoteIdentifier(perm.database)}.${quoteIdentifier(perm.table)}`
      const privs = perm.privileges.map(privilegeToSql)
      if (privs.length > 0) {
        statements.push(`REVOKE ${privs.join(', ')} ON ${target} FROM ${newUserHost};`)
      }
    }
  }

  // 新增或修改的权限行
  for (const [key, newPerm] of newPermMap) {
    const oldPerm = oldPermMap.get(key)
    const target = newPerm.table === '*'
      ? `${quoteIdentifier(newPerm.database)}.*`
      : `${quoteIdentifier(newPerm.database)}.${quoteIdentifier(newPerm.table)}`

    if (!oldPerm) {
      // 新增的权限行
      const privs = newPerm.privileges.map(privilegeToSql)
      if (privs.length > 0) {
        statements.push(`GRANT ${privs.join(', ')} ON ${target} TO ${newUserHost};`)
      }
    } else {
      // 已有的权限行，比较差异
      const oldPrivSet = new Set(oldPerm.privileges)
      const newPrivSet = new Set(newPerm.privileges)
      const removedPrivs = [...oldPrivSet].filter(p => !newPrivSet.has(p)).map(privilegeToSql)
      const addedPrivs = [...newPrivSet].filter(p => !oldPrivSet.has(p)).map(privilegeToSql)
      if (removedPrivs.length > 0) {
        statements.push(`REVOKE ${removedPrivs.join(', ')} ON ${target} FROM ${newUserHost};`)
      }
      if (addedPrivs.length > 0) {
        statements.push(`GRANT ${addedPrivs.join(', ')} ON ${target} TO ${newUserHost};`)
      }
    }
  }

  return statements.join('\n')
}

/** 生成删除用户 SQL */
export function generateDropUserSQL(user: string, host: string): string {
  return `DROP USER ${quoteUser(user, host)};`
}
