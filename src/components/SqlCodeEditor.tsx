import { useEffect, useRef, useImperativeHandle, forwardRef } from 'react'
import MonacoEditor from '@/components/MonacoEditor'
import type { OnMount } from '@monaco-editor/react'
import { parseSqlContext, buildSuggestions } from '@/utils/sqlCompletion'

interface SqlCodeEditorProps {
  dataSourceId: string
  databaseName: string
  value: string
  onChange: (value: string) => void
  onExecute?: () => void
  onExecuteSelected?: () => void
  onFormat?: () => void
  onSave?: () => void
}

export interface SqlCodeEditorRef {
  getSelection: () => string | null
}

// ==================== 全局单例：SQL 智能提示 Provider ====================
// Monaco 的 Provider 是全局注册的，多个编辑器实例共享同一个 Provider
// 使用模块级变量确保只注册一次，避免重复提示

let globalProviderDispose: (() => void) | null = null

/** 注册全局 SQL 补全 Provider（只执行一次） */
function ensureGlobalCompletionProvider(monaco: any) {
  if (globalProviderDispose) return

  const disposable = monaco.languages.registerCompletionItemProvider('mysql', {
    triggerCharacters: [' ', '.'],
    provideCompletionItems: (model: any, position: any) => {
      // 获取当前编辑器实例的数据源信息（通过 model 关联）
      const editorInfo = modelToEditorInfo.get(model)
      if (!editorInfo) {
        return { suggestions: [] }
      }

      const { dataSourceId, databaseName } = editorInfo

      // 获取光标前的全部文本（支持多行 SQL）
      const textBeforeCursor = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      })

      // 解析 SQL 上下文
      const context = parseSqlContext(textBeforeCursor)

      // 构建建议列表
      const suggestions = buildSuggestions(context, dataSourceId, databaseName, monaco)

      // 计算建议的替换范围
      let range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }

      if (context.beforeDot) {
        const lineContent = model.getLineContent(position.lineNumber)
        const textBeforeCursorOnLine = lineContent.substring(0, position.column - 1)
        const lastDotIndex = textBeforeCursorOnLine.lastIndexOf('.')
        if (lastDotIndex >= 0) {
          range = {
            startLineNumber: position.lineNumber,
            startColumn: lastDotIndex + 2,
            endLineNumber: position.lineNumber,
            endColumn: position.column,
          }
        } else {
          const word = model.getWordUntilPosition(position)
          range = {
            startLineNumber: position.lineNumber,
            startColumn: word.startColumn || position.column,
            endLineNumber: position.lineNumber,
            endColumn: word.endColumn || position.column,
          }
        }
      } else {
        const word = model.getWordUntilPosition(position)
        range = {
          startLineNumber: position.lineNumber,
          startColumn: word.startColumn || position.column,
          endLineNumber: position.lineNumber,
          endColumn: word.endColumn || position.column,
        }
      }

      return {
        suggestions: suggestions.map(s => ({ ...s, range }))
      }
    }
  })

  globalProviderDispose = () => disposable.dispose()
}

// ==================== 组件 ====================

// 模块级 Map：model → 数据源信息，供全局 Provider 读取
const modelToEditorInfo = new WeakMap<any, { dataSourceId: string; databaseName: string }>()

const SqlCodeEditor = forwardRef<SqlCodeEditorRef, SqlCodeEditorProps>((props, ref) => {
  const editorRef = useRef<any>(null)
  const onExecuteRef = useRef<(() => void) | undefined>(undefined)
  const onExecuteSelectedRef = useRef<(() => void) | undefined>(undefined)
  const onFormatRef = useRef<(() => void) | undefined>(undefined)
  const onSaveRef = useRef<(() => void) | undefined>(undefined)

  onExecuteRef.current = props.onExecute
  onExecuteSelectedRef.current = props.onExecuteSelected
  onFormatRef.current = props.onFormat
  onSaveRef.current = props.onSave

  useImperativeHandle(ref, () => ({
    getSelection: () => {
      if (!editorRef.current) return null
      const selection = editorRef.current.getSelection()
      if (!selection || selection.isEmpty()) return null
      return editorRef.current.getModel().getValueInRange(selection)
    }
  }))

  // 数据源/数据库变化时同步更新 WeakMap
  useEffect(() => {
    const model = editorRef.current?.getModel()
    if (model) {
      modelToEditorInfo.set(model, {
        dataSourceId: props.dataSourceId,
        databaseName: props.databaseName,
      })
    }
  }, [props.dataSourceId, props.databaseName])

  const handleEditorDidMount: OnMount = (editor, monaco) => {
    editorRef.current = editor

    // 将当前编辑器实例的数据源信息绑定到 model 上，供全局 Provider 读取
    const model = editor.getModel()
    if (model) {
      modelToEditorInfo.set(model, {
        dataSourceId: props.dataSourceId,
        databaseName: props.databaseName,
      })
    }
    // 注册全局 SQL 智能提示 Provider（单例，只注册一次）
    ensureGlobalCompletionProvider(monaco)

    // 注册快捷键: Ctrl+R 执行, Ctrl+Shift+R 执行选中
    editor.addAction({
      id: 'execute-sql',
      label: '执行 SQL',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyR],
      run: () => onExecuteRef.current?.()
    })
    editor.addAction({
      id: 'execute-selected-sql',
      label: '执行选中 SQL',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyR],
      run: () => onExecuteSelectedRef.current?.()
    })
    editor.addAction({
      id: 'format-sql',
      label: '格式化 SQL',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF],
      run: () => onFormatRef.current?.()
    })
    editor.addAction({
      id: 'save-query',
      label: '保存查询',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => onSaveRef.current?.()
    })
  }

  return (
    <div style={{ borderBottom: '1px solid #e8e8e8', borderTop: '1px solid #e8e8e8', height: '100%' }}>
      <MonacoEditor
        value={props.value}
        language="mysql"
        onMount={handleEditorDidMount}
        onChange={(value) => {
          props.onChange(value as string)
        }}
        options={{
          minimap: { enabled: false },
          suggestOnTriggerCharacters: true,
          quickSuggestions: true,
          wordBasedSuggestions: 'off',
          contextmenu: false,
        }}
      />
    </div>
  )
})

export default SqlCodeEditor
