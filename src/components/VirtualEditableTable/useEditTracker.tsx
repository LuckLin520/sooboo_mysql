import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'
import modalService from '@/services/ModalService'
import { ColumnMeta, escapeSqlValueForColumn, formatCellValue, generateWhereClause, validateValue } from '@/utils/cellEditUtils'

export interface UseEditTrackerOptions {
  dataSourceId: string
  databaseName: string
  tableName: string | null
  data: any[]
  setData: React.Dispatch<React.SetStateAction<any[]>>
  columnFields: string[]
  columnMetaMap: Record<string, ColumnMeta>
  primaryKeyColumns: string[]
  onRefresh?: () => void
}

/**
 * 编辑追踪 hook —— 集中管理：
 *  - 原始数据快照 originalDataMap
 *  - 新增行 addedRowKeys
 *  - 已删除行 deletedRowKeys
 *  - 单元格修改 cellChanges
 *  - 选中行 selectedRowKeys
 * 以及：handleCellSave / handleAddRow / handleDeleteRows / handleSave / handleRefresh
 *
 * 与原 EditableTable 保持完全一致的语义。
 */
export function useEditTracker({
  dataSourceId,
  databaseName,
  tableName,
  data,
  setData,
  columnFields,
  columnMetaMap,
  primaryKeyColumns,
  onRefresh,
}: UseEditTrackerOptions) {
  const [originalDataMap, setOriginalDataMap] = useState<Record<string, any>>({})
  const [addedRowKeys, setAddedRowKeys] = useState<Set<string>>(new Set())
  const [deletedRowKeys, setDeletedRowKeys] = useState<Set<string>>(new Set())
  const [cellChanges, setCellChanges] = useState<Record<string, Record<string, any>>>({})
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(new Set())
  // 外部 data 引用变化（刷新/分页/筛选/排序）的版本号
  // VirtualCell 监听这个值变化以强制清空内部 editValue/error 等编辑状态
  const [dataRevision, setDataRevision] = useState(0)
  // 内部编辑版本号：每次内部 setData 递增。供宿主组件区分「内部编辑导致的 data 变化」
  // 与「外部刷新/翻页/筛选」，避免内部编辑误清单元格选区等交互状态
  const [internalEditVersion, setInternalEditVersion] = useState(0)
  const newRowCounter = useRef(0)
  const isInternalEdit = useRef(false)

  // 外部 data 变化（重新加载/分页/筛选/排序）时重置编辑状态
  // 但当变化由内部 setData 触发（编辑/添加/删除）时，跳过这次重置
  useEffect(() => {
    if (isInternalEdit.current) {
      isInternalEdit.current = false
      return
    }
    const newOriginalDataMap: Record<string, any> = {}
    data.forEach((row: any) => {
      newOriginalDataMap[row._SOOBOO_INDEX_KEY] = { ...row }
    })
    setOriginalDataMap(newOriginalDataMap)
    setAddedRowKeys(new Set())
    setDeletedRowKeys(new Set())
    setCellChanges({})
    setSelectedRowKeys(new Set())
    setDataRevision((v) => v + 1)
    newRowCounter.current = 0
  }, [data])

  // 是否有任何未保存的修改
  const hasChanges = useMemo(() => {
    if (addedRowKeys.size > 0 || deletedRowKeys.size > 0) return true
    return Object.entries(cellChanges).some(([rowKey, changes]) => {
      const originalRow = originalDataMap[rowKey]
      if (!originalRow) return true
      return Object.entries(changes).some(([col, val]) => {
        const originalVal = originalRow[col]
        if (originalVal === val) return false
        if (originalVal === null && val === undefined) return false
        if (originalVal === null || val === null) return true
        return formatCellValue(originalVal) !== formatCellValue(val)
      })
    })
  }, [addedRowKeys, deletedRowKeys, cellChanges, originalDataMap])

  // 单元格保存 —— 改 data + 记录 cellChanges
  const handleCellSave = useCallback((record: any, dataIndex: string, value: any) => {
    const rowKey = record._SOOBOO_INDEX_KEY

    isInternalEdit.current = true
    setInternalEditVersion((v) => v + 1)
    setData((prev) => prev.map((row) => {
      if (row._SOOBOO_INDEX_KEY === rowKey) {
        return { ...row, [dataIndex]: value }
      }
      return row
    }))

    if (!String(rowKey).startsWith('_NEW_')) {
      setCellChanges((prev) => ({
        ...prev,
        [rowKey]: {
          ...(prev[rowKey] || {}),
          [dataIndex]: value,
        },
      }))
    }
  }, [setData])

  // 新增行
  const handleAddRow = useCallback(() => {
    const newRowKey = `_NEW_${newRowCounter.current++}`
    const newRow: any = { _SOOBOO_INDEX_KEY: newRowKey }
    columnFields.forEach((field) => {
      newRow[field] = null
    })
    isInternalEdit.current = true
    setInternalEditVersion((v) => v + 1)
    setData((prev) => [...prev, newRow])
    setAddedRowKeys((prev) => new Set([...prev, newRowKey]))
    return newRowKey
  }, [columnFields, setData])

  // 删除选中行
  const handleDeleteRows = useCallback(() => {
    if (selectedRowKeys.size === 0) return

    const keysToDelete = new Set(selectedRowKeys)
    const newDeletedKeys = new Set(deletedRowKeys)
    const newAddedKeys = new Set(addedRowKeys)

    keysToDelete.forEach((key) => {
      if (newAddedKeys.has(key)) {
        newAddedKeys.delete(key)
      } else {
        newDeletedKeys.add(key)
      }
    })

    setDeletedRowKeys(newDeletedKeys)
    setAddedRowKeys(newAddedKeys)
    isInternalEdit.current = true
    setInternalEditVersion((v) => v + 1)
    setData((prev) => prev.filter((row) => !keysToDelete.has(row._SOOBOO_INDEX_KEY)))
    setSelectedRowKeys(new Set())

    setCellChanges((prev) => {
      const next = { ...prev }
      keysToDelete.forEach((key) => delete next[key])
      return next
    })
  }, [selectedRowKeys, deletedRowKeys, addedRowKeys, setData])

  // 保存到数据库 —— 校验、生成 SQL、确认弹窗、批量执行
  const handleSave = useCallback(() => {
    if (!tableName) return

    interface ValidationError {
      rowLabel: string
      field: string
      value: any
      reason: string
    }
    const errors: ValidationError[] = []

    // 校验已修改的单元格
    Object.entries(cellChanges).forEach(([rowKey, changes]) => {
      if (deletedRowKeys.has(rowKey) || String(rowKey).startsWith('_NEW_')) return
      const originalRow = originalDataMap[rowKey]
      if (!originalRow) return
      const rowLabel = `第 ${Number(rowKey) + 1} 行`
      Object.entries(changes).forEach(([col, val]) => {
        const originalVal = originalRow[col]
        if (originalVal === val) return
        if (originalVal === null && val === undefined) return
        if (!(originalVal === null || val === null)) {
          if (formatCellValue(originalVal) === formatCellValue(val)) return
        }
        const err = validateValue(col, val, columnMetaMap)
        if (err) errors.push({ rowLabel, field: col, value: val, reason: err })
      })
    })

    // 校验新增行
    let newRowIdx = 0
    addedRowKeys.forEach((key) => {
      newRowIdx++
      const row = data.find((r) => r._SOOBOO_INDEX_KEY === key)
      if (!row) return
      const rowLabel = `新增第 ${newRowIdx} 行`
      columnFields.forEach((col) => {
        const err = validateValue(col, row[col], columnMetaMap)
        if (err) errors.push({ rowLabel, field: col, value: row[col], reason: err })
      })
    })

    if (errors.length > 0) {
      const formatValue = (v: any) => {
        if (v === null || v === undefined) return <span style={{ color: '#999' }}>NULL</span>
        const s = formatCellValue(v)
        return s.length > 40 ? s.slice(0, 40) + '…' : s
      }
      const thStyle: React.CSSProperties = {
        padding: '6px 8px',
        textAlign: 'left',
        background: '#fafafa',
        borderBottom: '1px solid #f0f0f0',
        fontWeight: 500,
        fontSize: 12,
        whiteSpace: 'nowrap',
      }
      const tdStyle: React.CSSProperties = {
        padding: '6px 8px',
        borderBottom: '1px solid #f5f5f5',
        fontSize: 12,
        verticalAlign: 'top',
        wordBreak: 'break-all',
      }
      modalService.error({
        title: `数据校验失败（${errors.length} 项）`,
        width: 640,
        content: (
          <div style={{ maxHeight: 380, overflow: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
              <colgroup>
                <col style={{ width: 110 }} />
                <col style={{ width: 140 }} />
                <col style={{ width: 140 }} />
                <col />
              </colgroup>
              <thead>
                <tr>
                  <th style={thStyle}>位置</th>
                  <th style={thStyle}>列</th>
                  <th style={thStyle}>当前值</th>
                  <th style={thStyle}>错误原因</th>
                </tr>
              </thead>
              <tbody>
                {errors.map((e, i) => (
                  <tr key={i}>
                    <td style={tdStyle}>{e.rowLabel}</td>
                    <td style={{ ...tdStyle, fontFamily: 'monospace' }}>{e.field}</td>
                    <td style={{ ...tdStyle, fontFamily: 'monospace' }}>{formatValue(e.value)}</td>
                    <td style={{ ...tdStyle, color: '#ff4d4f' }}>{e.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      })
      return
    }

    const sqls: string[] = []
    const operationDesc: string[] = []

    // DELETE
    deletedRowKeys.forEach((key) => {
      const originalRow = originalDataMap[key]
      if (originalRow) {
        const whereClause = generateWhereClause(originalRow, primaryKeyColumns, columnMetaMap)
        sqls.push(`DELETE FROM \`${databaseName}\`.\`${tableName}\` WHERE ${whereClause}`)
      }
    })
    if (deletedRowKeys.size > 0) {
      operationDesc.push(`删除 ${deletedRowKeys.size} 行`)
    }

    // UPDATE
    let updateCount = 0
    Object.entries(cellChanges).forEach(([rowKey, changes]) => {
      if (deletedRowKeys.has(rowKey) || String(rowKey).startsWith('_NEW_')) return
      const originalRow = originalDataMap[rowKey]
      if (!originalRow) return
      const realChanges = Object.entries(changes).filter(([col, val]) => {
        const originalVal = originalRow[col]
        if (originalVal === val) return false
        if (originalVal === null && val === undefined) return false
        if (originalVal === null || val === null) return true
        return formatCellValue(originalVal) !== formatCellValue(val)
      })
      if (realChanges.length === 0) return
      const setClause = realChanges.map(([col, val]) => `\`${col}\` = ${escapeSqlValueForColumn(val, columnMetaMap[col])}`).join(', ')
      const whereClause = generateWhereClause(originalRow, primaryKeyColumns)
      sqls.push(`UPDATE \`${databaseName}\`.\`${tableName}\` SET ${setClause} WHERE ${whereClause}`)
      updateCount++
    })
    if (updateCount > 0) {
      operationDesc.push(`更新 ${updateCount} 行`)
    }

    // INSERT
    addedRowKeys.forEach((key) => {
      const row = data.find((r) => r._SOOBOO_INDEX_KEY === key)
      if (!row) return
      const fields = Object.keys(row).filter((k) => !k.startsWith('_') && row[k] !== null && row[k] !== undefined)
      if (fields.length > 0) {
        const values = fields.map((f) => escapeSqlValueForColumn(row[f], columnMetaMap[f]))
        sqls.push(`INSERT INTO \`${databaseName}\`.\`${tableName}\` (\`${fields.join('`, `')}\`) VALUES (${values.join(', ')})`)
      } else {
        sqls.push(`INSERT INTO \`${databaseName}\`.\`${tableName}\` () VALUES ()`)
      }
    })
    if (addedRowKeys.size > 0) {
      operationDesc.push(`新增 ${addedRowKeys.size} 行`)
    }

    if (sqls.length === 0) {
      messageService.info('没有需要保存的更改')
      return
    }

    modalService.confirm({
      title: '确认执行',
      width: 600,
      content: (
        <div>
          <p style={{ marginBottom: 8 }}>即将执行以下操作：{operationDesc.join('、')}</p>
          <div style={{
            maxHeight: 300,
            overflow: 'auto',
            background: '#f5f5f5',
            padding: 8,
            borderRadius: 4,
            fontSize: 12,
          }}>
            {sqls.map((sql, i) => (
              <div key={i} style={{ marginBottom: 4, wordBreak: 'break-all' }}>
                <code>{sql};</code>
              </div>
            ))}
          </div>
        </div>
      ),
      okText: '执行',
      cancelText: '取消',
      onOk: async () => {
        try {
          for (const sql of sqls) {
            // showMsg=false：失败时不在 dbService 内部弹 message，由本 catch 统一展示，
            // 避免与下面 catch 重复弹出两条相同错误
            await dbService.execute(dataSourceId, sql, undefined, false, true)
          }
          messageService.success('操作成功')
          // 重置 + 触发外部刷新
          setAddedRowKeys(new Set())
          setDeletedRowKeys(new Set())
          setCellChanges({})
          setSelectedRowKeys(new Set())
          newRowCounter.current = 0
          onRefresh?.()
        } catch (error: any) {
          messageService.error(`执行失败：${error?.message || error}`)
        }
      },
    })
  }, [
    tableName, cellChanges, deletedRowKeys, addedRowKeys, originalDataMap,
    columnMetaMap, data, columnFields, databaseName, dataSourceId, primaryKeyColumns, onRefresh,
  ])

  // 刷新 —— 有未保存修改时确认
  const handleRefresh = useCallback(() => {
    if (hasChanges) {
      modalService.confirm({
        title: '刷新确认',
        content: '当前有未保存的修改，刷新将丢失所有修改，是否继续？',
        okText: '放弃修改并刷新',
        cancelText: '取消',
        onOk: () => {
          onRefresh?.()
        },
      })
    } else {
      onRefresh?.()
    }
  }, [hasChanges, onRefresh])

  return {
    // state
    addedRowKeys,
    deletedRowKeys,
    selectedRowKeys,
    setSelectedRowKeys,
    hasChanges,
    dataRevision,
    internalEditVersion,
    // actions
    handleCellSave,
    handleAddRow,
    handleDeleteRows,
    handleSave,
    handleRefresh,
  }
}
