import { createEditor } from './editor.js'
import { provideLanguageFeatures } from './language-features.js'

const model = createEditor('{\n  greeting: "Hello, world!"\n}\n')

provideLanguageFeatures(model)
