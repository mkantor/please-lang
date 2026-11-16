import { createEditor } from './editor.js'
import { provideLanguageFeatures } from './language-features.js'
import { setUpRunPanel } from './run-panel.js'
import { createStateStore, type PlaygroundState } from './state.js'
import { stateFromUrl, syncWithUrl } from './url-state.js'

const defaultState: PlaygroundState = {
  source: '{\n  greeting: "Hello, world!"\n}\n',
  arguments: '',
  environment: '',
}

const initialState = stateFromUrl(defaultState)
const model = createEditor(initialState.source)
const state = createStateStore(model, initialState)

provideLanguageFeatures(model)
setUpRunPanel(state)
syncWithUrl(state, defaultState)
