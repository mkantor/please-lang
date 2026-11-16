import * as monaco from 'monaco-editor/editor/editor.api'
import 'monaco-editor/features/bracketMatching/register'
import 'monaco-editor/features/clipboard/register'
import 'monaco-editor/features/codicon/register'
import 'monaco-editor/features/comment/register'
import 'monaco-editor/features/contextmenu/register'
import 'monaco-editor/features/find/register'
import 'monaco-editor/features/folding/register'
import 'monaco-editor/features/gotoError/register'
import 'monaco-editor/features/hover/register'
import 'monaco-editor/features/linesOperations/register'
import 'monaco-editor/features/multicursor/register'
import 'monaco-editor/features/toggleTabFocusMode/register'
import 'monaco-editor/features/wordOperations/register'
import { registerHighlighting } from './highlighting.js'
import { languageConfiguration } from './language-configuration.js'
import { elementById } from './utilities.js'

/**
 * Fills the page's editor element, returning a model of the code in the editor.
 */
export const createEditor = (source: string): monaco.editor.ITextModel => {
  monaco.languages.register({ id: languageId })
  monaco.languages.setLanguageConfiguration(languageId, languageConfiguration)
  registerHighlighting(languageId)

  const darkColorScheme = matchMedia('(prefers-color-scheme: dark)')
  const themeOptions = () => ({
    theme: darkColorScheme.matches ? 'vs-dark' : 'vs',
    // This is the default, but `theme` wins unless they're set together.
    autoDetectHighContrast: true,
  })
  const model = monaco.editor.createModel(
    source,
    languageId,
    // Monaco shows this name in errors.
    monaco.Uri.file('/playground.plz'),
  )

  const editor = monaco.editor.create(elementById('editor', HTMLDivElement), {
    ...themeOptions(),
    model,
    ariaLabel:
      'Code. To leave with Tab, first press Ctrl+M (Ctrl+Shift+M on a Mac).',
    automaticLayout: true,
    fixedOverflowWidgets: true,
    fontSize: 12,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    tabSize: 2,
  })

  darkColorScheme.addEventListener('change', _ => {
    editor.updateOptions(themeOptions())
  })

  return model
}

const languageId = 'plz'
