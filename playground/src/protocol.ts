import type { Diagnostic, Hover } from '@matt.kantor/please'

export type AnalysisRequest = {
  readonly source: string
  readonly hoverOffset?: number
}

export type AnalysisResponse = {
  readonly diagnostics: readonly Diagnostic[]
  readonly hover: Hover | undefined
}
