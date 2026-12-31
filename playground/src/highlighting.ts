import * as monaco from 'monaco-editor/editor/editor.api'
import oniguruma from 'vscode-oniguruma'
import onigurumaWasm from 'vscode-oniguruma/release/onig.wasm'
import {
  INITIAL,
  parseRawGrammar,
  Registry,
  type IGrammar,
  type StateStack,
} from 'vscode-textmate'
import grammar from '../../editors/vscode/syntaxes/please.tmLanguage.json' with { type: 'json' }
import { darkColors, lightColors, type Colors } from './colors.js'

/**
 * Highlights the language using the VS Code extension's TextMate grammar.
 */
export const registerHighlighting = (languageId: string): void => {
  monaco.languages.setTokensProvider(
    languageId,
    loadGrammar().then(tokensProvider),
  )
  replaceTheme('vs', lightColors)
  replaceTheme('vs-dark', darkColors)
}

const replaceTheme = (
  theme: monaco.editor.BuiltinTheme,
  { editor, code }: Colors,
): void => {
  monaco.editor.defineTheme(theme, {
    base: theme,
    inherit: true,
    colors: editor,
    rules: [
      { token: 'comment', foreground: code.comment },
      { token: 'constant.character.escape', foreground: code.escape },
      { token: 'entity.name.function', foreground: code.appliedFunction },
      { token: 'entity.name.type', foreground: code.typeParameter },
      { token: 'invalid', foreground: code.invalid, fontStyle: 'italic' },
      { token: 'keyword.operator', foreground: code.typeOperator },
      { token: 'storage.modifier', foreground: code.keyword },
      { token: 'storage.type', foreground: code.arrow },
      { token: 'string', foreground: code.atom },
      { token: 'variable.other.constant', foreground: code.lookup },
      { token: 'variable.parameter', foreground: code.binding },
    ],
  })
}

const loadGrammar = (): Promise<IGrammar> =>
  new Registry({
    onigLib: oniguruma.loadWASM(onigurumaWasm).then(_ => oniguruma),
    loadGrammar: _ => Promise.resolve(null),
  }).addGrammar(
    parseRawGrammar(JSON.stringify(grammar), 'please.tmLanguage.json'),
  )

const tokensProvider = (
  loadedGrammar: IGrammar,
): monaco.languages.TokensProvider => ({
  getInitialState: () => INITIAL,
  tokenize: (line, state) => {
    const { tokens, ruleStack } = loadedGrammar.tokenizeLine(
      line.length < highlightedLineLengthLimit ? line : '',
      // This assertion is only safe because Monaco always passes back a state
      // this provider returned.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
      state as StateStack,
    )
    return {
      tokens: tokens.map(({ startIndex, scopes }) => ({
        startIndex,
        scopes: tokenType(scopes),
      })),
      endState: ruleStack,
    }
  },
})

/**
 * Highlighting extremely long lines freezes the page. VS Code has this same
 * limit.
 */
const highlightedLineLengthLimit = 20_000

const tokenType = (scopes: readonly string[]): string =>
  scopes
    // Color punctuation like whatever surrounds it.
    .filter(scope => !scope.startsWith('punctuation.'))
    // Monaco picks colors by how the type starts, so put the innermost first.
    .toReversed()
    // Join all scopes instead of only using the innermost one, so Monaco can
    // tell that an escape sequence is inside a string (otherwise, typing `\"`
    // in a string can add an extra closing quote).
    .join('.')
