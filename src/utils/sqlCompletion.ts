/**
 * SQL 智能提示系统
 *
 * 实现类似 Navicat 的上下文感知 SQL 自动补全：
 * 1. 根据当前 SQL 子句（SELECT/FROM/WHERE/JOIN/ON/ORDER BY 等）提供不同的建议
 * 2. 支持表别名解析（FROM users u → u. 提示 users 的列）
 * 3. 支持 database.table 语法（mydb.users → 提示 mydb 下的表）
 * 4. 支持多表 JOIN 场景的列提示
 * 5. 支持 UPDATE SET / INSERT INTO 场景
 */

import { metadataService } from '@/services/metadataService';

// 跟踪正在加载的数据源，避免重复触发
const loadingSet = new Set<string>();

// ==================== SQL 关键字 & 函数 ====================

/**
 * 单词关键字（不包含仅作为多词组合前缀的词如 LEFT/RIGHT/INNER/FULL/OUTER/CROSS/NATURAL）
 */
const SQL_KEYWORDS = [
  // DML 核心
  'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'AS',
  'INSERT', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'TRUNCATE',
  // DDL
  'CREATE', 'ALTER', 'DROP', 'TABLE', 'DATABASE', 'INDEX', 'VIEW', 'SCHEMA',
  // Transaction
  'BEGIN', 'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'TRANSACTION',
  // Join（保留 JOIN，因为 INNER JOIN 可简写为 JOIN）
  'JOIN', 'ON', 'USING',
  // Set operations
  'UNION', 'ALL', 'INTERSECT', 'EXCEPT',
  // Ordering & Grouping
  'ORDER', 'BY', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET', 'DISTINCT',
  // Conditions
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'IF', 'EXISTS', 'BETWEEN', 'LIKE', 'REGEXP',
  // Constraints
  'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'UNIQUE', 'CHECK', 'DEFAULT', 'CONSTRAINT',
  'AUTO_INCREMENT', 'ENGINE', 'COLLATE', 'CHARACTER',
  // Other
  'DESC', 'ASC', 'EXPLAIN', 'EXECUTE', 'DECLARE', 'CURSOR', 'FETCH',
  'CAST', 'CONVERT', 'USE', 'SHOW', 'DESCRIBE', 'CALL', 'PROCEDURE', 'FUNCTION', 'TRIGGER',
  'TRUE', 'FALSE', 'UNKNOWN',
  'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'CURRENT_USER',
  'WITH', 'RECURSIVE', 'OVER', 'PARTITION', 'WINDOW', 'ROWS', 'RANGE',
  'PRECEDING', 'FOLLOWING', 'UNBOUNDED',
  'GRANT', 'REVOKE', 'PRIVILEGES',
  'IFNULL', 'COALESCE', 'ISNULL',
  'REPLACE', 'IGNORE', 'DUPLICATE',
  'TEMPORARY', 'RENAME', 'MODIFY', 'ADD', 'COLUMN', 'AFTER',
  'FIRST', 'CHANGE', 'COMMENT',
  'INTO',
]

/**
 * 多词组合关键字（整组提示，带 snippet 占位符）
 */
