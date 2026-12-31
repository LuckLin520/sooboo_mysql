export interface ColumnMeta {
  Type: string
  Null: string
  Key: string
  Default: any
  Extra: string
}

// ---- 非原始值的可读化 ----
// mysql2 默认行为：JSON 列被解析为 JS 对象/数组；BLOB / BINARY / VARBINARY / BIT / GEOMETRY
// 返回 Buffer。经 Electron IPC 结构化克隆后，渲染进程拿到的是 Uint8Array（旧版本可能为
// { type: 'Buffer', data: number[] }）。直接 String() 会得到 '[object Object]' 或乱码，
// 这里统一转成可读字符串，供单元格 viewer / 编辑器初始值 / 复制 / 变更比较复用。
function isBytesLike(v: unknown): v is Uint8Array | { type: 'Buffer'; data: number[] } {
  if (typeof Uint8Array !== 'undefined' && v instanceof Uint8Array) return true
  if (v && typeof v === 'object' && (v as any).type === 'Buffer' && Array.isArray((v as any).data)) return true
  return false
}

function bytesToHex(v: Uint8Array | { type: 'Buffer'; data: number[] }): string {
  if (v instanceof Uint8Array) {
    let s = ''
    for (let i = 0; i < v.length; i++) s += v[i].toString(16).padStart(2, '0')
    return s
  }
  return (v.data as number[]).map((b) => (b & 0xff).toString(16).padStart(2, '0')).join('')
}

// GEOMETRY 空间类型集合。MySQL 元数据对所有空间列统一记为 'geometry'，
// 这里把显式子类型也一并列出以兼容旧版本/显式声明。
const GEOMETRY_TYPES = new Set([
  'geometry', 'point', 'linestring', 'polygon',
  'multipoint', 'multilinestring', 'multipolygon', 'geometrycollection',
])

export const isGeometryType = (columnType: string): boolean => {
  const baseType = (columnType || '').match(/^(\w+)/)?.[1]?.toLowerCase() || ''
  return GEOMETRY_TYPES.has(baseType)
}

/**
 * 把任意单元格值转成可读字符串。
 *  - null/undefined -> ''
 *  - JSON 对象/数组 -> 紧凑 JSON 文本
 *  - Buffer/Uint8Array -> BIT 列按二进制位展示，其余按 utf8 文本展示
 *  - Date -> 'YYYY-MM-DD HH:mm:ss'（dateStrings:true 下不会进到此分支，兜底用）
 */
export const formatCellValue = (value: any, columnType?: string): string => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) {
    return value.toISOString().replace('T', ' ').replace(/\.\d+Z$/, '')
  }
  if (isBytesLike(value)) {
    const baseType = columnType ? (columnType.match(/^(\w+)/)?.[1]?.toLowerCase() || '') : ''
    if (baseType === 'bit') {
      // BIT(n)：把字节当成大整数，按二进制位输出（去前导 0b）
      const num = BigInt('0x' + (bytesToHex(value) || '0'))
      return num.toString(2)
    }
    // BLOB / BINARY / GEOMETRY 等：二进制内容统一用占位，避免 utf8 解码乱码
    const len = value instanceof Uint8Array ? value.length : (value.data as number[]).length
    if (GEOMETRY_TYPES.has(baseType)) return `[GEOMETRY - ${len} 字节]`
    return `[BLOB - ${len} 字节]`
  }
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

// MySQL 字符串字面量转义：反斜杠必须先于单引号转义。否则 JSON 文本中的反斜杠
// 会在服务端被当作转义符吞掉后续多字节字符（如中文）的首字节，留下孤立 continuation
// byte，写入 JSON 列时报 "Invalid encoding in string"。
const escapeStringLiteral = (s: string): string =>
  `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`

