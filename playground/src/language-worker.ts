import either from '@matt.kantor/either'
import option from '@matt.kantor/option'
import {
  analyze,
  compile,
  defaultConfiguration,
  evaluate,
  hoverAt,
  parseWithSpans,
  prettyPlz,
  unparse,
  type Analysis,
  type Configuration,
} from '@matt.kantor/please'
import type {
  AnalysisRequest,
  AnalysisResponse,
  MessageFromWorker,
  MessageToWorker,
  RunRequest,
  RunUpdate,
} from './protocol.js'
import { runtimeContextFromRequest } from './runtime-context.js'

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
    return {
      diagnostics: [
        {
          severity: 'error',
          code: 'bug',
          message: reportCrash(error),
          span: [0, source.length],
          relatedSpans: [],
        },
      ],
      hover: undefined,
    }
  }
}

const reportCrash = (error: unknown): string => {
  console.error(error)
  return `The compiler crashed: ${String(error)}`
}

/**
 * `postMessage` accepts `any`; this wrapper ensures we only post messages which
 * are part of the protocol.
 */
const post = (message: MessageFromWorker): void => {
  postMessage(message)
}

/**
 * Runs a program like the CLI does. Logs are posted as they happen, and the
 * final result is returned.
 */
const run = (request: RunRequest): RunUpdate => {
  const runtimeContext = runtimeContextFromRequest(request, value => {
    post({
      kind: 'log',
      text: either.match(unparse(value, prettyPlz), {
        left: error => error.message,
        right: text => text,
      }),
    })
  })
  try {
    const program = either.flatMap(
      parseWithSpans(request.source),
      ({ tree, spans }) => compile(configuration)(tree, spans),
    )
    const output = either.flatMap(
      either.flatMap(program, evaluate(configuration, runtimeContext)),
      result => unparse(result, prettyPlz),
    )
    return either.match(output, {
      left: error => ({ kind: 'failure', text: `Error: ${error.message}` }),
      right: text => ({ kind: 'output', text }),
    })
  } catch (error) {
    return {
      kind: 'failure',
      text: reportCrash(error),
    }
  }
}

addEventListener('message', (event: MessageEvent<MessageToWorker>) => {
  const request = event.data
  post(request.kind === 'run' ? run(request) : respond(request))
})