const SQL_COMPOUND_KEYWORDS: Array<{ label: string; snippet: string }> = [
  // JOIN 系列
  { label: 'LEFT JOIN', snippet: 'LEFT JOIN $0' },
  { label: 'RIGHT JOIN', snippet: 'RIGHT JOIN $0' },
  { label: 'INNER JOIN', snippet: 'INNER JOIN $0' },
  { label: 'FULL JOIN', snippet: 'FULL JOIN $0' },
  { label: 'CROSS JOIN', snippet: 'CROSS JOIN $0' },
  { label: 'NATURAL JOIN', snippet: 'NATURAL JOIN' },
  { label: 'LEFT OUTER JOIN', snippet: 'LEFT OUTER JOIN $0' },
  { label: 'RIGHT OUTER JOIN', snippet: 'RIGHT OUTER JOIN $0' },
  { label: 'FULL OUTER JOIN', snippet: 'FULL OUTER JOIN $0' },
  // 排序/分组
  { label: 'ORDER BY', snippet: 'ORDER BY $0' },
  { label: 'GROUP BY', snippet: 'GROUP BY $0' },
  // 插入
  { label: 'INSERT INTO', snippet: 'INSERT INTO $0' },
  // 条件组合
  { label: 'IS NULL', snippet: 'IS NULL' },
  { label: 'IS NOT NULL', snippet: 'IS NOT NULL' },
  { label: 'NOT NULL', snippet: 'NOT NULL' },
  { label: 'NOT IN', snippet: 'NOT IN ($0)' },
  { label: 'NOT LIKE', snippet: 'NOT LIKE $0' },
  { label: 'NOT BETWEEN', snippet: 'NOT BETWEEN $0 AND $1' },
  { label: 'NOT EXISTS', snippet: 'NOT EXISTS ($0)' },
  { label: 'UNION ALL', snippet: 'UNION ALL' },
  // 约束组合
  { label: 'PRIMARY KEY', snippet: 'PRIMARY KEY' },
  { label: 'FOREIGN KEY', snippet: 'FOREIGN KEY' },
  { label: 'UNIQUE KEY', snippet: 'UNIQUE KEY' },
  // DDL 组合
  { label: 'CREATE TABLE', snippet: 'CREATE TABLE $0' },
  { label: 'CREATE DATABASE', snippet: 'CREATE DATABASE $0' },
  { label: 'DROP TABLE', snippet: 'DROP TABLE $0' },
  { label: 'DROP DATABASE', snippet: 'DROP DATABASE $0' },
  { label: 'ALTER TABLE', snippet: 'ALTER TABLE $0' },
  { label: 'IF NOT EXISTS', snippet: 'IF NOT EXISTS' },
  { label: 'IF EXISTS', snippet: 'IF EXISTS' },
  // 外键动作
  { label: 'ON DELETE CASCADE', snippet: 'ON DELETE CASCADE' },
  { label: 'ON DELETE SET NULL', snippet: 'ON DELETE SET NULL' },
  { label: 'ON UPDATE CASCADE', snippet: 'ON UPDATE CASCADE' },
  { label: 'ON UPDATE SET NULL', snippet: 'ON UPDATE SET NULL' },
]

