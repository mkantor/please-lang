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

compileToInlinePlz('results of calls, statically', [
  [
    '{ twice: (f: :Integer ~> :Integer) => (x: :Integer) => :f(:f(:x)), inc: (n: :Integer) => :n + 1, add2: :twice(:inc) }',
    either.makeRight(
      '{ twice: (f: :Integer ~> :Integer) => (x: :Integer) => :f(:f(:x)), inc: (n: :Integer) => :n integer.add 1, add2: :twice(:inc) }',
    ),
  ],
  [
    '{ compose: (f: :Integer ~> :Integer) => (g: :Integer ~> :Integer) => (x: :Integer) => :f(:g(:x)), f: (n: :Integer) => :n + 1, g: (n: :Integer) => :n * 2, h: :compose(:g)(:f) }',
    either.makeRight(
      '{ compose: (f: :Integer ~> :Integer) => (g: :Integer ~> :Integer) => (x: :Integer) => :f(:g(:x)), f: (n: :Integer) => :n integer.add 1, g: (n: :Integer) => :n integer.multiply 2, h: :f compose :g }',
    ),
  ],
  [
    '{ pair: (a: :Integer ~> :Integer) => { apply: (x: :Integer) => :a(:x) }, inc: (n: :Integer) => :n + 1, p: :pair(:inc) }',
    either.makeRight(
      '{ pair: (a: :Integer ~> :Integer) => { apply: (x: :Integer) => :a(:x) }, inc: (n: :Integer) => :n integer.add 1, p: { apply: :pair(:inc).apply } }',
    ),
  ],
  [
    '{ make: (first: ?a) => (second: :a) => :second, f: :make(1) }',
    either.makeRight(
      '{ make: (first: ?a) => (second: :a) => :second, f: :make(1) }',
    ),
  ],
  [
    '{ countdown: (n: :Integer) => (u: :Integer) => @if { :n > 0, then: :countdown(:n - 1)(:u), else: done }, r: :countdown(2) }',
    either.makeRight(
      '{ countdown: (n: :Integer) => (u: :Integer) => @if { condition: :n integer.is_greater_than 0, then: :u countdown (:n integer.subtract 1), else: done }, r: (u: :Integer) => :u countdown 1 }',
    ),
  ],
  [
    '{ mk: (f: :Atom ~> :Atom) => { r: @runtime { context => :f(:context.program.start_time) } }, id: (a: :Atom) => :a, x: :mk(:id) }',
    either.makeRight(
      '{ mk: (f: :Atom ~> :Atom) => { r: @runtime { context => :f(:context.program.start_time) } }, id: (a: :Atom) => :a, x: :mk((a: :Atom) => :a) }',
    ),
  ],
  [
    `{
      mk: (f: :Something ~> { k: :Something ~> :Something }) => (u: :Something) => {
        c: { result: :f(:u), other: :later }
        later: { h: (n: :Something) => :n, v: :h(:u) }
        k: (a: :Something) => :f(:a)
      }
      fB: (n: :Something) => { k: (z: :Something) => fB_marker }
      B: :mk(:fB)
      A: :mk(:B)
      main: :A(go).c.result.k(go)
    }.main`,
    either.makeRight('{ k: (z: :Something) => fB_marker }'),
  ],
])

