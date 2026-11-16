import either, { type Either } from '@matt.kantor/either'

export type InvalidInputError = {
  readonly kind: 'invalidInput'
  readonly message: string
}

/**
 * Splits command-line arguments like a shell would, so `--name="Alice Smith"` is
 * one argument (without the quotes).
 */
export const parseArguments = (
  text: string,
): Either<InvalidInputError, readonly string[]> => {
  const unclosedQuote = /["']/.exec(text.replaceAll(quotedText, ''))?.[0]
  return unclosedQuote === undefined ?
      either.makeRight(
        (text.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []).map(argument =>
          argument.replaceAll(quotedText, '$1$2'),
        ),
      )
    : either.makeLeft({
        kind: 'invalidInput',
        message: `The arguments are missing a closing \`${unclosedQuote}\`.`,
      })
}

const quotedText = /"([^"]*)"|'([^']*)'/g

/**
 * Parses environment variables written one per line (`NAME=Alice Smith`). The
 * last occurrence wins.
 */
export const parseEnvironment = (
  text: string,
): Either<InvalidInputError, ReadonlyMap<string, string>> =>
  either.map(
    either.sequence(
      text
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(parseEnvironmentVariable),
    ),
    variables => new Map(variables),
  )

const parseEnvironmentVariable = (
  line: string,
): Either<InvalidInputError, readonly [name: string, value: string]> => {
  const [_line, name, value] = /^([^\s=]+)=(.*)$/s.exec(line) ?? []
  return name === undefined || value === undefined ?
      either.makeLeft({
        kind: 'invalidInput',
        message: `\`${line}\` is an invalid environment variable. Write \`NAME=value\`.`,
      })
    : either.makeRight([name, value])
}