const SQL_FUNCTIONS: Array<{ name: string; snippet: string }> = [
  // Aggregate
  { name: 'COUNT', snippet: 'COUNT($0)' },
  { name: 'SUM', snippet: 'SUM($0)' },
  { name: 'AVG', snippet: 'AVG($0)' },
  { name: 'MAX', snippet: 'MAX($0)' },
  { name: 'MIN', snippet: 'MIN($0)' },
  { name: 'GROUP_CONCAT', snippet: 'GROUP_CONCAT($0)' },
  // Math
  { name: 'ABS', snippet: 'ABS($0)' },
  { name: 'CEIL', snippet: 'CEIL($0)' },
  { name: 'CEILING', snippet: 'CEILING($0)' },
  { name: 'FLOOR', snippet: 'FLOOR($0)' },
  { name: 'ROUND', snippet: 'ROUND($0)' },
  { name: 'TRUNCATE', snippet: 'TRUNCATE($0)' },
  { name: 'MOD', snippet: 'MOD($0)' },
  { name: 'POW', snippet: 'POW($0)' },
  { name: 'POWER', snippet: 'POWER($0)' },
  { name: 'SQRT', snippet: 'SQRT($0)' },
  { name: 'SIGN', snippet: 'SIGN($0)' },
  { name: 'RAND', snippet: 'RAND($0)' },
  { name: 'PI', snippet: 'PI()' },
  { name: 'GREATEST', snippet: 'GREATEST($0)' },
  { name: 'LEAST', snippet: 'LEAST($0)' },
  // String
  { name: 'CONCAT', snippet: 'CONCAT($0)' },
  { name: 'CONCAT_WS', snippet: 'CONCAT_WS($0)' },
  { name: 'LENGTH', snippet: 'LENGTH($0)' },
  { name: 'CHAR_LENGTH', snippet: 'CHAR_LENGTH($0)' },
  { name: 'UPPER', snippet: 'UPPER($0)' },
  { name: 'LOWER', snippet: 'LOWER($0)' },
  { name: 'TRIM', snippet: 'TRIM($0)' },
  { name: 'LTRIM', snippet: 'LTRIM($0)' },
  { name: 'RTRIM', snippet: 'RTRIM($0)' },
  { name: 'SUBSTRING', snippet: 'SUBSTRING($0)' },
  { name: 'SUBSTR', snippet: 'SUBSTR($0)' },
  { name: 'REPLACE', snippet: 'REPLACE($0)' },
  { name: 'REVERSE', snippet: 'REVERSE($0)' },
  { name: 'REPEAT', snippet: 'REPEAT($0)' },
  { name: 'LEFT', snippet: 'LEFT($0)' },
  { name: 'RIGHT', snippet: 'RIGHT($0)' },
  { name: 'LPAD', snippet: 'LPAD($0)' },
  { name: 'RPAD', snippet: 'RPAD($0)' },
  { name: 'FORMAT', snippet: 'FORMAT($0)' },
  { name: 'FIELD', snippet: 'FIELD($0)' },
  { name: 'ELT', snippet: 'ELT($0)' },
  { name: 'SPACE', snippet: 'SPACE($0)' },
  { name: 'LOCATE', snippet: 'LOCATE($0)' },
  { name: 'POSITION', snippet: 'POSITION($0)' },
  { name: 'INSTR', snippet: 'INSTR($0)' },
  { name: 'STRCMP', snippet: 'STRCMP($0)' },
  // Date/Time
  { name: 'NOW', snippet: 'NOW()' },
  { name: 'CURDATE', snippet: 'CURDATE()' },
  { name: 'CURTIME', snippet: 'CURTIME()' },
  { name: 'DATE', snippet: 'DATE($0)' },
  { name: 'TIME', snippet: 'TIME($0)' },
  { name: 'YEAR', snippet: 'YEAR($0)' },
  { name: 'MONTH', snippet: 'MONTH($0)' },
  { name: 'DAY', snippet: 'DAY($0)' },
  { name: 'HOUR', snippet: 'HOUR($0)' },
  { name: 'MINUTE', snippet: 'MINUTE($0)' },
  { name: 'SECOND', snippet: 'SECOND($0)' },
  { name: 'DATE_ADD', snippet: 'DATE_ADD($0)' },
  { name: 'DATE_SUB', snippet: 'DATE_SUB($0)' },
  { name: 'DATEDIFF', snippet: 'DATEDIFF($0)' },
  { name: 'DATE_FORMAT', snippet: 'DATE_FORMAT($0)' },
  { name: 'STR_TO_DATE', snippet: 'STR_TO_DATE($0)' },
  { name: 'TIMESTAMPDIFF', snippet: 'TIMESTAMPDIFF($0)' },
  { name: 'TIMESTAMPADD', snippet: 'TIMESTAMPADD($0)' },
  { name: 'DAYOFWEEK', snippet: 'DAYOFWEEK($0)' },
  { name: 'DAYOFMONTH', snippet: 'DAYOFMONTH($0)' },
  { name: 'DAYOFYEAR', snippet: 'DAYOFYEAR($0)' },
  { name: 'WEEK', snippet: 'WEEK($0)' },
  { name: 'QUARTER', snippet: 'QUARTER($0)' },
  { name: 'LAST_DAY', snippet: 'LAST_DAY($0)' },
  { name: 'UNIX_TIMESTAMP', snippet: 'UNIX_TIMESTAMP($0)' },
  { name: 'FROM_UNIXTIME', snippet: 'FROM_UNIXTIME($0)' },
  // Control flow
  { name: 'IF', snippet: 'IF($0)' },
  { name: 'IFNULL', snippet: 'IFNULL($0)' },
  { name: 'NULLIF', snippet: 'NULLIF($0)' },
  { name: 'COALESCE', snippet: 'COALESCE($0)' },
  // Type conversion
  { name: 'CAST', snippet: 'CAST($0)' },
  { name: 'CONVERT', snippet: 'CONVERT($0)' },
  // Info
  { name: 'DATABASE', snippet: 'DATABASE()' },
  { name: 'USER', snippet: 'USER()' },
  { name: 'VERSION', snippet: 'VERSION()' },
  { name: 'ROW_COUNT', snippet: 'ROW_COUNT()' },
  { name: 'FOUND_ROWS', snippet: 'FOUND_ROWS()' },
  // JSON (MySQL)
  { name: 'JSON_EXTRACT', snippet: 'JSON_EXTRACT($0)' },
  { name: 'JSON_UNQUOTE', snippet: 'JSON_UNQUOTE($0)' },
  { name: 'JSON_ARRAY', snippet: 'JSON_ARRAY($0)' },
  { name: 'JSON_OBJECT', snippet: 'JSON_OBJECT($0)' },
  { name: 'JSON_CONTAINS', snippet: 'JSON_CONTAINS($0)' },
  { name: 'JSON_SEARCH', snippet: 'JSON_SEARCH($0)' },
  { name: 'JSON_KEYS', snippet: 'JSON_KEYS($0)' },
  { name: 'JSON_LENGTH', snippet: 'JSON_LENGTH($0)' },
  // Window functions
  { name: 'ROW_NUMBER', snippet: 'ROW_NUMBER()' },
  { name: 'RANK', snippet: 'RANK()' },
  { name: 'DENSE_RANK', snippet: 'DENSE_RANK()' },
  { name: 'LEAD', snippet: 'LEAD($0)' },
  { name: 'LAG', snippet: 'LAG($0)' },
  { name: 'FIRST_VALUE', snippet: 'FIRST_VALUE($0)' },
  { name: 'LAST_VALUE', snippet: 'LAST_VALUE($0)' },
  { name: 'NTH_VALUE', snippet: 'NTH_VALUE($0)' },
]

