import option from '@matt.kantor/option'
import {
  analyze,
  defaultConfiguration,
  hoverAt,
  type Analysis,
  type Configuration,
} from '@matt.kantor/please'
import type { AnalysisRequest, AnalysisResponse } from './protocol.js'

const configuration: Configuration = {
  ...defaultConfiguration,
  // Workers have less stack space than the CLI.
  demandedApplicationDepthLimit: 128,
}

const analyzeSource = analyze(configuration)

/**
 * Kept so each hover doesn't re-analyze the program. Mutable because it's
 * replaced as the source changes.
 */
let latestAnalysis: (Analysis & { readonly source: string }) | undefined

const respond = ({
  source,
  hoverOffset,
}: AnalysisRequest): AnalysisResponse => {
  try {
    if (latestAnalysis?.source !== source) {
      latestAnalysis = { source, ...analyzeSource(source) }
    }
    const { diagnostics, parsed } = latestAnalysis
    return {
      diagnostics,
      hover:
        hoverOffset === undefined ? undefined : (
          option.flatMap(parsed, program => hoverAt(program, hoverOffset)).value
        ),
    }
  } catch (error) {
    // The page doesn't show crashes caused by hovering, so log them.
    console.error(error)
    return {
      diagnostics: [
        {
          severity: 'error',
          code: 'bug',
          message: `The compiler crashed: ${String(error)}`,
          span: [0, source.length],
          relatedSpans: [],
        },
      ],
      hover: undefined,
    }
  }
}

const post = (message: AnalysisResponse): void => {
  postMessage(message)
}

addEventListener('message', (event: MessageEvent<AnalysisRequest>) => {
  post(respond(event.data))
})
