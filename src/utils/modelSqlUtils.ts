/**
 * 物理模型 SQL 工具层：
 * - 模型 → CREATE TABLE / 外键 ALTER 语句（导出 SQL、同步到数据库共用）
 * - SQL（CREATE TABLE）→ 模型（导入 SQL、从数据源导入共用）
 * - 模型表 vs 现有表 DDL 的差异比较 → ALTER 语句（同步到数据库）
 */
import { FkAction, ModelColumn, ModelDoc, ModelIndex, ModelRelation, ModelTable } from '@/types/model'

/** 画布绘制规格（与 ModelCanvas 保持一致：表头高 = 行高） */
const HEADER_H_ESTIMATE = 24
const ROW_H_ESTIMATE = 24

let idCounter = 0

/** 生成模型内唯一 id（同一文档内保证不重复即可） */
export const genId = (prefix: string): string => `${prefix}_${Date.now().toString(36)}${(idCounter++).toString(36)}`

export const escapeIdentifier = (name: string): string => '`' + name.replace(/`/g, '``') + '`'

export const escapeString = (value: string): string => `'` + value.replace(/'/g, "''") + `'`

// ---------------------------------------------------------------------------
// 模型 → SQL
// ---------------------------------------------------------------------------

/** 列类型规格：ENUM/SET 用可选值，其余拼 type(length,decimal) */
export const buildTypeSpec = (col: ModelColumn): string => {
  const type = (col.type || 'varchar').toLowerCase()
  if (type === 'enum' || type === 'set') {
    const values = (col.enumValues || []).map(v => escapeString(v)).join(', ')
    return `${type.toUpperCase()}(${values})`
  }
  let spec = type.toUpperCase()
  if (col.length) {
    spec += `(${col.length}${col.decimal ? `,${col.decimal}` : ''})`
  }
  return spec
}

/** 默认值子句：'' 无默认；NULL/CURRENT_TIMESTAMP/数字/TRUE/FALSE 原样，其余加引号 */
const buildDefaultValue = (col: ModelColumn): string => {
  const v = col.defaultValue
  if (!v) return ''
  if (/^(NULL|CURRENT_TIMESTAMP(\(\d*\))?|TRUE|FALSE|-?\d+(\.\d+)?)$/i.test(v)) return v
  return escapeString(v)
}

/** 单列完整定义（与 TableEditor 生成规则对齐） */
export const buildColumnDefinition = (col: ModelColumn): string => {
  let def = `${escapeIdentifier(col.name)} ${buildTypeSpec(col)}`
  if (col.unsigned) def += ' UNSIGNED'
  if (col.zeroFill) def += ' ZEROFILL'
  if (col.autoIncrement) def += ' AUTO_INCREMENT'
  if (col.onUpdateCurrentTimestamp) def += ' ON UPDATE CURRENT_TIMESTAMP'
  if (col.charset) def += ` CHARACTER SET ${col.charset}`
  if (col.collation) def += ` COLLATE ${col.collation}`
  const dv = buildDefaultValue(col)
  if (dv) def += ` DEFAULT ${dv}`
  def += col.notNull ? ' NOT NULL' : ' NULL'
  if (col.comment) def += ` COMMENT ${escapeString(col.comment)}`
  return def
}

/** 主键列名（按复合主键顺序） */
export const primaryKeyNames = (columns: { name: string; isPrimaryKey: boolean; primaryKeyOrder?: number }[]): string[] =>
  [...columns.filter(c => c.isPrimaryKey)]
    .sort((a, b) => (a.primaryKeyOrder || 0) - (b.primaryKeyOrder || 0))
    .map(c => c.name)

/** 生成建表语句（含主键与二级索引，不含外键——外键统一由 ALTER 追加保证建表顺序无关） */
export const generateCreateTableSql = (table: ModelTable): string => {
  const defs: string[] = table.columns.map(buildColumnDefinition)
  const pkCols = primaryKeyNames(table.columns)
  if (pkCols.length > 0) {
    defs.push(`PRIMARY KEY (${pkCols.map(escapeIdentifier).join(', ')})`)
  }
  for (const idx of table.indexes) {
    if (!idx.columns.length) continue
    const idxName = idx.name || `idx_${idx.columns.join('_')}`
    defs.push(`${idx.unique ? 'UNIQUE KEY' : 'KEY'} ${escapeIdentifier(idxName)} (${idx.columns.map(escapeIdentifier).join(', ')})`)
  }
  const body = defs.length > 0 ? '\n  ' + defs.join(',\n  ') + '\n' : ''
  let tail = `ENGINE=${table.engine || 'InnoDB'}`
  if (table.charset) tail += ` DEFAULT CHARSET=${table.charset}`
  if (table.collation) tail += ` COLLATE=${table.collation}`
  if (table.comment) tail += ` COMMENT=${escapeString(table.comment)}`
  return `CREATE TABLE ${escapeIdentifier(table.name)} (${body}) ${tail};`
}

/** 外键约束名：显式名优先，否则按 子表_列 生成 */
const buildConstraintName = (doc: ModelDoc, rel: ModelRelation): string => {
  if (rel.name) return rel.name
  const fromTable = doc.tables.find(t => t.id === rel.fromTableId)
  const base = `fk_${fromTable?.name || 't'}_${rel.fromColumns.join('_')}`.replace(/[^\w]/g, '_')
  const used = new Set(doc.relations.filter(r => r !== rel).map(r => r.name))
  if (!used.has(base)) return base
  let i = 2
  while (used.has(`${base}_${i}`)) i++
  return `${base}_${i}`
}

/** 生成外键 ALTER 语句 */
export const generateRelationSql = (doc: ModelDoc, rel: ModelRelation): string => {
  const fromTable = doc.tables.find(t => t.id === rel.fromTableId)
  const toTable = doc.tables.find(t => t.id === rel.toTableId)
  if (!fromTable || !toTable) return ''
  let sql = `ALTER TABLE ${escapeIdentifier(fromTable.name)}\n  ADD CONSTRAINT ${escapeIdentifier(buildConstraintName(doc, rel))} FOREIGN KEY (${rel.fromColumns.map(escapeIdentifier).join(', ')}) REFERENCES ${escapeIdentifier(toTable.name)} (${rel.toColumns.map(escapeIdentifier).join(', ')})`
  if (rel.onDelete) sql += ` ON DELETE ${rel.onDelete}`
  if (rel.onUpdate) sql += ` ON UPDATE ${rel.onUpdate}`
  return sql + ';'
}

/** 整个模型导出为 SQL（建表 + 外键） */
export const generateModelSql = (doc: ModelDoc): string => {
  const parts: string[] = doc.tables.map(generateCreateTableSql)
  for (const rel of doc.relations) {
    const sql = generateRelationSql(doc, rel)
    if (sql) parts.push(sql)
  }
  return parts.join('\n\n')
}

// ---------------------------------------------------------------------------
// SQL → 模型（解析 CREATE TABLE）
// ---------------------------------------------------------------------------

export interface ParsedForeignKey {
  name?: string
  columns: string[]
  refTable: string
  refColumns: string[]
  onDelete?: FkAction
  onUpdate?: FkAction
}

/** 解析后的表结构（模型表的同构形态，用于导入与同步对比） */
export interface ParsedTable {
  name: string
  columns: ModelColumn[]
  primaryKey: string[]
  indexes: ModelIndex[]
  foreignKeys: ParsedForeignKey[]
  comment: string
  engine: string
  charset: string
  collation: string
}

/** 跳过字符串引号（' " `）与注释，返回扫描可继续的位置；endIdx 为闭区间末字符 */
const scanQuoted = (s: string, i: number): number => {
  const quote = s[i]
  i++
  while (i < s.length) {
    if (s[i] === '\\') { i += 2; continue } // 反斜杠转义（\' 等）
    if (s[i] === quote) {
      if (quote !== '`' && i + 1 < s.length && s[i + 1] === quote) { i += 2; continue } // '' 转义
      return i
    }
    i++
  }
  return s.length - 1
}

/** 读取从 openIdx（'(' 位置）开始的括号组，返回 [内容, 结束后的下一个下标]；引号与嵌套括号安全 */
const readParenGroup = (s: string, openIdx: number): [string, number] => {
  let depth = 0
  let i = openIdx
  while (i < s.length) {
    const ch = s[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = scanQuoted(s, i) + 1
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return [s.slice(openIdx + 1, i), i + 1]
    }
    i++
  }
  return [s.slice(openIdx + 1), s.length]
}

/** 解析索引/主键列清单：`a`, `b`(10) → ['a','b']（忽略前缀长度） */
const parseColumnList = (s: string): string[] => {
  const out: string[] = []
  for (const raw of s.split(',')) {
    const item = raw.trim()
    if (!item) continue
    const m = item.match(/^(?:`((?:[^`]|``)+)`|(\w+))/)
    if (m) out.push(m[1] ? m[1].replace(/``/g, '`') : m[2])
  }
  return out
}

/** 修饰符解析后的列 */
const parseColumnDefinition = (name: string, rest: string): ModelColumn => {
  const col: ModelColumn = {
    id: genId('col'),
    name,
    type: 'varchar',
    length: '',
    decimal: '',
    enumValues: [],
    notNull: false,
    autoIncrement: false,
    unsigned: false,
    zeroFill: false,
    defaultValue: '',
    comment: '',
    isPrimaryKey: false,
  }
  // 类型名
  let work = rest.replace(/^\s+/, '')
  const typeMatch = work.match(/^(\w+)/)
  if (typeMatch) {
    col.type = typeMatch[1].toLowerCase()
    work = work.slice(typeMatch[0].length).replace(/^\s+/, '')
    // 类型参数（引号/嵌套安全）
    if (work.startsWith('(')) {
      const [inner, next] = readParenGroup(work, 0)
      work = work.slice(next).replace(/^\s+/, '')
      if (col.type === 'enum' || col.type === 'set') {
        col.enumValues = splitQuotedList(inner)
      } else {
        const lm = inner.match(/^(\d+)(?:\s*,\s*(\d+))?/)
        if (lm) {
          col.length = lm[1]
          col.decimal = lm[2] || ''
        }
      }
    }
  }
  if (/\bUNSIGNED\b/i.test(work)) col.unsigned = true
  if (/\bZEROFILL\b/i.test(work)) col.zeroFill = true
  if (/\bAUTO_INCREMENT\b/i.test(work)) col.autoIncrement = true
  if (/\bON\s+UPDATE\s+CURRENT_TIMESTAMP(\s*\(\d*\))?/i.test(work)) col.onUpdateCurrentTimestamp = true
  const csm = work.match(/\bCHARACTER\s+SET\s+(\w+)/i)
  if (csm) col.charset = csm[1]
  const com = work.match(/\bCOLLATE\s+(\w+)/i)
  if (com) {
    col.collation = com[1]
    // 未显式指定 CHARACTER SET 时按排序规则前缀推列字符集（与 TableEditor 加载逻辑一致）
    if (!col.charset) col.charset = com[1].split('_')[0]
  }
  // DEFAULT（先摘除再判 NULL，避免 DEFAULT NULL 干扰；不加结尾 \b——引号后无词边界）
  const dv = work.match(/\bDEFAULT\s+('(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)+`|NULL|CURRENT_TIMESTAMP(?:\s*\(\d*\))?|-?\d+(?:\.\d+)?|TRUE|FALSE)/i)
  if (dv) {
    let v = dv[1]
    if (/^'.*'$/s.test(v) || /^".*"$/s.test(v)) v = v.slice(1, -1).replace(/''/g, "'").replace(/""/g, '"')
    else if (/^`.*`$/s.test(v)) v = v.slice(1, -1).replace(/``/g, '`')
    col.defaultValue = v
    work = work.replace(dv[0], '')
  }
  col.notNull = /\bNOT\s+NULL\b/i.test(work)
  const cm = work.match(/\bCOMMENT\s+('(?:[^']|'')*')/i)
  if (cm) col.comment = cm[1].slice(1, -1).replace(/''/g, "'")
  return col
}

/** 解析 'a','b' 形式的引号列表 */
const splitQuotedList = (s: string): string[] => {
  const out: string[] = []
  let i = 0
  while (i < s.length) {
    while (i < s.length && /\s|,/.test(s[i])) i++
    if (i >= s.length) break
    const quote = s[i]
    if (quote === '\'' || quote === '"' || quote === '`') {
      const end = scanQuoted(s, i)
      out.push(s.slice(i + 1, end).replace(new RegExp(quote + quote, 'g'), quote))
      i = end + 1
    } else {
      const m = s.slice(i).match(/^[^,]+/)
      if (m) { out.push(m[0].trim()); i += m[0].length } else break
    }
  }
  return out
}

const parseFkAction = (s: string, kind: 'DELETE' | 'UPDATE'): FkAction | undefined => {
  const re = new RegExp(`\\bON\\s+${kind}\\s+(CASCADE|SET\\s+NULL|NO\\s+ACTION|RESTRICT|SET\\s+DEFAULT)`, 'i')
  const m = s.match(re)
  if (!m) return undefined
  return m[1].replace(/\s+/g, ' ').toUpperCase() as FkAction
}

/** 解析单个 CREATE TABLE 语句体 */
const parseOneCreateTable = (sql: string, nameMatch: RegExpExecArray): ParsedTable | null => {
  let i = nameMatch.index + nameMatch[0].length
  // 表名
  let name = ''
  if (sql[i] === '`') {
    const end = scanQuoted(sql, i)
    name = sql.slice(i + 1, end).replace(/``/g, '`')
    i = end + 1
  } else {
    const m = sql.slice(i).match(/^\S+/)
    if (!m) return null
    name = m[0]
    i += m[0].length
  }
  while (i < sql.length && /\s/.test(sql[i])) i++
  if (sql[i] !== '(') return null
  const [body, afterBody] = readParenGroup(sql, i)
  // 表选项：引号安全地截到语句末尾的分号
  let tail = ''
  for (let j = afterBody; j < sql.length && sql[j] !== ';'; j++) {
    const ch = sql[j]
    if (ch === '\'' || ch === '"' || ch === '`') {
      const end = scanQuoted(sql, j)
      tail += sql.slice(j, end + 1)
      j = end
      continue
    }
    tail += ch
  }

  const table: ParsedTable = {
    name,
    columns: [],
    primaryKey: [],
    indexes: [],
    foreignKeys: [],
    comment: '',
    engine: '',
    charset: '',
    collation: '',
  }

  // 表选项
  const em = tail.match(/ENGINE\s*=\s*(\w+)/i)
  if (em) table.engine = em[1]
  const cm = tail.match(/COMMENT\s*=\s*'((?:[^']|'')*)'/i)
  if (cm) table.comment = cm[1].replace(/''/g, "'")
  const csm = tail.match(/(?:DEFAULT\s+)?CHARSET\s*=\s*(\w+)/i) || tail.match(/CHARACTER\s+SET\s*=\s*(\w+)/i)
  if (csm) table.charset = csm[1]
  const com = tail.match(/COLLATE\s*=\s*(\w+)/i)
  if (com) table.collation = com[1]

  // 逐项解析列/约束（顶层逗号切分）
  const items: string[] = []
  let depth = 0
  let cur = ''
  for (let j = 0; j < body.length; j++) {
    const ch = body[j]
    if (ch === '\'' || ch === '"' || ch === '`') {
      const end = scanQuoted(body, j)
      cur += body.slice(j, end + 1)
      j = end
      continue
    }
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      items.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) items.push(cur)

  for (const item of items) {
    const def = item.trim()
    if (!def) continue
    let m: RegExpMatchArray | null
    if ((m = def.match(/^PRIMARY\s+KEY\s*\((.+?)\)(\s+USING\s+\w+)?$/is))) {
      table.primaryKey = parseColumnList(m[1])
      continue
    }
    if ((m = def.match(/^(?:CONSTRAINT\s+(?:`((?:[^`]|``)+)`|(\w+))\s+)?FOREIGN\s+KEY\s*\((.+?)\)\s*REFERENCES\s+(?:`((?:[^`]|``)+)`|(\w+))\s*\((.+?)\)\s*(.*)$/is))) {
      table.foreignKeys.push({
        name: m[1] ? m[1].replace(/``/g, '`') : (m[2] || undefined),
        columns: parseColumnList(m[3]),
        refTable: m[4] ? m[4].replace(/``/g, '`') : m[5],
        refColumns: parseColumnList(m[6]),
        onDelete: parseFkAction(m[7], 'DELETE'),
        onUpdate: parseFkAction(m[7], 'UPDATE'),
      })
      continue
    }
    if ((m = def.match(/^(UNIQUE|FULLTEXT|SPATIAL)?\s*(?:KEY|INDEX)\s+(?:`((?:[^`]|``)+)`|(\w+))\s*\((.+?)\)(\s+USING\s+\w+)?$/is))) {
      const isUnique = (m[1] || '').toUpperCase() === 'UNIQUE'
      const idxName = m[2] ? m[2].replace(/``/g, '`') : m[3]
      if (idxName === 'PRIMARY') continue
      table.indexes.push({
        id: genId('idx'),
        name: idxName,
        columns: parseColumnList(m[4]),
        unique: isUnique,
      })
      continue
    }
    if (/^(CHECK|CONSTRAINT)\b/i.test(def)) continue
    // 普通列定义
    const colMatch = def.match(/^(?:`((?:[^`]|``)+)`|(\w+))\s+(.+)$/s)
    if (colMatch) {
      const col = parseColumnDefinition(
        colMatch[1] ? colMatch[1].replace(/``/g, '`') : colMatch[2],
        colMatch[3]
      )
      if (table.primaryKey.includes(col.name)) col.isPrimaryKey = true
      table.columns.push(col)
    }
  }
  // 外键自动生成的同名索引不属于模型（MySQL 自行维护）
  table.indexes = table.indexes.filter(ix => !table.foreignKeys.some(fk => fk.name === ix.name))
  return table
}