// 用于判断正则匹配到的 "别名" 是否实际是 SQL 关键字
const SQL_CLAUSE_KEYWORDS = new Set([
  'WHERE', 'ON', 'LEFT', 'RIGHT', 'INNER', 'FULL', 'CROSS', 'NATURAL', 'JOIN',
  'ORDER', 'GROUP', 'HAVING', 'LIMIT', 'UNION', 'SET', 'VALUES', 'INSERT',
  'UPDATE', 'DELETE', 'SELECT', 'AND', 'OR', 'THEN', 'ELSE', 'END', 'WHEN',
  'AS', 'IN', 'IS', 'NOT', 'NULL', 'LIKE', 'BETWEEN', 'EXISTS', 'CASE',
  'INTO', 'FROM', 'WITH', 'DUPLICATE', 'KEY', 'IGNORE', 'REPLACE',
  'PRIMARY', 'UNIQUE', 'FOREIGN', 'REFERENCES', 'CHECK', 'CONSTRAINT',
  'INDEX', 'TABLE', 'DATABASE', 'SCHEMA', 'VIEW', 'TRIGGER', 'PROCEDURE',
  'FUNCTION', 'PARTITION', 'OVER', 'WINDOW', 'ROWS', 'RANGE',
  'PRECEDING', 'FOLLOWING', 'UNBOUNDED', 'CURRENT', 'ROW',
  'FOR', 'SHARE', 'LOCK', 'NOWAIT', 'SKIP',
  'OUTER', 'ALL', 'IF',
])

// ==================== 类型定义 ====================

interface TableAlias {
  alias: string
  db: string | null
  table: string
}

export interface SqlContext {
  /** 当前 SQL 子句 */
  clause: string
  /** 解析到的表别名映射 */
  aliases: TableAlias[]
  /** 点号前的标识符（如 u. 中的 u），无点号时为 null */
  beforeDot: string | null
}

// ==================== SQL 文本预处理 ====================

/**
 * 去除字符串字面量和注释，避免干扰关键字匹配
 */