export const escapeSqlValue = (value: any): string => {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (value instanceof Date) {
    return escapeStringLiteral(value.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ''))
  }
  if (isBytesLike(value)) {
    // BLOB / BINARY / BIT 等：MySQL 通用十六进制字面量 0x...
    return `0x${bytesToHex(value)}`
  }
  if (typeof value === 'object') {
    // JSON 对象/数组：序列化为 JSON 文本字面量
    return escapeStringLiteral(JSON.stringify(value))
  }
  return escapeStringLiteral(String(value))
}

/**
 * 按列类型生成 SQL 值字面量。针对特殊类型产出 MySQL 可直接写入的字面量，
 * 其余类型回退到 escapeSqlValue：
 *  - BIT(n)：用户输入的 0/1 串 -> 位串 b'...'；原始 Buffer -> 十六进制 0x..
 *    （字符串 '1' 会被服务端当作字节 0x31 写入 BIT 列，报 Data too long）
 */
export const escapeSqlValueForColumn = (value: any, meta?: ColumnMeta): string => {
  if (value === null || value === undefined) return 'NULL'
  if (meta) {
    const { baseType } = parseColumnType(meta.Type)
    if (baseType === 'bit') {
      if (isBytesLike(value)) return `0x${bytesToHex(value)}`
      if (typeof value === 'number') return `b'${value.toString(2)}'`
      const s = String(value)
      if (/^[01]+$/.test(s)) return `b'${s}'`
      // 兜底：十进制数值转二进制位串
      const n = Number(s)
      if (!isNaN(n) && n >= 0) return `b'${Math.floor(n).toString(2)}'`
      return escapeStringLiteral(s)
    }
    if (isGeometryType(meta.Type)) {
      // GEOMETRY 列：WKT 文本用 ST_GeomFromText，原始 WKB 字节用 ST_GeomFromWKB
      if (isBytesLike(value)) return `ST_GeomFromWKB(0x${bytesToHex(value)})`
      return `ST_GeomFromText(${escapeStringLiteral(String(value))})`
    }
  }
  return escapeSqlValue(value)
}

export const parseColumnType = (typeStr: string): { baseType: string; length?: number; decimal?: number } => {
  const match = typeStr.match(/^(\w+)(?:\((\d+)(?:,(\d+))?\))?/)
  if (!match) return { baseType: typeStr.toLowerCase() }
  return {
    baseType: match[1].toLowerCase(),
    length: match[2] ? parseInt(match[2]) : undefined,
    decimal: match[3] ? parseInt(match[3]) : undefined,
  }
}

