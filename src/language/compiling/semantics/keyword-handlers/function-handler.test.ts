import either from '@matt.kantor/either'
import option from '@matt.kantor/option'
import assert from 'node:assert'
import {
  compileAndRun,
  compileToInlinePlz,
  testCases,
} from '../../../../test-utilities.test.js'
import {
  defaultConfiguration,
  type Configuration,
} from '../../../configuration.js'
import { parse } from '../../../parsing/parser.js'
import {
  applyKeyPathToSemanticGraph,
  containsAnyUnelaboratedNodes,
  elaborateWithContext,
  isFunctionNode,
  makeFunctionExpression,
  makeInitialElaborationContext,
  stringifyKeyPathForInternalUse,
  type ApplicationChainEntry,
} from '../../../semantics.js'
import { keywordHandlers } from '../keywords.js'
import { elaborationSuite } from '../test-utilities.test.js'

elaborationSuite('@function', [
  [
    { 0: '@function', 1: { 0: 'not a function' } },
    output => {
      assert(either.isLeft(output))
    },
  ],
  [
    { 0: '@function', 1: { 0: 'x', 1: { 0: '@lookup', 1: { 0: 'x' } } } },
    elaboratedFunction => {
      assert(!either.isLeft(elaboratedFunction))
      assert(isFunctionNode(elaboratedFunction.value))
      assert.deepEqual(
        elaboratedFunction.value.parameterName,
        option.makeSome('x'),
      )
      assert.deepEqual(
        elaboratedFunction.value.serialize(),
        either.makeRight({
          0: '@function',
          1: { parameter: 'x', body: { 0: '@lookup', 1: { key: 'x' } } },
        }),
      )
      assert.deepEqual(
        elaboratedFunction.value.signature.parameter.kind,
        'parameter',
      )
      assert.deepEqual(
        elaboratedFunction.value.signature.return,
        elaboratedFunction.value.signature.parameter,
      )
    },
  ],
  [
    {
      0: '@function',
      1: {
        0: { x: 'an arbitrary type' },
        1: { 0: '@lookup', 1: { 0: 'x' } },
      },
    },
    elaboratedFunction => {
      assert(!either.isLeft(elaboratedFunction))
      assert(isFunctionNode(elaboratedFunction.value))
      assert.deepEqual(
        elaboratedFunction.value.parameterName,
        option.makeSome('x'),
      )
      assert.deepEqual(
        elaboratedFunction.value.serialize(),
        either.makeRight({
          0: '@function',
          1: {
            parameter: { x: 'an arbitrary type' },
            body: { 0: '@lookup', 1: { key: 'x' } },
          },
        }),
      )
      const parameterType = elaboratedFunction.value.signature.parameter
      if (parameterType.kind !== 'parameter') {
        assert.fail(
          `expected a type parameter, but got a ${parameterType.kind} type`,
        )
      } else {
        assert.deepEqual(parameterType.name, 'x')
        const constraint = parameterType.constraint.assignableTo
        assert.deepEqual(constraint.kind, 'union')
        assert.deepEqual(
          constraint.kind === 'union' ? constraint.members : undefined,
          new Set(['an arbitrary type']),
        )
        assert.deepEqual(
          elaboratedFunction.value.signature.return,
          parameterType,
        )
      }
    },
  ],
  [
    {
      0: '@function',
      1: {
        parameter: '_',
        body: {
          0: '@apply',
          1: {
            function: {
              0: '@apply',
              1: {
                function: { 0: '@lookup', 1: { key: '+' } },
                argument: '1',
              },
            },
            argument: '2',
          },
        },
      },
    },
    elaboratedFunction => {
      assert(!either.isLeft(elaboratedFunction))
      assert(isFunctionNode(elaboratedFunction.value))
      assert.deepEqual(
        elaboratedFunction.value.serialize(),
        either.makeRight({ 0: '@function', 1: { parameter: '_', body: '3' } }),
      )
    },
  ],
])

const elaborateWithApplicationsInFlight = ({
  program,
  applicationChain,
  applicationsAreSpeculative,
  configuration,
}: {
  readonly program: string
  readonly description: string
  readonly applicationChain: readonly ApplicationChainEntry[]
  readonly applicationsAreSpeculative: boolean
  readonly configuration: Configuration
}) =>
  either.flatMap(parse(program), syntaxTree =>
    elaborateWithContext(syntaxTree, {
      ...makeInitialElaborationContext(
        configuration,
        syntaxTree,
        keywordHandlers,
      ),
      applicationChain,
      applicationsAreSpeculative: applicationsAreSpeculative || undefined,
    }),
  )