function normalizeSql(sql: string): string {
  let result = sql
  // 单行注释
  result = result.replace(/--.*$/gm, '')
  // 多行注释
  result = result.replace(/\/\*[\s\S]*?\*\//g, '')
  // 单引号字符串
  result = result.replace(/'[^']*'/g, "''")
  // 双引号字符串
  result = result.replace(/"[^"]*"/g, '""')
  return result
}

/**
 * 获取光标所在的 SQL 语句（按 ; 分割取最后一段）
 */
function getCurrentStatement(textBeforeCursor: string): string {
  const idx = textBeforeCursor.lastIndexOf(';')
  return idx >= 0 ? textBeforeCursor.substring(idx + 1) : textBeforeCursor
}

// ==================== 别名解析 ====================

/**
 * 从 SQL 文本中解析表别名
 * 支持：
 * - FROM table [AS] alias
 * - FROM db.table [AS] alias
 * - JOIN table [AS] alias
 * - UPDATE table SET ...
 * - INSERT INTO table ...
 * - 逗号分隔的多表 FROM
 */
function parseAliases(sql: string): TableAlias[] {
  const aliases: TableAlias[] = []

  // 1. 解析 UPDATE table SET ...
  const updateRegex = /\bUPDATE\s+`?([\w-]+)`?(?:\.`?([\w-]+)`?)?/gi
  let m
  while ((m = updateRegex.exec(sql)) !== null) {
    if (m[2]) {
      aliases.push({ db: m[1], table: m[2], alias: m[2] })
    } else if (m[1]) {
      aliases.push({ db: null, table: m[1], alias: m[1] })
    }
  }

  // 2. 解析 INSERT INTO table ...
  const insertRegex = /\bINSERT\s+INTO\s+`?([\w-]+)`?(?:\.`?([\w-]+)`?)?/gi
  while ((m = insertRegex.exec(sql)) !== null) {
    if (m[2]) {
      aliases.push({ db: m[1], table: m[2], alias: m[2] })
    } else if (m[1]) {
      aliases.push({ db: null, table: m[1], alias: m[1] })
    }
  }

  // 3. 解析 FROM / JOIN 子句中的表引用
  //    先提取 FROM/JOIN 之后、下一个子句关键字之前的文本
  const fromJoinRegex = /\b(?:FROM|JOIN)\s+([\s\S]*?)(?=\b(?:WHERE|ON|LEFT|RIGHT|INNER|FULL|CROSS|NATURAL|JOIN|ORDER|GROUP|HAVING|LIMIT|UNION|SET|VALUES|INSERT|UPDATE|DELETE|SELECT|;|\))\b|$)/gi

  while ((m = fromJoinRegex.exec(sql)) !== null) {
    const tableList = m[1].trim()

    // 按逗号分割多表
    const tableRefs = tableList.split(',')

    for (const ref of tableRefs) {
      const trimmed = ref.trim()
      if (!trimmed) continue

      // 匹配: [db.]table [AS] [alias]
      // 支持: users, users u, users AS u, mydb.users, mydb.users u
      const parsed = trimmed.match(
        /^`?([\w-]+)`?(?:\.`?([\w-]+)`?)?\s*(?:\bAS\b\s+)?`?([\w-]+)?`?\s*$/i
      )
      if (!parsed) continue

      const part1 = parsed[1]
      const part2 = parsed[2]  // 有值时表示 db.table
      let part3: string | undefined = parsed[3]    // 别名

      // 如果 part3 是 SQL 关键字，则不是别名
      if (part3 && SQL_CLAUSE_KEYWORDS.has(part3.toUpperCase())) {
        part3 = undefined
      }

      if (part2) {
        // db.table [alias]
        const alias = part3 || part2
        aliases.push({ db: part1, table: part2, alias })
      } else if (part1) {
        // table [alias]
        const alias = part3 || part1
        aliases.push({ db: null, table: part1, alias })
      }
    }
  }

  return aliases
}

// ==================== 子句检测 ====================

/**
 * 检测当前光标所在的 SQL 子句
 */
function detectClause(normalizedSql: string): string {
  const upper = normalizedSql.toUpperCase().trimEnd()

  // 优先检测复合关键字结尾
  if (/\bORDER\s+BY\s*$/i.test(upper)) return 'ORDER_BY'
  if (/\bGROUP\s+BY\s*$/i.test(upper)) return 'GROUP_BY'
  if (/\bINSERT\s+INTO\s*$/i.test(upper)) return 'INSERT_INTO'
  if (/\b(?:LEFT|RIGHT|INNER|FULL|CROSS|NATURAL)\s+(?:OUTER\s+)?JOIN\s*$/i.test(upper)) return 'JOIN'
  if (/\bJOIN\s*$/i.test(upper)) return 'JOIN'
  if (/\bON\s*$/i.test(upper)) return 'ON'
  if (/\bWHERE\s*$/i.test(upper)) return 'WHERE'
  if (/\bHAVING\s*$/i.test(upper)) return 'HAVING'
  if (/\bSET\s*$/i.test(upper)) return 'SET'
  if (/\bVALUES\s*$/i.test(upper)) return 'VALUES'
  if (/\bLIMIT\s*$/i.test(upper)) return 'LIMIT'
  if (/\bFROM\s*$/i.test(upper)) return 'FROM'
  if (/\bSELECT\s+DISTINCT\s*$/i.test(upper)) return 'SELECT'
  if (/\bSELECT\s*$/i.test(upper)) return 'SELECT'

  // 向后查找最后一个子句关键字
  const clausePatterns: Array<{ pattern: RegExp; name: string }> = [
    { pattern: /\bSELECT\b/gi, name: 'SELECT' },
    { pattern: /\bFROM\b/gi, name: 'FROM' },
    { pattern: /\bWHERE\b/gi, name: 'WHERE' },
    { pattern: /\bON\b/gi, name: 'ON' },
    { pattern: /\bHAVING\b/gi, name: 'HAVING' },
    { pattern: /\bSET\b/gi, name: 'SET' },
    { pattern: /\bVALUES\b/gi, name: 'VALUES' },
    { pattern: /\bLIMIT\b/gi, name: 'LIMIT' },
    { pattern: /\bJOIN\b/gi, name: 'JOIN' },
    { pattern: /\bORDER\s+BY\b/gi, name: 'ORDER_BY' },
    { pattern: /\bGROUP\s+BY\b/gi, name: 'GROUP_BY' },
    { pattern: /\bINSERT\s+INTO\b/gi, name: 'INSERT_INTO' },
  ]

  let lastClause = 'DEFAULT'
  let lastPos = -1

  for (const { pattern, name } of clausePatterns) {
    const regex = new RegExp(pattern.source, pattern.flags)
    let match
    while ((match = regex.exec(normalizedSql)) !== null) {
      if (match.index > lastPos) {
        lastPos = match.index
        lastClause = name
      }
    }
  }

  return lastClause
}

