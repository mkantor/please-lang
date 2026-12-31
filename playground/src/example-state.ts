import type { PlaygroundState } from './state.js'

/**
 * Arguments and environment come from the example's usage instructions.
 */
export const exampleState = (source: string): PlaygroundState => {
  const [, environment = '', commandLineArguments = ''] =
    /Usage: .* \| (?:(\w+=\S+) )?\.\/please (.*)/.exec(source) ?? []
  return { source, arguments: commandLineArguments, environment }
}
