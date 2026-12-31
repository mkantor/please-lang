import defaultSource from '../../examples/rock-paper-scissors.plz'
import { exampleState } from './example-state.js'
import type { StateStore } from './state.js'
import { navigateTo } from './url-state.js'
import { elementById } from './utilities.js'

const menu = elementById('examples', HTMLSelectElement)

export const defaultState = exampleState(defaultSource)

export const setUpExamplesMenu = (state: StateStore): void => {
  // Select the example matching the code in the editor, if any.
  const selectShownExample = (): void => {
    menu.value = state.current().source
    menu.selectedIndex = Math.max(menu.selectedIndex, 0)
  }

  state.onChange(selectShownExample)
  selectShownExample()

  menu.addEventListener('change', _ => {
    navigateTo(state, exampleState(menu.value))
  })
}