/**
 * 从 SQL 文本中解析全部 CREATE TABLE（可容忍 mysqldump 输出中的其他语句）。
 * 同时解析 `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY` 追加的外键（本工具导出的 SQL 即该格式）。
 * 返回 null 表示没有可解析的建表语句。
 */
export const parseCreateTables = (sql: string): ParsedTable[] | null => {
  const createRe = /\bCREATE\s+(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/gi
  const tables: ParsedTable[] = []
  let m: RegExpExecArray | null
  while ((m = createRe.exec(sql)) !== null) {
    const parsed = parseOneCreateTable(sql, m)
    if (parsed && parsed.columns.length > 0) tables.push(parsed)
  }
  // ALTER TABLE ... ADD [CONSTRAINT x] FOREIGN KEY ... REFERENCES ...
  const fkRe = /\bALTER\s+TABLE\s+(?:`((?:[^`]|``)+)`|(\w+))\s+ADD\s+(?:CONSTRAINT\s+(?:`((?:[^`]|``)+)`|(\w+))\s+)?FOREIGN\s+KEY\s*\((.+?)\)\s+REFERENCES\s+(?:`((?:[^`]|``)+)`|(\w+))\s*\((.+?)\)([^;]*);?/gi
  while ((m = fkRe.exec(sql)) !== null) {
    const tableName = m[1] ? m[1].replace(/``/g, '`') : m[2]
    const target = tables.find(t => t.name === tableName)
    if (!target) continue
    target.foreignKeys.push({
      name: m[3] ? m[3].replace(/``/g, '`') : (m[4] || undefined),
      columns: parseColumnList(m[5]),
      refTable: m[6] ? m[6].replace(/``/g, '`') : m[7],
      refColumns: parseColumnList(m[8]),
      onDelete: parseFkAction(m[9], 'DELETE'),
      onUpdate: parseFkAction(m[9], 'UPDATE'),
    })
  }
  return tables.length > 0 ? tables : null
}

