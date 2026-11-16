import either, { type Either } from '@matt.kantor/either'
import option from '@matt.kantor/option'
import assert from 'node:assert'
import test, { suite } from 'node:test'
import { compile } from './language/compiling.js'
import { defaultConfiguration } from './language/configuration.js'
import type {
  CompilationError,
  ParseError,
  RuntimeError,
} from './language/errors.js'
import {
  emptyExpressionSpans,
  type Atom,
  type Molecule,
  type SyntaxTree,
} from './language/parsing.js'
import { parse } from './language/parsing/parser.js'
import { evaluate, type RuntimeContext } from './language/runtime.js'
import {
  inlinePlz,
  prettyPlz,
  unparse,
  type Notation,
} from './language/unparsing.js'
import * as orderedRecord from './ordered-record.js'
import type { JsonValue } from './utility-types.js'

// Disable colors. This yields more readable test failure messages, at the cost
// of not being able to test colors.
delete process.env['FORCE_COLOR']
process.env['NO_COLOR'] = 'true'

type EnvironmentOverrides = Readonly<Record<string, string | undefined>>

/**
 * Run `check` with `overrides` applied to `process.env`, restoring it after.
 * Anything rendered with `styleText` consults these at call time.
 */
export const withEnvironmentVariables = (
  overrides: EnvironmentOverrides,
  check: () => void,
): void => {
  const apply = (values: EnvironmentOverrides): void => {
    Object.entries(values).forEach(([name, value]) => {
      if (value === undefined) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete process.env[name]
      } else {
        process.env[name] = value
      }
    })
  }
  const originals = Object.fromEntries(
    Object.keys(overrides).map(name => [name, process.env[name]]),
  )
  apply(overrides)
  try {
    check()
  } finally {
    apply(originals)
  }
}

const testNameLengthLimit = 100

export const testCases =
  <Input, Output>(
    // Validate that `Output` is not a function. This avoids unsafe `typeof`
    // narrowing within the implementation.
    functionToTest: (
      input: Input,
    ) => Output extends UnknownFunction ? never : Output,
    getTestName: (input: Input) => string,
  ) =>
  (
    suiteName: string,
    cases: readonly (readonly [
      input: Input,
      check: Output | ((output: Output) => void),
    ])[],
  ) =>
    suite(suiteName, _ => {
      cases.forEach(([input, check]) => {
        const testName = getTestName(input)
        test(
          testName.length > testNameLengthLimit ?
            `${testName.slice(0, testNameLengthLimit - 1)}…`
          : testName,
          () => {
            const output: Output | ((output: Output) => void) =
              functionToTest(input)
            if (typeof check === 'function') {
              // This assertion is only safe because `Output` cannot be a
              // function.
              // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
              const callableCheck = check as (output: Output) => void
              callableCheck(output)
            } else {
              assert.deepEqual(output, check)
            }
          },
        )
      })
    })

export const toSyntaxTree = (input: JsonValue): SyntaxTree =>
  typeof input === 'string' ? input
  : input === null || typeof input !== 'object' ? String(input)
  : orderedRecord.make(
      Object.entries(input).map(([key, value]) => [key, toSyntaxTree(value)]),
    )

export const valueAtKeyPath = (
  value: Atom | Molecule,
  keyPath: readonly string[],
): Atom | Molecule | undefined =>
  keyPath.reduce<Atom | Molecule | undefined>(
    (valueSoFar, key) =>
      valueSoFar === undefined || typeof valueSoFar === 'string' ?
        undefined
      : option.match(orderedRecord.get(valueSoFar, key), {
          none: _ => undefined,
          some: propertyValue => propertyValue,
        }),
    value,
  )

export const compileWithoutSpans = (syntaxTree: SyntaxTree) =>
  compile(defaultConfiguration)(syntaxTree, emptyExpressionSpans)

export const testRuntimeContext: RuntimeContext = {
  arguments: { lookup: _ => option.none },
  environment: {
    lookup: key => (key === 'PATH' ? option.makeSome('/bin') : option.none),
  },
  log: _ => undefined,
}

export const parseAndCompileAndRun = (input: string): ProgramResult => {
  const syntaxTree = parse(input)
  const program = either.flatMap(syntaxTree, compileWithoutSpans)
  const runtimeOutput = either.flatMap(
    program,
    evaluate(defaultConfiguration, testRuntimeContext),
  )
  return runtimeOutput
}

export const compileAndRun = testCases(
  parseAndCompileAndRun,
  input => `running \`${input}\``,
)

const compileToInlinePlzExactly = testCases(
  (input: string) =>
    either.flatMap(either.flatMap(parse(input), compileWithoutSpans), output =>
      unparse(output, inlinePlz),
    ),
  input => `compiling \`${input}\``,
)

export const compileToInlinePlz = (
  suiteName: string,
  cases: Parameters<typeof compileToInlinePlzExactly>[1],
) =>
  compileToInlinePlzExactly(
    suiteName,
    cases.map(([input, check]) => [
      input,
      typeof check === 'function' ? check : (
        either.flatMap(check, expected =>
          either.flatMap(parse(expected), syntaxTree =>
            unparse(syntaxTree, inlinePlz),
          ),
        )
      ),
    ]),
  )

const unparseAndRoundtripWithMultipleNotations = <Error, Value>(
  f: (input: string) => Either<Error, Value>,
) => {
  const roundtripper = unparseAndRoundtripWithSpecificNotation(f)
  return (value: Atom | Molecule) => {
    const unparseAndRoundtripValue = roundtripper(value)
    const roundtrippedOutputs = either.flatMap(
      unparseAndRoundtripValue(prettyPlz),
      outputFromPretty =>
        either.map(
          unparseAndRoundtripValue(inlinePlz),
          outputFromInline => [outputFromPretty, outputFromInline] as const,
        ),
    )
    return either.flatMap(
      roundtrippedOutputs,
      ([outputFromPretty, outputFromInline]) =>
        either.map(
          either.tryCatch(() => {
            assert.deepEqual(outputFromPretty, outputFromInline)
          }),
          _ => outputFromPretty,
        ),
    )
  }
}

const unparseAndRoundtripWithSpecificNotation =
  <Error, Value>(f: (input: string) => Either<Error, Value>) =>
  (value: Atom | Molecule) =>
  (notation: Notation) =>
    either.flatMap(unparse(value, notation), f)

export const unparseAndRoundtrip = unparseAndRoundtripWithMultipleNotations(
  parseAndCompileAndRun,
)

export const unparseAndRoundtripSyntaxTree =
  unparseAndRoundtripWithMultipleNotations(parse)

export type ProgramResult = Either<
  ParseError | CompilationError | RuntimeError,
  Atom | Molecule
>

type UnknownFunction = (...args: never) => unknown
