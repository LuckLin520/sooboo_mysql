import React, { useState, useEffect, useRef } from 'react'
import { Modal, Radio, Input, Button, InputNumber, Tooltip, Progress } from 'antd'
import { FolderOpenOutlined } from '@ant-design/icons'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'
import { notify } from '@/services/NotifyService'
import { ColumnFilter, SortItem } from './VirtualEditableTable'

interface ExportResultModalProps {
  visible: boolean
  onCancel: () => void
  // 数据来源 / 范围相关
  dataSourceId: string
  database: string
  cleanSql: string                 // 已经清洗过的最后一条 SQL（无 USE，无尾分号）
  isSelect: boolean                // 是否能拼 WHERE/ORDER BY、能拉全量
  hasUserLimit: boolean            // 用户 SQL 是否自带 LIMIT（自带则尊重）
  sorts: SortItem[]
  columnFilters: Record<string, ColumnFilter>
  // 当前页数据 + 字段
  currentPageRows: any[]
  fields: string[]
  totalCount: number
  // SQL 格式所需
  detectedDbName: string | null
  detectedTableName: string | null
}

function buildFilterCondition(field: string, filter: ColumnFilter): string {
  const op = filter.operator
  const escape = (v: string) => `'${String(v).replace(/'/g, "''")}'`
  if (op === 'LIKE%') return `\`${field}\` LIKE ${escape(filter.value + '%')}`
  if (op === '%LIKE') return `\`${field}\` LIKE ${escape('%' + filter.value)}`
  if (op === '%LIKE%') return `\`${field}\` LIKE ${escape('%' + filter.value + '%')}`
  return `\`${field}\` ${op} ${escape(filter.value)}`
}