// ---------------------------------------------------------------------------
// ParsedTable → 模型文档（导入共用）
// ---------------------------------------------------------------------------

/** 新建空白列（供模型表编辑器新增字段用） */
export const createEmptyColumn = (seq: number): ModelColumn => ({
  id: genId('col'),
  name: `col_${seq}`,
  type: 'varchar',
  length: '255',
  decimal: '',
  enumValues: [],
  notNull: false,
  autoIncrement: false,
  unsigned: false,
  zeroFill: false,
  defaultValue: '',
  comment: '',
  isPrimaryKey: false,
})

/** 估算表在画布上的高度（与 ModelCanvas 绘制规格一致：表头高 = 行高） */
export const estimateTableHeight = (columnCount: number): number => HEADER_H_ESTIMATE + columnCount * ROW_H_ESTIMATE + 2

/**
 * 网格自动排布：从 startIdx 的表继续排（startX/startY 为该表理想起点）。
 * colWidth 为列间距（表宽随之变化：画布开启注释/值约束列时表更宽，需一并传大）。
 */
export const layoutModelTables = (
  tables: ModelTable[],
  startX = 40,
  startY = 40,
  options: { perRow?: number; colWidth?: number } = {},
): void => {
  const { perRow = 3, colWidth = 320 } = options
  const rowGap = 60
  let x = startX
  let y = startY
  let rowMaxHeight = 0
  let placed = 0
  for (const t of tables) {
    t.x = x
    t.y = y
    rowMaxHeight = Math.max(rowMaxHeight, estimateTableHeight(t.columns.length))
    placed++
    if (placed % perRow === 0) {
      x = startX
      y += rowMaxHeight + rowGap
      rowMaxHeight = 0
    } else {
      x += colWidth
    }
  }
}

