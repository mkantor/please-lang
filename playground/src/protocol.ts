import type { Diagnostic, Hover } from '@matt.kantor/please'

export type MessageToWorker = AnalysisRequest | RunRequest

export type MessageFromWorker = AnalysisResponse | RunUpdate

export type AnalysisRequest = {
  readonly kind: 'analyze'
  readonly source: string
  readonly hoverOffset?: number
}

export type AnalysisResponse = {
  readonly diagnostics: readonly Diagnostic[]
  readonly hover: Hover | undefined
}

export type RunRequest = {
  readonly kind: 'run'
  readonly source: string
  readonly arguments: readonly string[]
  readonly environment: ReadonlyMap<string, string>
}

/**
 * Any number of `log`s, followed by either an `output` or a `failure`.
 */
export type RunUpdate = {
  readonly kind: 'log' | 'output' | 'failure'
  readonly text: string
}
