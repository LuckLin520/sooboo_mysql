// 复刻 SqlEditor 的判断逻辑，验证 SELECT * 各种变体能否被识别为可编辑
const isSelectAllRe = /^SELECT\s+(?:\*|`?\w+`?\.\*)\s+FROM\b/i
function getDbAndTable(sql) {
  const regex = /\bFROM\s+`?([\w-?]+)`?\.`?([\w-?]+)`?|\bFROM\s+`?([\w]+)`?/i
  const match = regex.exec(sql)
  if (match) {
    if (match[1]) return { db: match[1], table: match[2] }
    else return { db: null, table: match[3] }
  }
  return null
}
function stripSqlComments(sql) {
  let result = '', i = 0, len = sql.length, quote = null
  while (i < len) {
    const ch = sql[i]
    if (quote) {
      result += ch
      if (ch === '\\' && quote !== '`' && i + 1 < len) { result += sql[i + 1]; i += 2; continue }
      if (ch === quote) { if (sql[i + 1] === quote) { result += sql[i + 1]; i += 2; continue } quote = null }
      i++; continue
    }
    if (ch === "'" || ch === '`' || ch === '"') { quote = ch; result += ch; i++; continue }
    if (ch === '-' && sql[i + 1] === '-') {
      const after = sql[i + 2]
      if (after === undefined || after === ' ' || after === '\t' || after === '\n' || after === '\r') {
        let j = i + 2; while (j < len && sql[j] !== '\n') j++; i = j; continue
      }
      result += ch; i++; continue
    }
    if (ch === '#') { let j = i + 1; while (j < len && sql[j] !== '\n') j++; i = j; continue }
    if (ch === '/' && sql[i + 1] === '*') {
      let j = i + 2; while (j < len && !(sql[j] === '*' && sql[j + 1] === '/')) j++
      i = j < len ? j + 2 : len; continue
    }
    result += ch; i++
  }
  return result.split('\n').map(l => l.trimEnd()).filter(l => l.length > 0).join('\n').trim()
}

const cases = [
  'SELECT * FROM users',
  'SELECT * FROM `users`',
  'SELECT * FROM mydb.users',
  'SELECT * FROM `mydb`.`users`',
  'SELECT * FROM users WHERE id = 1',
  'SELECT * FROM users ORDER BY id',
  'SELECT * FROM users LIMIT 10',
  'SELECT *  FROM users',
  'SELECT *\nFROM users',
  'SELECT t.* FROM users t',
  'select * from users',
  'SELECT * FROM users;',
  '-- 查询\nSELECT * FROM users',
  '/* c */ SELECT * FROM users',
  'SELECT * FROM users u WHERE u.id > 0',
  'SELECT * FROM users AS u',
  'SELECT  *  FROM  users',
  'SELECT *\nFROM\nusers\nWHERE 1',
]

for (const sql of cases) {
  const j = stripSqlComments(sql)
  const isSelect = j.toUpperCase().startsWith('SELECT')
  const isJoin = /\bJOIN\b/i.test(j)
  const isAgg = /(?:COUNT|SUM|AVG|MAX|MIN|GROUP_CONCAT)\s*\(/i.test(j)
  const isSelAll = isSelect && isSelectAllRe.test(j)
  const obj = getDbAndTable(j)
  const needCols = !!(obj?.table) && !isJoin && !isAgg && isSelAll
  console.log(`${needCols ? 'EDIT' : 'NO  '} | sql=${JSON.stringify(sql)} | isSelAll=${isSelAll} obj.table=${obj?.table ?? 'null'} join=${isJoin} agg=${isAgg}`)
}
