import either from '@matt.kantor/either'
import { testCases } from '../../src/test-utilities.test.js'
import { parseArguments, parseEnvironment } from './run-inputs.js'

const invalidInput = (message: string) =>
  either.makeLeft({ kind: 'invalidInput', message })

testCases(parseArguments, text => `parsing \`${text}\``)(
  'command-line arguments',
  [
    ['', either.makeRight([])],
    ['--name=Alice  --other', either.makeRight(['--name=Alice', '--other'])],
    ['--name="Alice Smith"', either.makeRight(['--name=Alice Smith'])],
    ["--name 'Alice Smith'", either.makeRight(['--name', 'Alice Smith'])],
    [`--name="Alice's"`, either.makeRight(["--name=Alice's"])],
    [
      '--name="Alice Smith',
      invalidInput('The arguments are missing a closing `"`.'),
    ],
    [
      `--name=Alice's`,
      invalidInput("The arguments are missing a closing `'`."),
    ],
  ],
)

testCases(parseEnvironment, text => `parsing \`${JSON.stringify(text)}\``)(
  'environment variables',
  [
    ['', either.makeRight(new Map())],
    ['NAME=Alice Smith', either.makeRight(new Map([['NAME', 'Alice Smith']]))],
    [
      'NAME=Alice\n\nOTHER_NAME=a=b\n',
      either.makeRight(
        new Map([
          ['NAME', 'Alice'],
          ['OTHER_NAME', 'a=b'],
        ]),
      ),
    ],
    ['NAME=Alice\nNAME=Bob', either.makeRight(new Map([['NAME', 'Bob']]))],
    ['NAME=', either.makeRight(new Map([['NAME', '']]))],
    [
      'NAME=Alice\nNAM',
      invalidInput(
        '`NAM` is an invalid environment variable. Write `NAME=value`.',
      ),
    ],
    [
      'NAME = Alice',
      invalidInput(
        '`NAME = Alice` is an invalid environment variable. Write `NAME=value`.',
      ),
    ],
    [
      '=Alice',
      invalidInput(
        '`=Alice` is an invalid environment variable. Write `NAME=value`.',
      ),
    ],
  ],
)
