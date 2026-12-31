/**
 * VS Code's "Light 2026" theme.
 */
export const lightColors = {
  editor: {
    'editor.background': '#ffffff',
    'editor.foreground': '#202020',
    'editor.lineHighlightBackground': '#eaeaea40',
    'editor.selectionBackground': '#0069cc40',
    'editor.inactiveSelectionBackground': '#0069cc1a',
    'editor.selectionHighlightBackground': '#0069cc15',
    'editor.findMatchBackground': '#0069cc40',
    'editor.findMatchHighlightBackground': '#0069cc1a',
    'editorBracketMatch.background': '#0069cc40',
    'editorBracketMatch.border': '#f0f1f2',
    'editorCursor.foreground': '#202020',
    'editorLineNumber.foreground': '#606060',
    'editorLineNumber.activeForeground': '#202020',
    'editorWhitespace.foreground': '#60606040',
    'editorWidget.background': '#fafafd',
    'editorWidget.foreground': '#202020',
    'editorWidget.border': '#e4e5e6',
    focusBorder: '#0069cc',
    'scrollbarSlider.background': '#646464c0',
    'scrollbarSlider.hoverBackground': '#646464d0',
    'scrollbarSlider.activeBackground': '#646464e0',
  },
  code: {
    appliedFunction: '#8250df',
    arrow: '#cf222e',
    atom: '#0a3069',
    binding: '#953800',
    comment: '#6e7781',
    escape: '#ee0000',
    invalid: '#82071e',
    keyword: '#0000ff',
    lookup: '#0550ae',
    typeOperator: '#000000',
    typeParameter: '#267f99',
  },
}

export type Colors = typeof lightColors

/**
 * VS Code's "Dark 2026" theme.
 */
export const darkColors: Colors = {
  editor: {
    'editor.background': '#121314',
    'editor.foreground': '#bbbebf',
    'editor.lineHighlightBackground': '#242526',
    'editor.selectionBackground': '#276782dd',
    'editor.inactiveSelectionBackground': '#27678260',
    'editor.selectionHighlightBackground': '#27678260',
    'editor.findMatchBackground': '#27678290',
    'editor.findMatchHighlightBackground': '#27678280',
    'editorBracketMatch.background': '#3994bc55',
    'editorBracketMatch.border': '#2a2b2c',
    'editorCursor.foreground': '#bbbebf',
    'editorLineNumber.foreground': '#858889',
    'editorLineNumber.activeForeground': '#bbbebf',
    'editorWhitespace.foreground': '#8c8c8c4d',
    'editorWidget.background': '#202122',
    'editorWidget.foreground': '#bfbfbf',
    'editorWidget.border': '#2a2b2c',
    focusBorder: '#3994bcb3',
    'scrollbarSlider.background': '#a8a9aa85',
    'scrollbarSlider.hoverBackground': '#a8a9aa90',
    'scrollbarSlider.activeBackground': '#a8a9aa9c',
  },
  code: {
    appliedFunction: '#d2a8ff',
    arrow: '#ff7b72',
    atom: '#a5d6ff',
    binding: '#ffa657',
    comment: '#8b949e',
    escape: '#d7ba7d',
    invalid: '#ffa198',
    keyword: '#569cd6',
    lookup: '#79c0ff',
    typeOperator: '#d4d4d4',
    typeParameter: '#4ec9b0',
  },
}
