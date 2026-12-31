import { ColumnMeta, escapeSqlValueForColumn } from '@/utils/cellEditUtils'

/**
 * 从 SHOW CREATE TABLE 的输出中抽取指定列的 ADD COLUMN 语句。
 * SHOW CREATE TABLE 输出每行一个列定义,形如:
 *   `field` <type> [NOT NULL] [DEFAULT ...] [AUTO_INCREMENT] [COMMENT '...']
 * 末尾列没有逗号,中间列有逗号。
 */
export function extractAddColumnSql(
  database: string,
  table: string,
  field: string,
  createTableSql: string,
): string {
  const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 匹配以 `field` 开头的列定义行
  const re = new RegExp(`^\\s*\`${escapedField}\`\\s+(.+?)$`, 'm')
  const m = createTableSql.match(re)
  if (!m) {
    throw new Error(`未在 DDL 中找到列 \`${field}\` 的定义`)
  }
  // 去除末尾可能的逗号
  const colDef = m[1].trim().replace(/,\s*$/, '')
  return `ALTER TABLE \`${database}\`.\`${table}\`\n  ADD COLUMN \`${field}\` ${colDef};`
}

/**
 * 根据当前行数据生成 INSERT 语句。
 *  - undefined 值视为"未填",跳过(让 DB 用默认值或 NULL)
 *  - 内部使用 `_SOOBOO_*` 字段跳过
 *  - columnMetaMap 用于按列类型做转义（如 BIT 列生成位串 b'...'）
 */
export function generateInsertRowSql(
  database: string,
  table: string,
  row: Record<string, unknown>,
  columnFields: string[],
  columnMetaMap: Record<string, ColumnMeta>,
): string {
  const colNames: string[] = []
  const values: string[] = []
  for (const field of columnFields) {
    if (field.startsWith('_')) continue
    const v = row?.[field]
    if (v === undefined) continue
    colNames.push(`\`${field}\``)
    values.push(escapeSqlValueForColumn(v, columnMetaMap[field]))
  }
  if (colNames.length === 0) {
    return `-- 本行没有可生成 INSERT 的字段\n-- INSERT INTO \`${database}\`.\`${table}\` (...) VALUES (...);`
  }
  return `INSERT INTO \`${database}\`.\`${table}\` (${colNames.join(', ')})\nVALUES (${values.join(', ')});`
}