export interface ParseToModelResult {
  tables: ModelTable[]
  relations: ModelRelation[]
  /** 引用了文档外表而被丢弃的外键数量 */
  droppedFks: number
  /** 跳过的（未生成 FK）原因说明，用于提示 */
  notes: string[]
}

/** 解析 SQL → 模型表 + 关系（自动排布） */
export const parseSqlToModel = (sql: string): ParseToModelResult | null => {
  const parsed = parseCreateTables(sql)
  if (!parsed) return null
  const tables: ModelTable[] = parsed.map(p => ({
    id: genId('tbl'),
    name: p.name,
    comment: p.comment,
    engine: p.engine || 'InnoDB',
    charset: p.charset,
    collation: p.collation,
    x: 0,
    y: 0,
    columns: p.columns.map(c => ({ ...c, id: genId('col') })),
    indexes: p.indexes.map(idx => ({ ...idx, id: genId('idx') })),
  }))
  // 主键标记与顺序（按 DDL 中 PRIMARY KEY 的顺序）
  parsed.forEach((p, i) => {
    const model = tables[i]
    for (const col of model.columns) {
      const order = p.primaryKey.indexOf(col.name)
      col.isPrimaryKey = order !== -1
      col.primaryKeyOrder = order !== -1 ? order + 1 : undefined
    }
  })
  // 外键关系（只保留文档内的表间关系）
  const relations: ModelRelation[] = []
  let droppedFks = 0
  const notes: string[] = []
  parsed.forEach((p, i) => {
    for (const fk of p.foreignKeys) {
      const target = tables.findIndex(t => t.name === fk.refTable)
      if (target === -1) {
        droppedFks++
        continue
      }
      relations.push({
        id: genId('rel'),
        name: fk.name,
        fromTableId: tables[i].id,
        fromColumns: fk.columns,
        toTableId: tables[target].id,
        toColumns: fk.refColumns,
        onDelete: fk.onDelete,
        onUpdate: fk.onUpdate,
      })
    }
  })
  if (droppedFks > 0) notes.push(`有 ${droppedFks} 个外键引用了未包含在本次导入中的表，已忽略`)
  return { tables, relations, droppedFks, notes }
}