const programApplyingF = '{ f: (n: :Integer) => :n, main: :f(1) }'
const arbitraryFunctionExpression = makeFunctionExpression('_', '_')

/** Applications of functions other than the one under test. */
const applicationChainOfOtherFunctions: readonly ApplicationChainEntry[] =
  Array.from(
    { length: defaultConfiguration.speculativeApplicationDepthLimit },
    (_element, index) => ({
      locationKey: stringifyKeyPathForInternalUse([`otherFunction${index}`]),
      expression: arbitraryFunctionExpression,
      speculative: true,
    }),
  )

testCases(
  elaborateWithApplicationsInFlight,
  ({ program, description }) => `elaborating \`${program}\` ${description}`,
)('application limits with applications already in flight', [
  [
    {
      program: programApplyingF,
      description: 'with a speculative application of `f` already in flight',
      applicationChain: [
        {
          locationKey: stringifyKeyPathForInternalUse(['f']),
          expression: arbitraryFunctionExpression,
          speculative: true,
        },
      ],
      configuration: defaultConfiguration,
      applicationsAreSpeculative: true,
    },
    output => {
      // The application of `f` is deferred.
      assert(either.isRight(output))
      assert(containsAnyUnelaboratedNodes(output.value))
    },
  ],

  [
    {
      program: programApplyingF,
      description: 'with the speculation fuel spent',
      applicationChain: applicationChainOfOtherFunctions,
      configuration: defaultConfiguration,
      applicationsAreSpeculative: true,
    },
    output => {
      // The application of `f` is deferred.
      assert(either.isRight(output))
      assert(containsAnyUnelaboratedNodes(output.value))
    },
  ],

  [
    {
      program: programApplyingF,
      description:
        'with the speculation fuel spent but the application demanded',
      applicationChain: applicationChainOfOtherFunctions,
      configuration: defaultConfiguration,
      applicationsAreSpeculative: false,
    },
    output => {
      // The return value of `f` was demanded so it's not deferred.
      assert(either.isRight(output))
      assert(!containsAnyUnelaboratedNodes(output.value))
      assert.deepEqual(
        applyKeyPathToSemanticGraph(output.value, ['main']),
        option.makeSome('1'),
      )
    },
  ],

  [
    {
      program: '{ f: (n: :Integer) => :f(:n), main: :f(1) }',
      description: 'with a demanded budget of 3',
      applicationChain: [],
      configuration: {
        ...defaultConfiguration,
        demandedApplicationDepthLimit: 3,
      },
      applicationsAreSpeculative: false,
    },
    output => {
      // The return value of `f` was demanded, but we've hit the depth limit.
      assert(either.isLeft(output))
      assert.deepEqual(output.value.kind, 'panic')
      assert.match(
        output.value.message,
        /evaluation did not terminate: exceeded 3 /,
      )
    },
  ],
])

compileAndRun('type parameters of functions which call themselves', [
  [
    `{
      f: (a: { n: :Integer, b: ?t }) => @if {
        :a.n > 0
        then: :f({ n: 0, b: text })
        else: ((c: :t) => :c)(:a.b)
      }
      main: :f({ n: 1, b: 1 })
    }.main`,
    either.makeRight('text'),
  ],
])

