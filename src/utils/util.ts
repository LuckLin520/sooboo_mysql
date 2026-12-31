/**
 * 将 KB 转换为人类可读的存储单位 (KB, MB, GB, TB)
 * @param {number} kb - 输入的 KB 数值
 * @returns {string} - 格式化后的字符串，例如 "1.5 GB"
 */
export function formatStorageSize(kb: string | number) {
    // 先将字符串转换为数字
    if (typeof kb === 'string') {
        kb = parseFloat(kb);
    }
    if (kb === null || kb === undefined || isNaN(kb)) return '';
    
    // 如果数值很小，直接显示 KB (保留整数)
    if (kb < 1024) {
        return `${Math.round(kb)} KB`;
    }

    // 转换为 MB
    const mb = kb / 1024;
    if (mb < 1024) {
        return `${mb.toFixed(2)} MB`; // 保留两位小数
    }

    // 转换为 GB
    const gb = mb / 1024;
    if (gb < 1024) {
        return `${gb.toFixed(2)} GB`;
    }

    // 转换为 TB
    const tb = gb / 1024;
    return `${tb.toFixed(2)} TB`;
}
/**
 * 从 SQL 语句中提取库名和表名
 * @param {string} sql - 输入的 SQL 语句
 * @returns {Object} - 包含库名和表名的对象，或 null 如果未找到
 */
export function getDbAndTable(sql: string) {
    // 1. 库名分组：(`?[\w]+`?)  -> match[1]
    // 2. 表名分组：(`?[\w]+`?)  -> match[2]
    // 注意：这里去掉了非捕获组 ?:，让库名也能被捕获
    const regex = /\bFROM\s+`?([\w-?]+)`?\.`?([\w-?]+)`?|\bFROM\s+`?([\w]+)`?/i;
    
    const match = regex.exec(sql);
    
    if (match) {
        // 情况 A：匹配到了 库名.表名 (match[1]是库, match[2]是表)
        if (match[1]) {
            return {
                db: match[1],
                table: match[2]
            };
        } 
        // 情况 B：匹配到了 仅表名 (match[3]是表)
        else {
            return {
                db: null, // 或者返回 '未知库'
                table: match[3]
            };
        }
    }
    return null;
}

/**
 * 剥离 SQL 注释（--、#、多行块注释），保留字符串字面量（' "）与反引号标识符内的内容。
 * 用状态机逐字符扫描，避免误伤字符串/标识符内的 -- # 或块注释符号。
 * 用于类型判断、日志记录等只关注实际执行 SQL 的场景。
 */
export function stripSqlComments(sql: string): string {
  let result = ''
  let i = 0
  const len = sql.length
  // 当前所在的引号上下文：null=普通，'=字符串，`=标识符，"=字符串
  let quote: string | null = null
  while (i < len) {
    const ch = sql[i]
    if (quote) {
      result += ch
      // 字符串内反斜杠转义下一字符（反引号标识符不支持 \ 转义，\ 是字面量）
      if (ch === '\\' && quote !== '`' && i + 1 < len) {
        result += sql[i + 1]
        i += 2
        continue
      }
      if (ch === quote) {
        // 重复引号（'' / `` / ""）为转义，仍留在引号内
        if (sql[i + 1] === quote) {
          result += sql[i + 1]
          i += 2
          continue
        }
        quote = null
      }
      i++
      continue
    }
    // 单/双引号、反引号进入对应上下文
    if (ch === "'" || ch === '`' || ch === '"') {
      quote = ch
      result += ch
      i++
      continue
    }
    // -- 单行注释：MySQL 要求 -- 后跟空白或行尾才算注释（--5 是减法）
    if (ch === '-' && sql[i + 1] === '-') {
      const after = sql[i + 2]
      if (after === undefined || after === ' ' || after === '\t' || after === '\n' || after === '\r') {
        let j = i + 2
        while (j < len && sql[j] !== '\n') j++
        i = j
        continue
      }
      result += ch
      i++
      continue
    }
    // # 单行注释
    if (ch === '#') {
      let j = i + 1
      while (j < len && sql[j] !== '\n') j++
      i = j
      continue
    }
    // 块注释
    if (ch === '/' && sql[i + 1] === '*') {
      let j = i + 2
      while (j < len && !(sql[j] === '*' && sql[j + 1] === '/')) j++
      i = j < len ? j + 2 : len
      continue
    }
    result += ch
    i++
  }
  // 移除注释行留下的纯空白行，清理行尾空白
  return result
    .split('\n')
    .map(line => line.trimEnd())
    .filter(line => line.length > 0)
    .join('\n')
    .trim()
}

/**
 * 时间格式化
 */
import dayjs from 'dayjs'
export function formatTime(date: dayjs.ConfigType, format: string = 'YYYY-MM-DD HH:mm:ss') {
    if (!date) return ''
    return dayjs(date).format(format)
}
