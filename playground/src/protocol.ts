import type { Diagnostic } from '@matt.kantor/please'

export type AnalysisRequest = {
  readonly source: string
}

export type AnalysisResponse = {
  readonly source: string
  readonly diagnostics: readonly Diagnostic[]
}