// ==================== 上下文解析入口 ====================

/**
 * 解析光标前的 SQL 上下文
 */
export function parseSqlContext(textBeforeCursor: string): SqlContext {
  const statement = getCurrentStatement(textBeforeCursor)
  const normalized = normalizeSql(statement)

  const aliases = parseAliases(normalized)
  const clause = detectClause(normalized)

  // 检测是否在点号后面
  // 支持: mydb. / mydb.u / mydb.users / alias.col
  let beforeDot: string | null = null
  const dotMatch = normalized.match(/`?([\w-]+)`?\.([\w-]*)\s*$/)
  if (dotMatch) {
    beforeDot = dotMatch[1]
  }

  return { clause, aliases, beforeDot }
}

// ==================== 标识符安全包裹 ====================

/**
 * 将含中横线等特殊字符的 MySQL 标识符用反引号包裹
 * 纯字母数字下划线的不加，含中横线的必须加
 */
function q(name: string): string {
  if (/^[A-Za-z_]\w*$/.test(name)) return name
  return '`' + name + '`'
}

/**
 * 生成 db.table 格式的安全标识符
 */
function qDot(db: string, table: string): string {
  return q(db) + '.' + q(table)
}

// ==================== 元数据查询辅助 ====================

/**
 * 获取指定表的所有列名
 * 优先搜索指定 db，其次搜索 currentDb，最后搜索所有 db
 */
function getTableColumns(dataSourceId: string, db: string | null, table: string, currentDb: string): string[] {
  const dsCache = metadataService.getDataSource(dataSourceId)
  if (!dsCache) return []

  // 1. 指定 db
  if (db && dsCache[db] && dsCache[db][table]) {
    return dsCache[db][table]
  }

  // 2. 当前 db
  if (currentDb && dsCache[currentDb] && dsCache[currentDb][table]) {
    return dsCache[currentDb][table]
  }

  // 3. 搜索所有 db
  for (const dbName of Object.keys(dsCache)) {
    if (dsCache[dbName][table]) {
      return dsCache[dbName][table]
    }
  }

  return []
}

// ==================== 建议构建 ====================

/**
 * 根据上下文构建 Monaco 补全建议列表
 */