// ---------------------------------------------------------------------------
// 模型 vs 现有表 差异（同步到数据库）
// ---------------------------------------------------------------------------

/** 列签名：用于"是否需要 MODIFY"的判定（不含列名与主键标记） */
const columnSignature = (c: ModelColumn): string =>
  JSON.stringify([
    c.type, c.length, c.decimal, c.enumValues, c.notNull, c.autoIncrement,
    c.unsigned, c.zeroFill, c.defaultValue, c.comment, !!c.onUpdateCurrentTimestamp,
    c.charset, c.collation,
  ])

export interface TableDiffResult {
  statements: string[]
  /** 含删列/删索引等破坏性操作 */
  destructive: boolean
}

/** 对比模型表与现有表结构，生成 ALTER 语句（不含外键，外键由同步流程统一处理） */
export const diffTableForSync = (model: ModelTable, existing: ParsedTable): TableDiffResult => {
  const statements: string[] = []
  let destructive = false
  const tableName = escapeIdentifier(model.name)
  const existingByName = new Map(existing.columns.map(c => [c.name, c]))
  const modelNames = new Set(model.columns.map(c => c.name))

  // 主键变化：先 DROP PRIMARY KEY（删主键列时也必须先执行）
  const modelPk = primaryKeyNames(model.columns)
  const pkChanged = JSON.stringify(modelPk) !== JSON.stringify(existing.primaryKey)
  if (pkChanged && existing.primaryKey.length > 0) {
    statements.push(`ALTER TABLE ${tableName} DROP PRIMARY KEY;`)
  }

  // 新增列（带位置：FIRST / AFTER 上一保留列）
  model.columns.forEach((col, idx) => {
    if (!existingByName.has(col.name)) {
      let pos = ''
      if (idx === 0) pos = ' FIRST'
      else {
        for (let k = idx - 1; k >= 0; k--) {
          if (existingByName.has(model.columns[k].name)) {
            pos = ` AFTER ${escapeIdentifier(model.columns[k].name)}`
            break
          }
        }
      }
      statements.push(`ALTER TABLE ${tableName} ADD COLUMN ${buildColumnDefinition(col)}${pos};`)
    }
  })

  // 修改列
  for (const col of model.columns) {
    const ex = existingByName.get(col.name)
    if (ex && columnSignature(col) !== columnSignature(ex)) {
      statements.push(`ALTER TABLE ${tableName} MODIFY COLUMN ${buildColumnDefinition(col)};`)
    }
  }

  // 删除列
  for (const ex of existing.columns) {
    if (!modelNames.has(ex.name)) {
      statements.push(`ALTER TABLE ${tableName} DROP COLUMN ${escapeIdentifier(ex.name)};`)
      destructive = true
    }
  }

  if (pkChanged && modelPk.length > 0) {
    statements.push(`ALTER TABLE ${tableName} ADD PRIMARY KEY (${modelPk.map(escapeIdentifier).join(', ')});`)
  }

  // 索引对比（按名称）
  const exIdxByName = new Map(existing.indexes.map(ix => [ix.name, ix]))
  const modelIdxNames = new Set(model.indexes.map(ix => ix.name))
  for (const idx of model.indexes) {
    if (!idx.columns.length) continue
    const ex = exIdxByName.get(idx.name)
    const def = `${idx.unique ? 'UNIQUE ' : ''}(${idx.columns.join(',')})`
    const exDef = ex ? `${ex.unique ? 'UNIQUE ' : ''}(${ex.columns.join(',')})` : ''
    if (!ex || def !== exDef) {
      if (ex) statements.push(`ALTER TABLE ${tableName} DROP INDEX ${escapeIdentifier(idx.name)};`)
      const idxName = idx.name || `idx_${idx.columns.join('_')}`
      statements.push(`ALTER TABLE ${tableName} ADD ${idx.unique ? 'UNIQUE ' : ''}INDEX ${escapeIdentifier(idxName)} (${idx.columns.map(escapeIdentifier).join(', ')});`)
    }
  }
  for (const ex of existing.indexes) {
    if (!modelIdxNames.has(ex.name)) {
      // 外键自动生成的同名索引跳过：删除它会导致外键失效
      if (existing.foreignKeys.some(fk => fk.name === ex.name)) continue
      statements.push(`ALTER TABLE ${tableName} DROP INDEX ${escapeIdentifier(ex.name)};`)
    }
  }

  return { statements, destructive }
}

