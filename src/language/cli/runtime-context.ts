import option, { type Option } from '@matt.kantor/option'
import { parseArgs } from 'node:util'
import type { RuntimeContext } from '../runtime.js'
import { prettyJson } from '../unparsing.js'
import { writeOutput } from './output.js'

export const runtimeContextFromProcess = (
  process: NodeJS.Process,
): RuntimeContext => ({
  arguments: {
    lookup: key =>
      asString(
        parseArgs({
          args: process.argv,
          strict: false,
          options: { [key]: { type: 'string' } },
        }).values[key],
      ),
  },
  environment: { lookup: key => asString(process.env[key]) },
  log: value => {
    writeOutput(process.stderr, prettyJson, value)
  },
})

const asString = (value: unknown): Option<string> =>
  typeof value === 'string' ? option.makeSome(value) : option.none
