import type { Diagnostic, DiagnosticSeverity, Span } from '@matt.kantor/please'
import * as monaco from 'monaco-editor/editor/editor.api'
import type { AnalysisRequest, AnalysisResponse } from './protocol.js'
import { debounce } from './utilities.js'
import { startLanguageWorker } from './workers.js'

export const provideLanguageFeatures = (
  model: monaco.editor.ITextModel,
): void => {
  // Callbacks awaiting responses from the worker, which come in the order they
  // were requested. Mutable so it can track work in flight.
  const pendingResponses: ((response: AnalysisResponse | undefined) => void)[] =
    []

  const startWorker = (): Worker => {
    const worker = startLanguageWorker()
    worker.addEventListener(
      'message',
      (event: MessageEvent<AnalysisResponse>) => {
        pendingResponses.shift()?.(event.data)
      },
    )
    return worker
  }

  // Mutable so busy workers can be replaced. Analyzing programs can take
  // arbitrarily long, so the worker is restarted instead of queueing up behind
  // outdated work.
  let worker = startWorker()
  let requestedSource: string | undefined

  const replaceWorker = (): void => {
    worker.terminate()
    worker = startWorker()
    pendingResponses.splice(0).forEach(resolve => {
      resolve(undefined)
    })
  }

  const startTimeLimit = debounce(() => {
    if (pendingResponses.length > 0) {
      replaceWorker()
    }
  }, analysisTimeLimitInMilliseconds)

  // Resolves to `undefined` if the worker is replaced before it responds.
  const requestAnalysis = (
    request: AnalysisRequest,
  ): Promise<AnalysisResponse | undefined> =>
    new Promise(resolve => {
      if (pendingResponses.length > 0 && request.source !== requestedSource) {
        replaceWorker()
      }
      if (pendingResponses.length === 0) {
        startTimeLimit()
      }
      requestedSource = request.source
      pendingResponses.push(resolve)
      worker.postMessage(request)
    })

  const diagnose = async (): Promise<void> => {
    const source = model.getValue()
    const response = await requestAnalysis({ kind: 'analyze', source })
    // Diagnostics of outdated source would be misplaced. Newer ones are coming.
    if (source === model.getValue()) {
      monaco.editor.setModelMarkers(
        model,
        model.getLanguageId(),
        response?.diagnostics.map(markerOfDiagnostic(model)) ?? [
          {
            ...rangeOfSpan(model, [0, source.length]),
            severity: monaco.MarkerSeverity.Warning,
            message: 'This program takes too long to check for errors.',
          },
        ],
      )
    }
  }

  model.onDidChangeContent(
    debounce(() => void diagnose(), analysisDelayInMilliseconds),
  )
  void diagnose()

  monaco.languages.registerHoverProvider(model.getLanguageId(), {
    provideHover: async (_model, position) => {
      const source = model.getValue()
      const response = await requestAnalysis({
        kind: 'analyze',
        source,
        hoverOffset: model.getOffsetAt(position),
      })
      return response?.hover === undefined || source !== model.getValue() ?
          undefined
        : {
            range: rangeOfSpan(model, response.hover.span),
            // Indented text is a code block (with plz syntax highlighting).
            contents: [
              { value: response.hover.type.replace(/^(?!\n)/gm, '    ') },
            ],
          }
    },
  })
}

/**
 * How long to wait for typing to settle before re-analyzing the program.
 */
const analysisDelayInMilliseconds = 300

const analysisTimeLimitInMilliseconds = 10_000

const markerSeverities: Readonly<
  Record<DiagnosticSeverity, monaco.MarkerSeverity>
> = {
  error: monaco.MarkerSeverity.Error,
  warning: monaco.MarkerSeverity.Warning,
  information: monaco.MarkerSeverity.Info,
  hint: monaco.MarkerSeverity.Hint,
}

const rangeOfSpan = (
  model: monaco.editor.ITextModel,
  [start, end]: Span,
): monaco.IRange =>
  monaco.Range.fromPositions(
    model.getPositionAt(start),
    model.getPositionAt(end),
  )

const markerOfDiagnostic =
  (model: monaco.editor.ITextModel) =>
  (diagnostic: Diagnostic): monaco.editor.IMarkerData => ({
    ...rangeOfSpan(model, diagnostic.span),
    severity: markerSeverities[diagnostic.severity],
    message: diagnostic.message,
    code: diagnostic.code,
    source: 'please',
    relatedInformation: diagnostic.relatedSpans.map(related => ({
      ...rangeOfSpan(model, related.span),
      resource: model.uri,
      message: related.message,
    })),
  })
