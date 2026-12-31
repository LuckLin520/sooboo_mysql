import Editor, {
  DiffEditor,
  type EditorProps,
  type DiffEditorProps,
  type BeforeMount,
  type DiffBeforeMount,
} from '@monaco-editor/react'
import { ensureGithubLightTheme } from '@/utils/monacoTheme'

/**
 * 统一封装的 Monaco Editor。
 *
 * 默认使用 githubLight 主题,并在 beforeMount(@monaco-editor/react 内部 setTheme 之前同步执行)
 * 里幂等定义主题,确保无论哪个编辑器先挂载、monaco 何时加载完成,主题都稳定生效,
 * 不会被后挂载编辑器的默认 'light' 主题覆盖。
 *
 * 新增 Monaco 编辑器请统一使用本组件,不要直接用 @monaco-editor/react 的裸 Editor。
 */
const MonacoEditor = ({ beforeMount, theme = 'githubLight', ...rest }: EditorProps) => {
  const handleBeforeMount: BeforeMount = (monaco) => {
    ensureGithubLightTheme(monaco)
    beforeMount?.(monaco)
  }
  return <Editor theme={theme} beforeMount={handleBeforeMount} {...rest} />
}

export const MonacoDiffEditor = ({ beforeMount, theme = 'githubLight', ...rest }: DiffEditorProps) => {
  const handleBeforeMount: DiffBeforeMount = (monaco) => {
    ensureGithubLightTheme(monaco)
    beforeMount?.(monaco)
  }
  return <DiffEditor theme={theme} beforeMount={handleBeforeMount} {...rest} />
}

export default MonacoEditor