compileAndRun('results of calls', [
  [
    `{
      twice: (f: :Integer ~> :Integer) => (x: :Integer) => :f(:f(:x))
      add2: :twice((n: :Integer) => :n + 1)
      main: @runtime { context => :add2(5) }
    }.main`,
    either.makeRight('7'),
  ],
  [
    `{
      compose: (f: :Something ~> :Something) => (g: :Something ~> :Something) => (x: :Something) => :f(:g(:x))
      f: (n: :Something) => f_result
      g: (n: :Something) => g_result
      h: :compose(:g)(:f)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('g_result'),
  ],
  [
    `{
      pair: (a: :Integer ~> :Integer) => { apply: (x: :Integer) => :a(:x) }
      p: :pair((n: :Integer) => :n + 1)
      main: @runtime { context => :p.apply(1) }
    }.main`,
    either.makeRight('2'),
  ],
  [
    `{
      make: (first: ?a) => (second: :a) => :second
      f: :make(1)
      main: @runtime { context => :f(1) }
    }.main`,
    either.makeRight('1'),
  ],
  [
    `{
      f: (x: :Atom) => {
        capture: (n: :Atom) => :x
        shadowed: (x: :Atom) => :capture(ignored)
      }
      main: :f(outer).shadowed(inner)
    }.main`,
    either.makeRight('outer'),
  ],
  [
    `{
      compose: (f: :Integer ~> :Integer) => (g: :Integer ~> :Integer) => (x: :Integer) => :f(:g(:x))
      top: (n: :Integer) => @if { :n > 10, then: :n, else: :top(:n * 2) }
      c1: :compose((n: :Integer) => :top(:n))
      m: { top: 5, h: :c1((n: :Integer) => :n + 1) }
      main: @runtime { context => :m.h(1) }
    }.main`,
    either.makeRight('16'),
  ],
  [
    `{
      mk: (f: :Atom ~> :Atom) => { r: @runtime { context => :f(:context.program.start_time) } }
      id: (a: :Atom) => :a
      x: :mk(:id)
      main: @runtime { context => :x.r }
    }.main`,
    output => {
      assert(either.isRight(output))
      assert(typeof output.value === 'string')
    },
  ],
  [
    `{
      f: (f: :Something ~> :Something) => (x: :Something) => :f(:x)
      inc: (n: :Something) => inc_result
      g: :f(:inc)
      main: @runtime { context => :g(:context) }
    }.main`,
    either.makeRight('inc_result'),
  ],
  [
    `{
      f: (p: { k: :Integer, g: :Something ~> :Something }) => @if {
        condition: :p.k > 0
        then: { inner: :f({ k: :p.k - 1, g: (a: :Something) => inner }) }
        else: (a: :Something) => :p.g(:a)
      }
      x: :f({ k: 1, g: (a: :Something) => outer })
      main: @runtime { context => :x.inner(:context) }
    }.main`,
    either.makeRight('inner'),
  ],
])

// Calls made by the standard library write their results where the standard
// library function's result ends up.
compileAndRun('results of calls made by the standard library', [
  [
    `{
      twice: (f: :Something ~> :Something) => (x: :Something) => :f(:f(:x))
      mark: (n: :Something) => marked
      h: :apply(:mark)(:twice)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],
  [
    `{
      r: :match({ a: (f: :Something ~> :Something) => (x: :Something) => :f(:x) })({
        tag: a
        value: (n: :Something) => marked
      })
      main: @runtime { context => :r(:context) }
    }.main`,
    either.makeRight('marked'),
  ],
  [
    `{
      twice: (f: :Something ~> :Something) => (x: :Something) => :f(:f(:x))
      mark: (n: :Something) => marked
      id: (g: :Something ~> :Something) => :g
      h: (:id >> :twice)(:mark)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],
  // The first function's result is passed to the second.
  [
    `{
      twice: (f: :Something ~> :Something) => (x: :Something) => :f(:f(:x))
      mark: (n: :Something) => marked
      h: (:twice >> :identity)(:mark)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],
  [
    `{
      twice: (f: :Something ~> :Something) => (x: :Something) => :f(:f(:x))
      r: :option.flat_map((f: :Something ~> :Something) => :option.make_some(:twice(:f)))(
        :option.make_some((n: :Something) => marked)
      )
      main: @runtime {
        context => :match({ some: (g: :Something ~> :Something) => :g(:context), none: _ => 0 })(:r)
      }
    }.main`,
    either.makeRight('marked'),
  ],
  [
    `{
      twice: (f: :Something ~> :Something) => (x: :Something) => :f(:f(:x))
      r: :option.map((f: :Something ~> :Something) => :twice(:f))(
        :option.make_some((n: :Something) => marked)
      )
      main: @runtime {
        context => :match({ some: (g: :Something ~> :Something) => :g(:context), none: _ => 0 })(:r)
      }
    }.main`,
    either.makeRight('marked'),
  ],
  // `value` would find the `value` of the option around the closure.
  [
    `{
      value: (n: :Something) => value_result
      mk: (u: :Integer) => (y: :Something) => :value(:y)
      r: :option.map(:mk)(:option.make_some(1))
      main: @runtime {
        context => :match({ some: (g: :Something ~> :Something) => :g(:context), none: _ => 0 })(:r)
      }
    }.main`,
    either.makeRight('value_result'),
  ],
  [
    `{
      twice: (f: :Something ~> :Something) => (x: :Something) => :f(:f(:x))
      mark: (n: :Something) => marked
      h: :apply(:mark)(:twice >> :identity)
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],
  [
    `{
      twice: (f: :Something ~> :Something) => (x: :Something) => :f(:f(:x))
      mark: (n: :Something) => marked
      h: :match({ a: (g: :Something ~> :Something) => :apply(:g)(:twice) })({ tag: a, value: :mark })
      main: @runtime { context => :h(:context) }
    }.main`,
    either.makeRight('marked'),
  ],
  // The case's result has a keyword expression using `f`, so the call is
  // deferred to the runtime pass.
  [
    `{
      r: :match({ a: (f: :Atom ~> :Atom) => { v: @runtime { context => :f(:context.program.start_time) } } })({
        tag: a
        value: (x: :Atom) => :x
      })
      main: @runtime { context => :r.v }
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
      '{ value: (n: :Integer) => :n + 1, mk: (u: :Integer) => (y: :Integer) => :value(:y), r: :option.map(:mk)(:option.make_some(1)) }',
      either.makeRight(
        '{ value: (n: :Integer) => :n integer.add 1, mk: (u: :Integer) => (y: :Integer) => :value(:y), r: { tag: some, value: (:option.make_some(1) option.map :mk).value } }',
      ),
    ],
  ],
)
