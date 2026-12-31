import * as monaco from 'monaco-editor/editor/editor.api'
import vscodeConfiguration from '../../editors/vscode/language-configuration.json' with { type: 'json' }

const characterPair = ([
  open = '',
  close = '',
]: readonly string[]): monaco.languages.CharacterPair => [open, close]

const indentActions: Readonly<
  Record<string, monaco.languages.IndentAction | undefined>
> = {
  none: monaco.languages.IndentAction.None,
  indent: monaco.languages.IndentAction.Indent,
  indentOutdent: monaco.languages.IndentAction.IndentOutdent,
  outdent: monaco.languages.IndentAction.Outdent,
}

/**
 * The VS Code extension's configuration, converted to Monaco's format.
 */
export const languageConfiguration: monaco.languages.LanguageConfiguration = {
  comments: {
    lineComment: vscodeConfiguration.comments.lineComment,
    blockComment: characterPair(vscodeConfiguration.comments.blockComment),
  },
  brackets: vscodeConfiguration.brackets.map(characterPair),
  wordPattern: new RegExp(vscodeConfiguration.wordPattern),
  indentationRules: {
    increaseIndentPattern: new RegExp(
      vscodeConfiguration.indentationRules.increaseIndentPattern,
    ),
    decreaseIndentPattern: new RegExp(
      vscodeConfiguration.indentationRules.decreaseIndentPattern,
    ),
  },
  onEnterRules: vscodeConfiguration.onEnterRules.map(
    ({ beforeText, afterText, action }) => ({
      beforeText: new RegExp(beforeText),
      afterText: new RegExp(afterText ?? ''),
      action: {
        indentAction:
          indentActions[action.indent] ?? monaco.languages.IndentAction.None,
        appendText: action.appendText ?? '',
        removeText: action.removeText ?? 0,
      },
    }),
  ),
  autoClosingPairs: vscodeConfiguration.autoClosingPairs,
  surroundingPairs: vscodeConfiguration.surroundingPairs.map(pair => {
    const [open, close] = characterPair(pair)
    return { open, close }
  }),
}
