import type * as Monaco from 'monaco-editor'
import themeData from '@/assets/GitHub Light.json'

export const GITHUB_LIGHT_THEME = 'githubLight'

let defined = false

/**
 * 幂等定义 githubLight 主题。
 *
 * Monaco 的主题是全局的(所有编辑器实例共享),且 monaco.editor.setTheme 没有 per-editor 版本。
 * 因此项目统一使用 githubLight 主题:在任意 Monaco Editor 的 beforeMount(setTheme 之前同步执行)
 * 中调用本函数,可确保无论哪个编辑器先挂载、monaco 何时加载完成,主题都已就绪,
 * 不会被后挂载编辑器的默认 'light' 主题覆盖。
 */
export function ensureGithubLightTheme(monaco: typeof import('monaco-editor')): void {
  if (defined) return

  monaco.editor.defineTheme(
    GITHUB_LIGHT_THEME,
    {
      ...themeData,
      colors: {
        ...themeData.colors,
        'editor.selectionBackground': '#c8c8fa',
        'editor.inactiveSelectionBackground': '#c8c8fa',
        "editor.wordHighlightBackground": "#D1D2D350",
      },
      rules: [
        ...themeData.rules,
        { token: 'comment', foreground: '218200' },
        { token: 'number', foreground: 'E600E6' },
        { token: 'string', foreground: 'AA8500' },
      ],
    } as Monaco.editor.IStandaloneThemeData,
  )

  defined = true
}
