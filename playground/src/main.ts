import { createEditor } from './editor.js'
import { provideLanguageFeatures } from './language-features.js'
import { setUpRunPanel } from './run-panel.js'
import { createStateStore } from './state.js'

const model = createEditor('{\n  greeting: "Hello, world!"\n}\n')
const state = createStateStore(model)

provideLanguageFeatures(model)
setUpRunPanel(state)
