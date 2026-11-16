import {
  analyze,
  defaultConfiguration,
  type Configuration,
  type Diagnostic,
} from '@matt.kantor/please'
import type { AnalysisRequest, AnalysisResponse } from './protocol.js'

const configuration: Configuration = {
  ...defaultConfiguration,
  // Workers have less stack space than the CLI.
  demandedApplicationDepthLimit: 128,
}

const analyzeSource = analyze(configuration)

const diagnosticsOf = (source: string): readonly Diagnostic[] => {
  try {
    return analyzeSource(source).diagnostics
  } catch (error) {
    return [
      {
        severity: 'error',
        code: 'bug',
        message: `The compiler crashed: ${String(error)}`,
        span: [0, source.length],
        relatedSpans: [],
      },
    ]
  }
}

const post = (message: AnalysisResponse): void => {
  postMessage(message)
}

addEventListener('message', (event: MessageEvent<AnalysisRequest>) => {
  const { source } = event.data
  post({ source, diagnostics: diagnosticsOf(source) })
})
