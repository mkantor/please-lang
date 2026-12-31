import type * as monaco from 'monaco-editor/editor/editor.api'
import { elementById } from './utilities.js'

/**
 * Everything the user can edit.
 */
export type PlaygroundState = {
  readonly source: string
  readonly arguments: string
  readonly environment: string
}

/**
 * Provides access to the state shown on the page.
 */
export type StateStore = {
  readonly current: () => PlaygroundState
  readonly replace: (state: PlaygroundState) => void
  readonly onChange: (listener: () => void) => void
}

export const createStateStore = (
  model: monaco.editor.ITextModel,
  initialState: PlaygroundState,
): StateStore => {
  const argumentsInput = elementById('arguments', HTMLInputElement)
  const environmentInput = elementById('environment', HTMLTextAreaElement)

  argumentsInput.value = initialState.arguments
  environmentInput.value = initialState.environment

  return {
    current: () => ({
      source: model.getValue(),
      arguments: argumentsInput.value,
      environment: environmentInput.value,
    }),
    replace: state => {
      argumentsInput.value = state.arguments
      environmentInput.value = state.environment
      // This notifies listeners, so it must come after the above mutations.
      model.setValue(state.source)
    },
    onChange: listener => {
      model.onDidChangeContent(listener)
      argumentsInput.addEventListener('input', listener)
      environmentInput.addEventListener('input', listener)
    },
  }
}
