import React from 'react'
import { Modal, Button, Checkbox } from 'antd'
import MonacoEditor from '@/components/MonacoEditor'
import { format } from 'sql-formatter'
import messageService from '@/services/messageService'

export interface SqlPreviewModalProps {
  open: boolean
  title?: string
  sql: string
  onClose: () => void
}

/**
 * SQL 预览弹窗 —— 只读 Monaco Editor 展示 + 底部 复制 / 关闭 按钮
 * 默认展示紧凑型(原始 SQL),勾选"格式化 SQL"后才用 sql-formatter 美化。
 * 复制按钮总是复制当前展示的文本,与勾选状态保持一致。
 */
const SqlPreviewModal: React.FC<SqlPreviewModalProps> = ({ open, title = '生成 SQL', sql, onClose }) => {
  const [pretty, setPretty] = React.useState(false)

  // 每次重新打开弹窗时,复位为紧凑型展示
  React.useEffect(() => {
    if (open) setPretty(false)
  }, [open])

  // sql-formatter 偶尔会被某些 SHOW CREATE TABLE 片段的特殊 token 卡住,失败时回退原文
  const displaySql = React.useMemo(() => {
    if (!sql) return ''
    if (!pretty) return sql
    try {
      return format(sql, { language: 'mysql' })
    } catch {
      return sql
    }
  }, [sql, pretty])

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(displaySql)
      messageService.success('SQL 已复制到剪贴板')
    } catch {
      messageService.info('复制失败')
    }
  }

  return (
    <Modal
      title={title}
      open={open}
      onCancel={onClose}
      width={720}
      footer={
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Checkbox checked={pretty} onChange={(e) => setPretty(e.target.checked)}>
            格式化 SQL
          </Checkbox>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button onClick={onClose}>关闭</Button>
            <Button type="primary" onClick={handleCopy}>复制</Button>
          </div>
        </div>
      }
    >
      <div style={{ height: 360, border: '1px solid #f0f0f0' }}>
        <MonacoEditor
          language="mysql"
          value={displaySql}
          options={{
            readOnly: true,
            automaticLayout: true,
            minimap: { enabled: false },
            lineNumbers: 'on',
            folding: false,
            scrollBeyondLastLine: false,
            contextmenu: false,
            fontSize: 12,
          }}
        />
      </div>
    </Modal>
  )
}

export default SqlPreviewModal