export const validateValue = (
  colName: string,
  value: any,
  columnMetaMap: Record<string, ColumnMeta>,
  opts?: { isNewRow?: boolean },
): string | null => {
  const meta = columnMetaMap[colName]
  if (!meta) return null

  const { baseType, length, decimal } = parseColumnType(meta.Type)
  const isAutoIncrement = meta.Extra && meta.Extra.includes('auto_increment')
  // 列是否能在 INSERT 时省略而让 DB 自动填充 —— auto_increment 或有显式默认值
  const hasDefault = meta.Default !== null && meta.Default !== undefined
  const isNull = value === null || value === undefined

  if (isNull) {
    if (meta.Null === 'NO' && !isAutoIncrement) {
      // 新增行 + 列有默认值：NULL 合法（INSERT 时会省略此字段，DB 用默认值）
      if (opts?.isNewRow && hasDefault) return null
      return `列 \`${colName}\` 不允许为空`
    }
    return null
  }

  const strVal = formatCellValue(value, meta.Type)

  const integerTypes = ['tinyint', 'smallint', 'mediumint', 'int', 'integer', 'bigint']
  const floatTypes = ['float', 'double', 'decimal', 'numeric']
  const dateTypes = ['date', 'datetime', 'timestamp', 'time', 'year']

  if (integerTypes.includes(baseType)) {
    if (!/^-?\d+$/.test(strVal)) {
      return `列 \`${colName}\` (${meta.Type}) 需要整数`
    }
    const numVal = BigInt(strVal)
    if (baseType === 'tinyint' && (numVal < -128 || numVal > 127)) {
      return `列 \`${colName}\` (tinyint) 值超出范围 -128~127`
    }
    if (baseType === 'smallint' && (numVal < -32768 || numVal > 32767)) {
      return `列 \`${colName}\` (smallint) 值超出范围 -32768~32767`
    }
    if (baseType === 'mediumint' && (numVal < -8388608 || numVal > 8388607)) {
      return `列 \`${colName}\` (mediumint) 值超出范围`
    }
  }

  if (floatTypes.includes(baseType)) {
    if (!/^-?\d+(\.\d+)?$/.test(strVal)) {
      return `列 \`${colName}\` (${meta.Type}) 需要数值`
    }
    if (baseType === 'decimal' && length !== undefined) {
      const intPartLen = decimal ? length - decimal : length
      const [intPart, decPart = ''] = strVal.replace('-', '').split('.')
      if (intPart.length > intPartLen) {
        return `列 \`${colName}\` (${meta.Type}) 整数部分超出 ${intPartLen} 位`
      }
      if (decimal !== undefined && decPart.length > decimal) {
        return `列 \`${colName}\` (${meta.Type}) 小数部分超出 ${decimal} 位`
      }
    }
  }

  if (dateTypes.includes(baseType)) {
    if (baseType === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(strVal) && !/^\d{8}$/.test(strVal)) {
        return `列 \`${colName}\` (date) 需要日期格式 YYYY-MM-DD`
      }
    }
    if (baseType === 'datetime' || baseType === 'timestamp') {
      if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/.test(strVal) && !/^\d{14}$/.test(strVal)) {
        return `列 \`${colName}\` (${baseType}) 需要日期时间格式 YYYY-MM-DD HH:mm:ss`
      }
    }
    if (baseType === 'time') {
      if (!/^[-]?\d{2}:\d{2}(:\d{2})?$/.test(strVal) && !/^\d+$/.test(strVal)) {
        return `列 \`${colName}\` (time) 需要时间格式 HH:mm:ss`
      }
    }
    if (baseType === 'year') {
      const yearNum = parseInt(strVal)
      if (isNaN(yearNum) || yearNum < 1901 || yearNum > 2155) {
        return `列 \`${colName}\` (year) 需要年份 1901~2155`
      }
    }
  }

  if (baseType === 'enum' || baseType === 'set') {
    const optionsMatch = meta.Type.match(/^(enum|set)\((.*)\)$/i)
    if (optionsMatch) {
      const options = optionsMatch[2].split(',').map(o => o.replace(/^'|'$/g, ''))
      if (baseType === 'enum') {
        if (!options.includes(strVal)) {
          return `列 \`${colName}\` (enum) 值必须是 [${options.join(', ')}] 之一`
        }
      }
      if (baseType === 'set') {
        const parts = strVal.split(',').map(s => s.trim())
        const invalid = parts.filter(p => p && !options.includes(p))
        if (invalid.length > 0) {
          return `列 \`${colName}\` (set) 值必须属于 [${options.join(', ')}]`
        }
      }
    }
  }

  if (baseType === 'bit') {
    if (!/^[01]+$/.test(strVal)) {
      return `列 \`${colName}\` (bit) 需要二进制值 (0/1)`
    }
  }

  if (length !== undefined && !floatTypes.includes(baseType) && !integerTypes.includes(baseType) && !dateTypes.includes(baseType)) {
    if (strVal.length > length) {
      return `列 \`${colName}\` (${meta.Type}) 长度超出 ${length} 字符`
    }
  }

  return null
}

export const generateWhereClause = (
  originalRow: any,
  primaryKeyColumns: string[],
  columnMetaMap?: Record<string, ColumnMeta>,
): string => {
  const pkCols = primaryKeyColumns.length > 0
    ? primaryKeyColumns
    : Object.keys(originalRow).filter(k => !k.startsWith('_'))

  return pkCols.map(col => `\`${col}\` = ${escapeSqlValueForColumn(originalRow[col], columnMetaMap?.[col])}`).join(' AND ')
}
