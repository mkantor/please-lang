/**
 * The bundled source code of `language-worker.ts`, provided by `build.js`.
 */
declare const languageWorkerSource: string

const languageWorkerUrl = URL.createObjectURL(
  new Blob([languageWorkerSource], { type: 'text/javascript' }),
)

export const startLanguageWorker = (): Worker => new Worker(languageWorkerUrl)
