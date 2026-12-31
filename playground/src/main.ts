import { createEditor } from './editor.js'
import { defaultState, setUpExamplesMenu } from './examples.js'
import { provideLanguageFeatures } from './language-features.js'
import { setUpRunPanel } from './run-panel.js'
import { createStateStore } from './state.js'
import { stateFromUrl, syncWithUrl } from './url-state.js'

const initialState = stateFromUrl(defaultState)
const model = createEditor(initialState.source)
const state = createStateStore(model, initialState)

provideLanguageFeatures(model)
setUpRunPanel(state)
syncWithUrl(state, defaultState)
setUpExamplesMenu(state)