/** 判断模型外键是否已存在于解析出的现有表结构中（按列与引用匹配，忽略约束名） */
export const relationExistsInParsed = (rel: ModelRelation, toTableName: string, existing: ParsedTable): boolean => {
  return existing.foreignKeys.some(fk =>
    JSON.stringify(fk.columns) === JSON.stringify(rel.fromColumns) &&
    fk.refTable === toTableName &&
    JSON.stringify(fk.refColumns) === JSON.stringify(rel.toColumns)
  )
}

/** 生成模型外键的 ALTER 语句（同步用，直接给表名） */
export const generateRelationSqlByNames = (rel: ModelRelation, fromTableName: string, toTableName: string): string => {
  let sql = `ALTER TABLE ${escapeIdentifier(fromTableName)}\n  ADD CONSTRAINT ${escapeIdentifier(rel.name || `fk_${fromTableName}_${rel.fromColumns.join('_')}`)} FOREIGN KEY (${rel.fromColumns.map(escapeIdentifier).join(', ')}) REFERENCES ${escapeIdentifier(toTableName)} (${rel.toColumns.map(escapeIdentifier).join(', ')})`
  if (rel.onDelete) sql += ` ON DELETE ${rel.onDelete}`
  if (rel.onUpdate) sql += ` ON UPDATE ${rel.onUpdate}`
  return sql + ';'
}
