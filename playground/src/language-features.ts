import type { Diagnostic, DiagnosticSeverity, Span } from '@matt.kantor/please'
import * as monaco from 'monaco-editor/editor/editor.api'
import type { AnalysisRequest, AnalysisResponse } from './protocol.js'
import { debounce } from './utilities.js'
import { startLanguageWorker } from './workers.js'

export const provideLanguageFeatures = (
  model: monaco.editor.ITextModel,
): void => {
  const setMarkers = (markers: monaco.editor.IMarkerData[]): void => {
    monaco.editor.setModelMarkers(model, model.getLanguageId(), markers)
  }

  const receive = (message: AnalysisResponse): void => {
    awaitingDiagnostics = false
    // Diagnostics of outdated source would be misplaced. Newer ones are coming.
    if (message.source === model.getValue()) {
      setMarkers(message.diagnostics.map(markerOfDiagnostic(model)))
    }
  }

  const startWorker = (): Worker => {
    const worker = startLanguageWorker()
    worker.addEventListener(
      'message',
      (event: MessageEvent<AnalysisResponse>) => {
        receive(event.data)
      },
    )
    return worker
  }

  // Mutable so busy workers can be replaced. Analyzing programs can take
  // arbitrarily long, so the worker is restarted instead of queueing up behind
  // outdated work.
  let worker = startWorker()
  let awaitingDiagnostics = false

  const replaceWorker = (): void => {
    worker.terminate()
    worker = startWorker()
    awaitingDiagnostics = false
  }

  const startTimeLimit = debounce(() => {
    if (awaitingDiagnostics) {
      replaceWorker()
      setMarkers([
        {
          ...rangeOfSpan(model, [0, model.getValueLength()]),
          severity: monaco.MarkerSeverity.Warning,
          message: 'This program takes too long to check for errors.',
        },
      ])
    }
  }, analysisTimeLimitInMilliseconds)

  const diagnose = (): void => {
    if (awaitingDiagnostics) {
      replaceWorker()
    }
    awaitingDiagnostics = true
    worker.postMessage({ source: model.getValue() } satisfies AnalysisRequest)
    startTimeLimit()
  }

  model.onDidChangeContent(debounce(diagnose, analysisDelayInMilliseconds))
  diagnose()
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