export function buildSuggestions(
  context: SqlContext,
  dataSourceId: string,
  currentDb: string,
  monaco: any
): any[] {
  
  // 如果元数据未加载，后台触发加载（不阻塞提示）
  if (dataSourceId && !metadataService.isLoaded(dataSourceId) && !loadingSet.has(dataSourceId)) {
    loadingSet.add(dataSourceId)
    metadataService.load(dataSourceId).finally(() => {
      loadingSet.delete(dataSourceId)
    })
  }

  const dsCache = metadataService.getDataSource(dataSourceId)

  // ========== 点号上下文 ==========
  if (context.beforeDot) {
    return buildDotSuggestions(context, dataSourceId, currentDb, dsCache, monaco)
  }

  // ========== 按子句构建建议 ==========
  const clause = context.clause

  switch (clause) {
    case 'SELECT':
      return [
        ...buildColumnSuggestions(context, dataSourceId, currentDb, monaco, '0'),
        buildStarSuggestion(monaco),
        ...buildFunctionSuggestions(monaco, '2'),
        ...buildCompoundKeywordSuggestions(monaco, '3'),
        ...buildKeywordSuggestions(monaco, '4'),
      ]

    case 'FROM':
    case 'JOIN':
    case 'INSERT_INTO':
      return [
        ...buildTableSuggestions(currentDb, dsCache, monaco, '0'),
        ...buildDbSuggestions(dsCache, monaco, '1'),
        ...buildCrossDbTableSuggestions(currentDb, dsCache, monaco, '2'),
        ...buildCompoundKeywordSuggestions(monaco, '3'),
        ...buildKeywordSuggestions(monaco, '4'),
      ]

    case 'WHERE':
    case 'ON':
    case 'HAVING':
      return [
        ...buildColumnSuggestions(context, dataSourceId, currentDb, monaco, '0'),
        ...buildFunctionSuggestions(monaco, '2'),
        ...buildCompoundKeywordSuggestions(monaco, '3'),
        ...buildKeywordSuggestions(monaco, '4'),
      ]

    case 'ORDER_BY':
    case 'GROUP_BY':
      return [
        ...buildColumnSuggestions(context, dataSourceId, currentDb, monaco, '0'),
        ...buildFunctionSuggestions(monaco, '2'),
        ...buildCompoundKeywordSuggestions(monaco, '3'),
        ...buildKeywordSuggestions(monaco, '4'),
      ]

    case 'SET':
      return [
        ...buildColumnSuggestions(context, dataSourceId, currentDb, monaco, '0'),
        ...buildCompoundKeywordSuggestions(monaco, '3'),
        ...buildKeywordSuggestions(monaco, '4'),
      ]

    case 'VALUES':
      return [
        ...buildCompoundKeywordSuggestions(monaco, '3'),
        ...buildKeywordSuggestions(monaco, '4'),
      ]

    case 'LIMIT':
    case 'OFFSET':
      return []

    default:
      return [
        ...buildColumnSuggestions(context, dataSourceId, currentDb, monaco, '1'),
        ...buildFunctionSuggestions(monaco, '2'),
        ...buildTableSuggestions(currentDb, dsCache, monaco, '3'),
        ...buildDbSuggestions(dsCache, monaco, '4'),
        ...buildCrossDbTableSuggestions(currentDb, dsCache, monaco, '5'),
        ...buildCompoundKeywordSuggestions(monaco, '6'),
        ...buildKeywordSuggestions(monaco, '7'),
      ]
  }
}

// ==================== 建议构建子函数 ====================

/**
 * 点号上下文建议
 * - alias. → 列名
 * - dbname. → 表名
 * - tablename. → 列名
 */
function buildDotSuggestions(
  context: SqlContext,
  dataSourceId: string,
  currentDb: string,
  dsCache: { [db: string]: { [table: string]: string[] } } | undefined,
  monaco: any
): any[] {
  const beforeDot = context.beforeDot!

  // 1. 检查是否是别名
  const aliasEntry = context.aliases.find(a => a.alias === beforeDot)
  if (aliasEntry) {
    const columns = getTableColumns(dataSourceId, aliasEntry.db, aliasEntry.table, currentDb)
    return columns.map(col => ({
      label: col,
      kind: monaco.languages.CompletionItemKind.Field,
      insertText: q(col),
      detail: `${aliasEntry.table}.${col}`,
      sortText: '0' + col,
    }))
  }

  // 2. 检查是否是数据库名
  if (dsCache && dsCache[beforeDot]) {
    const tables = Object.keys(dsCache[beforeDot])
    return tables.map(table => ({
      label: table,
      kind: monaco.languages.CompletionItemKind.Class,
      insertText: q(table),
      detail: `Table (${beforeDot})`,
      sortText: '0' + table,
    }))
  }

  // 3. 检查是否是表名（无别名时直接用表名限定列）
  const columns = getTableColumns(dataSourceId, null, beforeDot, currentDb)
  if (columns.length > 0) {
    return columns.map(col => ({
      label: col,
      kind: monaco.languages.CompletionItemKind.Field,
      insertText: q(col),
      detail: `${beforeDot}.${col}`,
      sortText: '0' + col,
    }))
  }

  return []
}

/**
 * 列名建议（从已解析的别名/表中提取）
 */