compileToInlinePlz('results of calls, statically', [
  [
    `{
      twice: (f: :Integer ~> :Integer) => (n: :Integer) => :f(:f(:n))
      add1: (n: :Integer) => :n + 1
      add2: :twice(:add1)
    }`,
    either.makeRight(`{
      twice: (f: :Integer ~> :Integer) => (n: :Integer) => :f(:f(:n))
      add1: (n: :Integer) => :n integer.add 1
      add2: :twice(:add1)
    }`),
  ],

  [
    `{
      compose: (f: :Integer ~> :Integer) => (g: :Integer ~> :Integer) =>
        (n: :Integer) => :f(:g(:n))
      f: (n: :Integer) => :n + 1
      g: (n: :Integer) => :n * 2
      h: :compose(:g)(:f)
    }`,
    either.makeRight(`{
      compose: (f: :Integer ~> :Integer) => (g: :Integer ~> :Integer) =>
        (n: :Integer) => :f(:g(:n))
      f: (n: :Integer) => :n integer.add 1
      g: (n: :Integer) => :n integer.multiply 2
      h: :compose(:g)(:f)
    }`),
  ],

  [
    `{
      wrap: (f: :Integer ~> :Integer) => { g: (n: :Integer) => :f(:n) }
      add1: (n: :Integer) => :n + 1
      a: :wrap(:add1)
    }`,
    either.makeRight(`{
      wrap: (f: :Integer ~> :Integer) => { g: (n: :Integer) => :f(:n) }
      add1: (n: :Integer) => :n integer.add 1
      a: { g: :wrap(:add1).g }
    }`),
  ],

  [
    `{
      f: (a: ?t) => (b: :t) => :b
      g: :f(1)
    }`,
    either.makeRight(`{
      f: (a: ?t) => (b: :t) => :b
      g: :f(1)
    }`),
  ],

  [
    `{
      countdown: (n: :Integer) => (a: :Integer) => @if {
        :n > 0
        then: :countdown(:n - 1)(:a)
        else: done
      }
      f: :countdown(2)
    }`,
    either.makeRight(`{
      countdown: (n: :Integer) => (a: :Integer) => @if {
        condition: :n integer.is_greater_than 0
        then: :countdown(:n integer.subtract 1)(:a)
        else: done
      }
      f: (a: :Integer) => :countdown(1)(:a)
    }`),
  ],

  [
    `{
      g: (f: :Atom ~> :Atom) => {
        a: @runtime { context => :f(:context.program.start_time) }
      }
      id: (b: :Atom) => :b
      c: :g(:id)
    }`,
    either.makeRight(`{
      g: (f: :Atom ~> :Atom) => {
        a: @runtime { context => :f(:context.program.start_time) }
      }
      id: (b: :Atom) => :b
      c: :g((b: :Atom) => :b)
    }`),
  ],

  [
    `{
      make: (f: :Something ~> { g: :Something ~> :Something }) =>
        (a: :Something) => {
          b: { result: :f(:a), other: :later }
          later: { h: (c: :Something) => :c, d: :h(:a) }
          g: (c: :Something) => :f(:c)
        }
      base: (c: :Something) => { g: (d: :Something) => from_base }
      inner: :make(:base)
      outer: :make(:inner)
      main: :outer(go).b.result.g(go)
    }.main`,
    either.makeRight('{ g: (d: :Something) => from_base }'),
  ],
])

