import React, { useState, useRef, useEffect, useCallback } from 'react'
import { Spin } from 'antd'
import dbService from '@/services/MysqlService'
import { getConnectionById } from '@/utils/connectionLookup'

interface CommandLineProps {
  dataSourceId: string
  databaseName?: string
}

interface HistoryLine {
  type: 'input' | 'output' | 'error' | 'info'
  content: string
}

const THEME_COLOR = '#569cd6'
const INPUT_ROWS = 4
const LINE_HEIGHT = 21 // 14px font * 1.5 line-height

const CommandLine: React.FC<CommandLineProps> = ({ dataSourceId, databaseName }) => {
  const [history, setHistory] = useState<HistoryLine[]>([])
  const [currentInput, setCurrentInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [currentDb, setCurrentDb] = useState(databaseName || '')
  const scrollRef = useRef<HTMLDivElement>(null)
  const commandHistoryRef = useRef<string[]>([])
  const historyIndexRef = useRef<number>(-1)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    let cancelled = false
    // 本地/云端连接都可能打开命令行，统一按 id 查找
    const conn = getConnectionById(dataSourceId)
    const name = conn?.name || dataSourceId
    const initLines: HistoryLine[] = [
      { type: 'info', content: `Welcome to the MySQL command line.` },
      { type: 'info', content: `Connection: ${name}` },
    ]
    setHistory(initLines)
    if (!databaseName) return
    // 带库名打开时真正对底层连接执行一次 USE（主进程会记为会话库），
    // 否后续 show tables 等命令报 "No database selected"
    ;(async () => {
      try {
        // 连接配置（本地/云端）与建池统一交给 ensureDataSource
        await dbService.ensureDataSource(dataSourceId)
        await dbService.execute(dataSourceId, `USE \`${databaseName}\``, undefined, false)
        if (!cancelled) {
          setHistory(prev => [...prev, { type: 'output', content: `Database changed` }])
        }
      } catch (error: any) {
        if (!cancelled) {
          setCurrentDb('')
          setHistory(prev => [...prev, { type: 'error', content: `ERROR: ${error?.message || String(error)}` }])
        }
      }
    })()
    return () => { cancelled = true }
  }, [dataSourceId, databaseName])

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [history, loading])

  const executeCommand = useCallback(async (sql: string) => {
    const trimmed = sql.replace(/;\s*$/, '').trim()
    if (!trimmed) return

    commandHistoryRef.current.push(trimmed)
    historyIndexRef.current = -1

    const prompt = currentDb ? `mysql [${currentDb}]> ` : 'mysql> '
    setHistory(prev => [...prev, { type: 'input', content: `${prompt}${trimmed}` }])

    // Handle USE database — support backtick-quoted names and names with hyphens
    const useMatch = trimmed.match(/^USE\s+(.+)$/i)
    if (useMatch) {
      let db = useMatch[1].trim()
      // Strip surrounding backticks
      if (db.startsWith('`') && db.endsWith('`')) {
        db = db.slice(1, -1)
      }
      setLoading(true)
      try {
        await dbService.execute(dataSourceId, `USE \`${db}\``, undefined, false)
        setCurrentDb(db)
        setHistory(prev => [...prev, { type: 'output', content: 'Database changed' }])
      } catch (error: any) {
        setHistory(prev => [...prev, { type: 'error', content: `ERROR: ${error?.message || String(error)}` }])
      } finally {
        setLoading(false)
      }
      return
    }

    setLoading(true)

    try {
      const result = await dbService.execute(dataSourceId, trimmed, undefined, false, true)

      if (Array.isArray(result)) {
        if (result.length === 0) {
          setHistory(prev => [...prev, { type: 'output', content: 'Empty set' }])
        } else {
          // Format as table
          const keys = Object.keys(result[0]).filter(k => k !== '_SOOBOO_INDEX_KEY')
          // Calculate column widths
          const colWidths = keys.map(k => {
            const headerLen = k.length
            const maxDataLen = result.reduce((max: number, row: any) => {
              return Math.max(max, String(row[k] ?? 'NULL').length)
            }, 0)
            return Math.max(headerLen, maxDataLen)
          })
          // Header
          const header = keys.map((k, i) => k.padEnd(colWidths[i])).join('  ')
          // Separator
          const separator = colWidths.map(w => '-'.repeat(w)).join('  ')
          // Rows
          const rows = result.map((row: any) =>
            keys.map((k, i) => String(row[k] ?? 'NULL').padEnd(colWidths[i])).join('  ')
          ).join('\n')

          setHistory(prev => [...prev, { type: 'output', content: `${header}\n${separator}\n${rows}` }])
          setHistory(prev => [...prev, { type: 'info', content: `${result.length} row(s) in set` }])
        }
      } else if (result && typeof result === 'object') {
        const affected = result.affectedRows || 0
        const info = result.info || ''
        let msg = `Query OK, ${affected} row(s) affected`
        if (info) msg += `, ${info}`
        setHistory(prev => [...prev, { type: 'output', content: msg }])
      } else {
        setHistory(prev => [...prev, { type: 'output', content: 'Query OK' }])
      }
    } catch (error: any) {
      setHistory(prev => [...prev, { type: 'error', content: `ERROR: ${error?.message || String(error)}` }])
    } finally {
      setLoading(false)
    }
  }, [dataSourceId, currentDb])

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (loading) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      const sql = currentInput
      setCurrentInput('')
      executeCommand(sql)
    } else if (e.key === 'ArrowUp' && (currentInput === '' || historyIndexRef.current >= 0)) {
      // 输入为空时开始浏览历史；已在浏览（index>=0）时继续向上翻，不被“输入非空”挡住
      e.preventDefault()
      if (commandHistoryRef.current.length > 0) {
        const newIndex = historyIndexRef.current + 1
        if (newIndex < commandHistoryRef.current.length) {
          historyIndexRef.current = newIndex
          setCurrentInput(commandHistoryRef.current[commandHistoryRef.current.length - 1 - newIndex])
        }
      }
    } else if (e.key === 'ArrowDown' && (currentInput === '' || historyIndexRef.current >= 0)) {
      // 同理：浏览历史过程中允许继续向下翻，翻过最新一条后回到空输入
      e.preventDefault()
      if (historyIndexRef.current > 0) {
        const newIndex = historyIndexRef.current - 1
        historyIndexRef.current = newIndex
        setCurrentInput(commandHistoryRef.current[commandHistoryRef.current.length - 1 - newIndex])
      } else {
        historyIndexRef.current = -1
        setCurrentInput('')
      }
    }
  }, [currentInput, executeCommand, loading])

  const prompt = currentDb ? `mysql [${currentDb}]> ` : 'mysql> '

  const renderHistoryLine = (line: HistoryLine, index: number) => {
    if (line.type === 'input') {
      const match = line.content.match(/^(mysql(?:\s+\[[^\]]*\])?>\s)(.*)$/s)
      if (match) {
        return (
          <div key={index} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', lineHeight: '1.5' }}>
            <span style={{ color: THEME_COLOR }}>{match[1]}</span>
            <span style={{ color: '#d4d4d4' }}>{match[2]}</span>
          </div>
        )
      }
    }
    return (
      <div key={index} style={{
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
        color: line.type === 'error' ? '#f48771' :
          line.type === 'info' ? '#608b4e' : '#d4d4d4',
        lineHeight: '1.5',
      }}>
        {line.content}
      </div>
    )
  }

  return (
    <div
      onClick={() => inputRef.current?.focus()}
      style={{
        height: '100%',
        backgroundColor: '#1e1e1e',
        color: '#d4d4d4',
        fontFamily: "'Consolas', 'Monaco', 'Courier New', monospace",
        fontSize: '14px',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Scrollable history area */}
      <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: '8px 12px' }}>
        {history.map((line, i) => renderHistoryLine(line, i))}
        {loading && (
          <div style={{ color: '#608b4e', lineHeight: '1.5' }}>
            <Spin size="small" /> executing...
          </div>
        )}
      </div>
      {/* Fixed input area at bottom — 始终挂载,避免卸载/重挂导致的高度抖动与失焦;
          loading 时降透明度作视觉提示,执行由 handleKeyDown 中 loading 拦截 */}
      <div style={{
        height: INPUT_ROWS * LINE_HEIGHT,
        padding: '8px 12px',
        borderTop: '1px solid #333',
        backgroundColor: '#1e1e1e',
        display: 'flex',
        position: 'relative',
        opacity: loading ? 0.5 : 1,
      }}>
        <span style={{ color: THEME_COLOR}}>{prompt}</span>
        <textarea
          ref={inputRef}
          value={currentInput}
          onChange={(e) => setCurrentInput(e.target.value)}
          onKeyDown={handleKeyDown}
          style={{
            flex: 1,
            background: 'transparent',
            border: 'none',
            outline: 'none',
            color: '#d4d4d4',
            fontFamily: 'inherit',
            fontSize: 'inherit',
            padding: 0,
            caretColor: '#d4d4d4',
            resize: 'none',
          }}
        />
        <span
          style={{
            position: 'absolute',
            right: 12,
            bottom: 6,
            fontSize: 11,
            color: '#d4d4d4',
            opacity: 0.35,
            pointerEvents: 'none',
            userSelect: 'none',
            fontFamily: 'inherit',
          }}
        >
          Enter执行/Shift+Enter换行
        </span>
      </div>
    </div>
  )
}

export default CommandLine