function buildColumnSuggestions(
  context: SqlContext,
  dataSourceId: string,
  currentDb: string,
  monaco: any,
  sortPrefix: string
): any[] {
  const suggestions: any[] = []
  const added = new Set<string>()

  // 从别名对应的表中提取列
  for (const alias of context.aliases) {
    const columns = getTableColumns(dataSourceId, alias.db, alias.table, currentDb)
    for (const col of columns) {
      if (!added.has(col)) {
        added.add(col)
        suggestions.push({
          label: col,
          kind: monaco.languages.CompletionItemKind.Field,
          insertText: q(col),
          detail: alias.alias !== alias.table ? `${alias.alias} → ${alias.table}` : alias.table,
          sortText: sortPrefix + col,
        })
      }
    }
  }

  // 如果没有解析到别名，尝试从当前数据库的所有表中提取列
  if (context.aliases.length === 0) {
    const dsCache = metadataService.getDataSource(dataSourceId)
    if (dsCache) {
      const dbToSearch = currentDb && dsCache[currentDb] ? currentDb : Object.keys(dsCache)[0]
      if (dbToSearch && dsCache[dbToSearch]) {
        for (const [table, cols] of Object.entries(dsCache[dbToSearch])) {
          if (Array.isArray(cols)) {
            for (const col of cols) {
              if (!added.has(col)) {
                added.add(col)
                suggestions.push({
                  label: col,
                  kind: monaco.languages.CompletionItemKind.Field,
                  insertText: q(col),
                  detail: table,
                  sortText: sortPrefix + col,
                })
              }
            }
          }
        }
      }
    }
  }

  return suggestions
}

/**
 * 当前数据库的表名建议
 */
function buildTableSuggestions(
  currentDb: string,
  dsCache: { [db: string]: { [table: string]: string[] } } | undefined,
  monaco: any,
  sortPrefix: string
): any[] {
  if (!dsCache) return []

  const suggestions: any[] = []

  // 当前数据库的表
  if (currentDb && dsCache[currentDb]) {
    for (const table of Object.keys(dsCache[currentDb])) {
      suggestions.push({
        label: table,
        kind: monaco.languages.CompletionItemKind.Class,
        insertText: q(table),
        detail: `Table (${currentDb})`,
        sortText: sortPrefix + table,
      })
    }
  }

  return suggestions
}

/**
 * 跨库表名建议（db.table 格式，排在数据库名之后）
 */
function buildCrossDbTableSuggestions(
  currentDb: string,
  dsCache: { [db: string]: { [table: string]: string[] } } | undefined,
  monaco: any,
  sortPrefix: string
): any[] {
  if (!dsCache) return []

  const suggestions: any[] = []

  for (const dbName of Object.keys(dsCache)) {
    if (dbName === currentDb) continue
    for (const table of Object.keys(dsCache[dbName])) {
      suggestions.push({
        label: `${dbName}.${table}`,
        kind: monaco.languages.CompletionItemKind.Class,
        insertText: qDot(dbName, table),
        detail: `Table (${dbName})`,
        sortText: sortPrefix + dbName + table,
      })
    }
  }

  return suggestions
}

/**
 * 数据库名建议
 */
function buildDbSuggestions(
  dsCache: { [db: string]: { [table: string]: string[] } } | undefined,
  monaco: any,
  sortPrefix: string
): any[] {
  if (!dsCache) return []

  return Object.keys(dsCache).map(db => ({
    label: db,
    kind: monaco.languages.CompletionItemKind.Interface,
    insertText: q(db),
    detail: 'Database',
    sortText: sortPrefix + db,
  }))
}

/**
 * SQL 单词关键字建议
 */
function buildKeywordSuggestions(monaco: any, sortPrefix: string): any[] {
  return SQL_KEYWORDS.map(kw => ({
    label: kw,
    kind: monaco.languages.CompletionItemKind.Keyword,
    insertText: kw,
    detail: 'Keyword',
    sortText: sortPrefix + kw,
  }))
}

/**
 * SQL 多词组合关键字建议（带 snippet 占位符）
 */
function buildCompoundKeywordSuggestions(monaco: any, sortPrefix: string): any[] {
  return SQL_COMPOUND_KEYWORDS.map(ck => ({
    label: ck.label,
    kind: monaco.languages.CompletionItemKind.Keyword,
    insertText: ck.snippet,
    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
    detail: 'Keyword',
    sortText: sortPrefix + ck.label,
  }))
}

/**
 * SQL 函数建议（带括号 snippet）
 */
function buildFunctionSuggestions(monaco: any, sortPrefix: string): any[] {
  return SQL_FUNCTIONS.map(fn => ({
    label: fn.name,
    kind: monaco.languages.CompletionItemKind.Function,
    insertText: fn.snippet,
    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
    detail: 'Function',
    sortText: sortPrefix + fn.name,
  }))
}

/**
 * 星号建议
 */
function buildStarSuggestion(monaco: any): any {
  return {
    label: '*',
    kind: monaco.languages.CompletionItemKind.Keyword,
    insertText: '*',
    detail: 'All columns',
    sortText: '0*',
  }
}
