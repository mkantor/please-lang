import option from '@matt.kantor/option'
import { testCases } from '../../src/test-utilities.test.js'
import { runtimeContextFromRequest } from './runtime-context.js'

const request = {
  kind: 'run',
  source: '',
  arguments: [],
  environment: new Map([['NAME', 'Alice']]),
} as const

testCases(
  (commandLineArguments: readonly string[]) =>
    runtimeContextFromRequest(
      { ...request, arguments: commandLineArguments },
      _ => undefined,
    ).arguments.lookup('name'),
  commandLineArguments => `in \`${JSON.stringify(commandLineArguments)}\``,
)('looking up the `name` argument', [
  [[], option.none],
  [['--name=Alice'], option.makeSome('Alice')],
  [['--name', 'Alice'], option.makeSome('Alice')],
  [['--name=Alice', '--name=Bob'], option.makeSome('Bob')],
  [['--name', '--other'], option.makeSome('--other')],
  [['--', '--name=Alice'], option.none],
])

testCases(
  runtimeContextFromRequest(request, _ => undefined).environment.lookup,
  name => `\`${name}\``,
)('looking up environment variables', [
  ['NAME', option.makeSome('Alice')],
  ['OTHER_NAME', option.none],
])
