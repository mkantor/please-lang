import option, { type Option } from '@matt.kantor/option'
import type { RuntimeContext } from '@matt.kantor/please'
import type { RunRequest } from './protocol.js'

export const runtimeContextFromRequest = (
  request: RunRequest,
  log: RuntimeContext['log'],
): RuntimeContext => ({
  arguments: { lookup: key => argumentValue(request.arguments, key) },
  environment: {
    lookup: key => {
      const value = request.environment.get(key)
      return value === undefined ? option.none : option.makeSome(value)
    },
  },
  log,
})

/**
 * Reads an option like the CLI does (with Node's `parseArgs`). Options are
 * written like `--key=value` or `--key value`, and the last occurrence wins.
 */
const argumentValue = (
  words: readonly string[],
  key: string,
  earlierValue: Option<string> = option.none,
): Option<string> => {
  const [word, nextWord] = words
  return (
    word === undefined || word === '--' ? earlierValue
    : word === `--${key}` ?
      // The next word is the value even if it looks like another option.
      argumentValue(
        words.slice(2),
        key,
        nextWord === undefined ? option.none : option.makeSome(nextWord),
      )
    : argumentValue(
        words.slice(1),
        key,
        word.startsWith(`--${key}=`) ?
          option.makeSome(word.slice(key.length + 3))
        : earlierValue,
      )
  )
}