compileAndRun('results of calls', [
  [
    `{
      twice: (f: :Integer ~> :Integer) => (n: :Integer) => :f(:f(:n))
      add2: :twice((n: :Integer) => :n + 1)
      main: @runtime { context => :add2(5) }
    }.main`,
    either.makeRight('7'),
  ],

  [
    `{
      compose: (f: :Something ~> :Something) => (g: :Something ~> :Something) =>
        (a: :Something) => :f(:g(:a))
      f: (a: :Something) => f_result
      g: (a: :Something) => g_result
      h: :compose(:g)(:f)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('g_result'),
  ],

  [
    `{
      wrap: (f: :Integer ~> :Integer) => { g: (n: :Integer) => :f(:n) }
      a: :wrap((n: :Integer) => :n + 1)
      main: @runtime { context => :a.g(1) }
    }.main`,
    either.makeRight('2'),
  ],

  [
    `{
      f: (a: ?t) => (b: :t) => :b
      g: :f(1)
      main: @runtime { context => :g(1) }
    }.main`,
    either.makeRight('1'),
  ],

  [
    `{
      f: (a: :Atom) => {
        capture: (b: :Atom) => :a
        shadowed: (a: :Atom) => :capture(ignored)
      }
      main: :f(outer).shadowed(inner)
    }.main`,
    either.makeRight('outer'),
  ],

  [
    `{
      compose: (f: :Integer ~> :Integer) => (g: :Integer ~> :Integer) =>
        (n: :Integer) => :f(:g(:n))
      h: (n: :Integer) => @if { :n > 10, then: :n, else: :h(:n * 2) }
      a: :compose((n: :Integer) => :h(:n))
      b: { h: 5, c: :a((n: :Integer) => :n + 1) }
      main: @runtime { context => :b.c(1) }
    }.main`,
    either.makeRight('16'),
  ],

  [
    `{
      g: (f: :Atom ~> :Atom) => {
        a: @runtime { context => :f(:context.program.start_time) }
      }
      id: (b: :Atom) => :b
      c: :g(:id)
      main: @runtime { context => :c.a }
    }.main`,
    output => {
      assert(either.isRight(output))
      assert(typeof output.value === 'string')
    },
  ],

  [
    `{
      f: (f: :Something ~> :Something) => (a: :Something) => :f(:a)
      g: (a: :Something) => g_result
      h: :f(:g)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('g_result'),
  ],

  [
    `{
      f: (a: { n: :Integer, g: :Something ~> :Something }) => @if {
        condition: :a.n > 0
        then: { inner: :f({ n: :a.n - 1, g: (b: :Something) => inner }) }
        else: (b: :Something) => :a.g(:b)
      }
      c: :f({ n: 1, g: (b: :Something) => outer })
      main: @runtime { context => :c.inner(:context) }
    }.main`,
    either.makeRight('inner'),
  ],
])

compileAndRun('results of calls made by the standard library', [
  [
    `{
      twice: (f: :Something ~> :Something) => (a: :Something) => :f(:f(:a))
      mark: (a: :Something) => marked
      h: :apply(:mark)(:twice)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],

  [
    `{
      h: :match({
        a: (f: :Something ~> :Something) => (b: :Something) => :f(:b)
      })({
        tag: a
        value: (c: :Something) => marked
      })
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],

  [
    `{
      twice: (f: :Something ~> :Something) => (a: :Something) => :f(:f(:a))
      mark: (a: :Something) => marked
      id: (g: :Something ~> :Something) => :g
      h: (:id >> :twice)(:mark)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],

  // The first function's result is passed to the second.
  [
    `{
      twice: (f: :Something ~> :Something) => (a: :Something) => :f(:f(:a))
      mark: (a: :Something) => marked
      h: (:twice >> :identity)(:mark)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],

  [
    `{
      twice: (f: :Something ~> :Something) => (a: :Something) => :f(:f(:a))
      b: :option.flat_map(
        (f: :Something ~> :Something) => :option.make_some(:twice(:f))
      )(
        :option.make_some((a: :Something) => marked)
      )
      main: @runtime { context =>
        :match({
          some: (g: :Something ~> :Something) => :g(:context)
          none: _ => 0
        })(:b)
      }
    }.main`,
    either.makeRight('marked'),
  ],

  [
    `{
      twice: (f: :Something ~> :Something) => (a: :Something) => :f(:f(:a))
      b: :option.map((f: :Something ~> :Something) => :twice(:f))(
        :option.make_some((a: :Something) => marked)
      )
      main: @runtime { context =>
        :match({
          some: (g: :Something ~> :Something) => :g(:context)
          none: _ => 0
        })(:b)
      }
    }.main`,
    either.makeRight('marked'),
  ],

  // `value` would find the `value` of the option around the closure.
  [
    `{
      value: (a: :Something) => value_result
      f: (n: :Integer) => (a: :Something) => :value(:a)
      b: :option.map(:f)(:option.make_some(1))
      main: @runtime { context =>
        :match({
          some: (g: :Something ~> :Something) => :g(:context)
          none: _ => 0
        })(:b)
      }
    }.main`,
    either.makeRight('value_result'),
  ],

  [
    `{
      twice: (f: :Something ~> :Something) => (a: :Something) => :f(:f(:a))
      mark: (a: :Something) => marked
      h: :apply(:mark)(:twice >> :identity)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],

  [
    `{
      twice: (f: :Something ~> :Something) => (a: :Something) => :f(:f(:a))
      mark: (a: :Something) => marked
      h: :match({
        b: (g: :Something ~> :Something) => :apply(:g)(:twice)
      })({ tag: b, value: :mark })
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],

  // The case's result has a keyword expression using `f`, so the call is
  // deferred to the runtime pass.
  [
    `{
      a: :match({
        b: (f: :Atom ~> :Atom) => {
          c: @runtime { context => :f(:context.program.start_time) }
        }
      })({
        tag: b
        value: (d: :Atom) => :d
      })
      main: @runtime { context => :a.c }
    }.main`,
    output => {
      assert(either.isRight(output))
      assert(typeof output.value === 'string')
    },
  ],
])

compileToInlinePlz(
  'results of calls made by the standard library, statically',
  [
    [
      `{
        value: (a: :Integer) => :a + 1
        f: (n: :Integer) => (a: :Integer) => :value(:a)
        b: :option.map(:f)(:option.make_some(1))
      }`,
      either.makeRight(`{
        value: (a: :Integer) => :a integer.add 1
        f: (n: :Integer) => (a: :Integer) => :value(:a)
        b: {
          tag: some
          value: :option.map(:f)(:option.make_some(1)).value
        }
      }`),
    ],
  ],
)
