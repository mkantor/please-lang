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
}

export const createStateStore = (
  model: monaco.editor.ITextModel,
): StateStore => {
  const argumentsInput = elementById('arguments', HTMLInputElement)
  const environmentInput = elementById('environment', HTMLTextAreaElement)

  return {
    current: () => ({
      source: model.getValue(),
      arguments: argumentsInput.value,
      environment: environmentInput.value,
    }),
  }
}