const ExportResultModal: React.FC<ExportResultModalProps> = (props) => {
  const {
    visible, onCancel,
    dataSourceId, database, cleanSql, isSelect, hasUserLimit,
    sorts, columnFilters,
    currentPageRows, fields, totalCount,
    detectedDbName, detectedTableName,
  } = props

  const [format, setFormat] = useState<'sql' | 'csv' | 'xlsx'>('xlsx')
  const [scope, setScope] = useState<'current' | 'all'>('current')
  const [outputDir, setOutputDir] = useState('')
  const [batchSize, setBatchSize] = useState(1000)
  const [exporting, setExporting] = useState(false)
  const [fileName, setFileName] = useState('')
  // 进度 + 完成态
  const [progress, setProgress] = useState<{ processed: number; total: number } | null>(null)
  const [finished, setFinished] = useState<{ success: boolean; outputPath?: string; rowCount?: number; message?: string } | null>(null)
  // 后台运行：标记当前任务是否已切换到后台。完成时用 Notification 替代弹窗内提示
  const inBackgroundRef = useRef(false)
  // 停止：标记本次任务被用户停止，停止后无论前/后台都不再弹结果
  const abortedRef = useRef(false)

  // 默认文件名：{table}@result_{yyyymmdd_HHmmss}，没有表名则 @result_{stamp}
  const buildDefaultFileName = (): string => {
    const ts = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const stamp = `${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}_${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}`
    const prefix = detectedTableName || ''
    return `${prefix}@result_${stamp}`
  }

  useEffect(() => {
    if (visible) {
      setFormat('xlsx')
      setScope('current')
      setBatchSize(1000)
      setExporting(false)
      setProgress(null)
      setFinished(null)
      setFileName(buildDefaultFileName())
      inBackgroundRef.current = false
      abortedRef.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  // 订阅主进程进度推送
  useEffect(() => {
    if (!visible) return
    const handler = (_e: any, data: { processed: number; total: number; done: boolean }) => {
      setProgress({ processed: data.processed, total: data.total })
    }
    const unsubscribe = window.ipcRenderer.on('exportImport:queryResultProgress', handler)
    return unsubscribe
  }, [visible])

  // SQL 格式必须能识别原表
  const sqlFormatDisabled = !detectedTableName
  useEffect(() => {
    if (sqlFormatDisabled && format === 'sql') setFormat('csv')
  }, [sqlFormatDisabled, format])

  const allScopeDisabled = !isSelect

  const handleSelectDir = async () => {
    const dir = await window.ipcRenderer.invoke('exportImport:selectDirectory')
    if (dir) setOutputDir(dir)
  }

  // 取数据：current 直接用内存里的；all 重新查（去掉 LIMIT/OFFSET）
  const fetchRows = async (): Promise<any[]> => {
    if (scope === 'current') return currentPageRows

    if (database) {
      // USE 前置动作，失败信息已由后续查询/最终结果体现，静默执行
      await dbService.execute(dataSourceId, `USE \`${database}\``, undefined, false)
    }
    const activeFilterEntries = Object.entries(columnFilters).filter(([, fl]) => !fl.disabled)
    const whereClause = activeFilterEntries.length > 0
      ? ' WHERE ' + activeFilterEntries.map(([f, fl]) => buildFilterCondition(f, fl)).join(' AND ')
      : ''
    const orderByClause = sorts.length > 0
      ? ' ORDER BY ' + sorts.map(s => `\`${s.field}\` ${s.order}`).join(', ')
      : ''
    const hasSortFilter = whereClause || orderByClause
    const baseSql = hasSortFilter ? `SELECT * FROM (${cleanSql}) AS _t${whereClause}${orderByClause}` : cleanSql
    // hasUserLimit 时 baseSql 已经包含 LIMIT，按用户意图执行；否则全量拉取
    // dedupCols=true：与结果展示一致，用去重 key 重建行，避免全量导出 JOIN 同名列丢列
    // showMsg=false：失败时不在 dbService 内部弹 toast，由 handleStart catch 统一进 finished 面板
    const rows = await dbService.execute(dataSourceId, baseSql, undefined, false, false, undefined, true)
    return Array.isArray(rows) ? rows : []
  }

  const fileNameBase = (fileName.trim() || buildDefaultFileName()).replace(/[\\/:*?"<>|]/g, '_')

  const handleStart = async () => {
    if (!outputDir) {
      messageService.warning('请选择导出目录')
      return
    }
    if (fields.length === 0) {
      messageService.warning('无字段可导出')
      return
    }
    setExporting(true)
    setFinished(null)
    setProgress({ processed: 0, total: 0 })
    // 重置停止标志（再次导出时复用）
    abortedRef.current = false
    // 任务级闭包：保留本次导出的目录/文件名，避免弹窗复用时被新一次导出覆盖
    const ctxOutputDir = outputDir
    const ctxFileName = `${fileNameBase}.${format}`
    try {
      const rows = await fetchRows()
      if (!rows || rows.length === 0) {
        messageService.warning('无数据可导出')
        setExporting(false)
        setProgress(null)
        return
      }
      setProgress({ processed: 0, total: rows.length })
      if (abortedRef.current) return
      const result = await window.ipcRenderer.invoke('exportImport:exportQueryResult', {
        format,
        outputDir,
        fileName: fileNameBase,
        fields,
        rows,
        batchSize,
        dbName: detectedDbName || database || undefined,
        tableName: detectedTableName || undefined,
      })
      // 已被用户停止：丢弃结果，由 handleAbort 负责 UI
      if (abortedRef.current) return
      // 后台模式：弹窗已关闭，用 Notification 通知结果
      if (inBackgroundRef.current) {
        if (result?.success) {
          notify.success({
            message: '导出完成',
            description: `${ctxFileName} 导出成功`,
            btn: (
              <Button
                size="small"
                type="link"
                onClick={() => window.ipcRenderer.invoke('exportImport:openDirectory', ctxOutputDir)}
              >
                打开导出目录
              </Button>
            ),
            duration: 0,
          })
        } else {
          notify.error({
            message: '导出失败',
            description: `${ctxFileName}：${result?.message || '未知错误'}`,
            duration: 0,
          })
        }
        return
      }
      if (result?.success) {
        setProgress({ processed: rows.length, total: rows.length })
        setFinished({ success: true, outputPath: result.outputPath, rowCount: rows.length })
      } else {
        setFinished({ success: false, message: result?.message || '未知错误' })
      }
    } catch (e: any) {
      if (abortedRef.current) return
      if (inBackgroundRef.current) {
        notify.error({
          message: '导出失败',
          description: `${ctxFileName}：${e.message}`,
          duration: 0,
        })
        return
      }
      setFinished({ success: false, message: e.message })
    } finally {
      if (!inBackgroundRef.current) {
        setExporting(false)
      }
    }
  }

  // 后台运行：标记后台并关闭弹窗，导出任务继续在主进程执行
  const handleRunInBackground = () => {
    inBackgroundRef.current = true
    onCancel()
  }

  // 停止导出：通知主进程中止循环，并立即把弹窗切回非导出态（不关闭）
  const handleAbort = () => {
    abortedRef.current = true
    try { window.ipcRenderer.send('exportImport:abortQueryResult') } catch {}
    setExporting(false)
    setProgress(null)
    setFinished({ success: false, message: '已停止' })
  }

  const handleOpenDir = () => {
    if (finished?.outputPath) {
      window.ipcRenderer.invoke('exportImport:openDirectory', outputDir)
    }
  }

  const percent = progress && progress.total > 0
    ? Math.floor((progress.processed / progress.total) * 100)
    : 0
  const progressStatus: 'active' | 'success' | 'exception' = finished
    ? (finished.success ? 'success' : 'exception')
    : 'active'

  return (
    <Modal
      title="结果导出"
      open={visible}
      onCancel={onCancel}
      width={520}
      mask={{ closable: !exporting }}
      closable={!exporting}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {exporting && (
            <Button danger onClick={handleAbort}>
              停止
            </Button>
          )}
          <Button onClick={exporting ? handleRunInBackground : onCancel}>
            {exporting ? '后台运行' : (finished ? '关闭' : '取消')}
          </Button>
          <Button
            type="primary"
            onClick={handleStart}
            loading={exporting}
            disabled={exporting}
          >
            {finished ? '再次导出' : '开始导出'}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <div style={{ marginBottom: 6, color: '#666' }}>导出格式</div>
          <Radio.Group
            value={format}
            onChange={e => setFormat(e.target.value)}
            disabled={exporting}
          >
            <Radio value="xlsx">XLSX</Radio>
            <Radio value="csv">CSV</Radio>
            <Tooltip title={sqlFormatDisabled ? '非完整表数据，无法生成 INSERT 语句' : ''}>
              <Radio value="sql" disabled={sqlFormatDisabled || exporting}>SQL</Radio>
            </Tooltip>
          </Radio.Group>
        </div>

        <div>
          <div style={{ marginBottom: 6, color: '#666' }}>导出范围</div>
          <Radio.Group
            value={scope}
            onChange={e => setScope(e.target.value)}
            disabled={exporting}
          >
            <Radio value="current">
              当前页（{currentPageRows.length} 行）
            </Radio>
            <Tooltip title={allScopeDisabled ? '非 SELECT 语句无法重新执行获取全量' : ''}>
              <Radio value="all" disabled={allScopeDisabled || exporting}>
                全部结果{totalCount ? `（${totalCount} 行${hasUserLimit ? '，遵守 SQL 自带 LIMIT' : ''}）` : ''}
              </Radio>
            </Tooltip>
          </Radio.Group>
        </div>

        <div>
          <div style={{ marginBottom: 6, color: '#666' }}>导出目录</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Input
              value={outputDir}
              onChange={e => setOutputDir(e.target.value)}
              placeholder="选择导出目录"
              disabled={exporting}
            />
            <Button icon={<FolderOpenOutlined />} onClick={handleSelectDir} disabled={exporting} />
          </div>
        </div>

        <div>
          <div style={{ marginBottom: 6, color: '#666' }}>
            文件名
          </div>
          <Input
            value={fileName}
            onChange={e => setFileName(e.target.value)}
            placeholder={buildDefaultFileName()}
            disabled={exporting}
          />
        </div>

        <div>
          <div style={{ marginBottom: 6, color: '#666' }}>
            分批写入大小
          </div>
          <InputNumber
            min={100}
            max={100000}
            step={500}
            value={batchSize}
            onChange={v => setBatchSize(Number(v) || 1000)}
            style={{ width: 160 }}
            disabled={exporting}
          />
        </div>

        {(progress || finished) && (
          <div style={{ borderTop: '1px solid #f0f0f0', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: '#666' }}>
              <span>
                {finished
                  ? (finished.success ? '导出完成' : '导出失败')
                  : (progress && progress.total > 0
                    ? `导出中... ${progress.processed} / ${progress.total}`
                    : '准备数据中...')}
              </span>
              {finished?.success && (
                <span style={{ color: '#999', fontSize: 12 }}>{finished.rowCount} 行</span>
              )}
            </div>
            <Progress
              percent={finished?.success ? 100 : percent}
              status={progressStatus}
              size="small"
            />
            {finished?.success && (
              <div>
                <Button
                  size="small"
                  icon={<FolderOpenOutlined />}
                  onClick={handleOpenDir}
                >
                  打开导出目录
                </Button>
              </div>
            )}
            {finished && !finished.success && (
              <div style={{ color: '#ff4d4f', fontSize: 12 }}>{finished.message}</div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}

export default ExportResultModal
