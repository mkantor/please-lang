import either, { type Either } from '@matt.kantor/either'
import assert from 'node:assert'
import * as orderedRecord from '../../ordered-record.js'
import { withPhantomData } from '../../phantom-data.js'
import {
  compileWithoutSpans,
  testCases,
  toSyntaxTree,
  valueAtKeyPath,
} from '../../test-utilities.test.js'
import type { JsonValue } from '../../utility-types.js'
import type { ElaborationError } from '../errors.js'
import type { Molecule } from '../parsing.js'
import { parse } from '../parsing/parser.js'
import type { Output } from '../semantics.js'

const success = (
  expectedOutput: JsonValue | Molecule,
): Either<ElaborationError, Output> =>
  either.makeRight(
    withPhantomData<never>()(
      orderedRecord.isOrderedRecord(expectedOutput) ? expectedOutput : (
        toSyntaxTree(expectedOutput)
      ),
    ),
  )

const canonicalizeAndCompile = (input: JsonValue) =>
  compileWithoutSpans(toSyntaxTree(input))

testCases(
  canonicalizeAndCompile,
  input => `compiling \`${JSON.stringify(input)}\``,
)('compiler', [
  ['Hello, world!', success('Hello, world!')],
  [
    {
      true1: true,
      true2: [
        '@apply',
        [['@index', [['@lookup', ['boolean']], ['not']]], false],
      ],
      false1: 'false',
      false2: [
        '@apply',
        [['@index', [['@lookup', ['boolean']], ['is']]], 'not a boolean'],
      ],
    },
    success({
      true1: 'true',
      true2: 'true',
      false1: 'false',
      false2: 'false',
    }),
  ],
  [
    ['@runtime', [['@lookup', ['identity']]]],
    success({
      0: '@runtime',
      1: { function: { 0: '@lookup', 1: { key: 'identity' } } },
    }),
  ],
  [
    [
      '@runtime',
      [
        [
          '@apply',
          [
            ['@lookup', ['identity']],
            ['@lookup', ['identity']],
          ],
        ],
      ],
    ],
    success({
      0: '@runtime',
      1: { function: { 0: '@lookup', 1: { key: 'identity' } } },
    }),
  ],
  [
    [['@lookup', ['compose']]],
    output => {
      assert(either.isLeft(output))
    },
  ],
  [
    ['@runtime', [['@index', [['@lookup', ['boolean']], ['not']]]]],
    output => {
      assert(either.isLeft(output))
      assert(output.value.kind === 'typeMismatch')
    },
  ],
  [
    [
      '@runtime',
      [
        [
          '@apply',
          [
            ['@lookup', ['identity']],
            ['@index', [['@lookup', ['boolean']], ['not']]],
          ],
        ],
      ],
    ],
    output => {
      assert(either.isLeft(output))
      assert(output.value.kind === 'typeMismatch')
    },
  ],
  [
    [
      '@runtime',
      [
        [
          '@apply',
          [
            [
              '@apply',
              [
                ['@lookup', ['flow']],
                ['@lookup', ['identity']],
              ],
            ],
            ['@lookup', ['identity']],
          ],
        ],
      ],
    ],
    success({
      0: '@runtime',
      1: {
        function: {
          0: '@apply',
          1: {
            function: {
              0: '@apply',
              1: {
                function: { 0: '@lookup', 1: { key: 'flow' } },
                argument: { 0: '@lookup', 1: { key: 'identity' } },
              },
            },
            argument: { 0: '@lookup', 1: { key: 'identity' } },
          },
        },
      },
    }),
  ],
  [
    ['@runtime', [['@index', [['@lookup', ['boolean']], ['not']]]]],
    output => {
      assert(either.isLeft(output))
      assert(output.value.kind === 'typeMismatch')
    },
  ],
  [
    {
      0: '@runtime',
      1: {
        function: {
          0: '@apply',
          1: {
            function: {
              0: '@index',
              1: {
                object: { 0: '@lookup', 1: { key: 'object' } },
                query: { 0: 'lookup' },
              },
            },
            argument: 'key which does not exist in runtime context',
          },
        },
      },
    },
    success({
      0: '@runtime',
      1: {
        function: {
          0: '@apply',
          1: {
            function: {
              0: '@index',
              1: {
                object: { 0: '@lookup', 1: { key: 'object' } },
                query: { 0: 'lookup' },
              },
            },
            argument: 'key which does not exist in runtime context',
          },
        },
      },
    }),
  ],
  [
    { a: ['@lookup', ['b']], b: ['@index', [[42], ['0']]] },
    success({ a: '42', b: '42' }),
  ],
])

const parseAndCompile = (input: string) =>
  either.flatMap(parse(input), compileWithoutSpans)

testCases(
  parseAndCompile,
  input => `parsing & compiling \`${JSON.stringify(input)}\``,
)('parser + compiler', [
  // NOTE: @runtime is used in many of these test cases to defer elaboration.
  // Otherwise some of these programs would reduce at compile time such that
  // they don't assert anything interesting (e.g. type inference; it's more
  // useful to test `(a => :a)(1) ~ 1` in an unelaborated form than what would
  // happen after compile-time evaluation: `1 ~ 1`).

  ['{ a: :b, b: :c, c: 42 }', success({ a: '42', b: '42', c: '42' })],

  [
    '{ a: false, b: { :a, a: true } }',
    success({ a: 'false', b: { 0: 'true', a: 'true' } }),
  ],

  ['{ a: :b, b: { 42 }.0 }', success({ a: '42', b: '42' })],

  ['{ a: :b, b: :identity(42) }', success({ a: '42', b: '42' })],

  [
    '{ m: { x: :g(:a), g: (n: :Integer) => :n }, a: :b, b: :identity(1) }',
    result => {
      assert(either.isRight(result))
      assert.deepEqual(valueAtKeyPath(result.value, ['m', 'x']), '1')
    },
  ],

  [
    '{ m: { n: 5, f: (n: :Integer) => :n, x: :f(:a) }, a: :b, b: :identity(1) }',
    result => {
      assert(either.isRight(result))
      assert.deepEqual(valueAtKeyPath(result.value, ['m', 'x']), '1')
    },
  ],

  [
    '{ a: @if { true, true, 42 }, :a }',
    success(
      orderedRecord.make([
        ['a', 'true'],
        ['0', 'true'],
      ]),
    ),
  ],

  [
    '{ a: @if { true, true, 42 }, b: :a, :b }',
    success(
      orderedRecord.make([
        ['a', 'true'],
        ['b', 'true'],
        ['0', 'true'],
      ]),
    ),
  ],

  [
    '{ a: :identity(1), b: :identity(2), :a, :b }',
    success(
      orderedRecord.make([
        ['a', '1'],
        ['b', '2'],
        ['0', '1'],
        ['1', '2'],
      ]),
    ),
  ],

  [
    '@runtime { _ => 42 ~ :Integer }',
    success({
      '0': '@runtime',
      '1': {
        function: {
          '0': '@function',
          '1': { parameter: '_', body: '42' },
        },
      },
    }),
  ],

  [
    '@runtime { _ => { some_integer: 42, same_integer: :some_integer ~ :Integer } }',
    success({
      '0': '@runtime',
      '1': {
        function: {
          '0': '@function',
          '1': {
            parameter: '_',
            body: { some_integer: '42', same_integer: '42' },
          },
        },
      },
    }),
  ],

  [
    '@runtime { context => :context.program.start_time ~ :Atom }',
    success({
      '0': '@runtime',
      '1': {
        function: {
          '0': '@function',
          '1': {
            parameter: 'context',
            body: {
              '0': '@index',
              '1': {
                object: {
                  '0': '@lookup',
                  '1': { key: 'context' },
                },
                query: {
                  '0': 'program',
                  '1': 'start_time',
                },
              },
            },
          },
        },
      },
    }),
  ],

  [
    '@runtime { _ => 42 ~ :Boolean }',
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '@runtime { context => :context.program.start_time ~ :Object }',
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '@runtime { context => { a: :context.program.start_time, :a ~ :Atom } }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '@runtime { context => :context.program.start_time } ~ :Atom',
    success({
      '0': '@runtime',
      '1': {
        function: {
          '0': '@function',
          '1': {
            parameter: 'context',
            body: {
              '0': '@index',
              '1': {
                object: {
                  '0': '@lookup',
                  '1': { key: 'context' },
                },
                query: {
                  '0': 'program',
                  '1': 'start_time',
                },
              },
            },
          },
        },
      },
    }),
  ],

  [
    '@runtime { context => :context.program.start_time } ~ :Atom',
    success({
      '0': '@runtime',
      '1': {
        function: {
          '0': '@function',
          '1': {
            parameter: 'context',
            body: {
              '0': '@index',
              '1': {
                object: {
                  '0': '@lookup',
                  '1': { key: 'context' },
                },
                query: {
                  '0': 'program',
                  '1': 'start_time',
                },
              },
            },
          },
        },
      },
    }),
  ],

  [
    '@runtime { context => { a: :context.program.start_time } ~ { a: :Atom } }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ a: @runtime { context => :context.program.start_time }, :a ~ :Atom }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '@runtime { context => { a: :context.program.start_time, b: :a, :b ~ :Atom } }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ a: @runtime { context => :context.program.start_time }, b: :a, :b ~ :Atom }',
    result => {
      assert(either.isRight(result))
    },
  ],

  ['@if { true, true, 42 } ~ :Boolean', success('true')],

  [
    '{ a: 42, b: :a, @runtime { _ => :b } ~ :Integer }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ a: 42, (_ => :a)(@runtime { _ => _ }) ~ :Integer }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ a: 42, b: _ => :a, c: :b(_) ~ :Integer }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ a: 42, b: _ => :a, :b(@runtime { _ => _ }) ~ :Integer }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ a: 42, b: _ => :a }.b(_) ~ :Integer',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ a: _ => 42, b: :a, :b(@runtime { _ => _ }) ~ :Integer }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '(_ => 42) ~ (:Something ~> :Integer)',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '(_ => 42) ~ (:Something ~> :Boolean)',
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '{ a: 42, f: _ => :a, @runtime { _ => :f } ~ (:Something ~> :Integer) }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ a: @if { true, true, 42 }, @runtime { _ => :a } ~ :Boolean }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ a: true, b: 42, @runtime { _ => @if { true, :a, :b } } ~ :Boolean }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '@if { @runtime { _ => true }, 1, "not an integer" } ~ :Integer',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `@if {
      @runtime { context =>
        :context.program.start_time atom.equals "arbitrary atom"
      }
      then: 1
      else: "not an integer"
    } ~ (1 | "not an integer")`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:boolean.not("not a boolean")`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `:boolean.not(@runtime { _ => "not a boolean" })`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `@runtime { _ => :integer.is_greater_than(1)(2) } ~ :Boolean`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `@runtime { _ => 1 |> :identity } ~ 1`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    ':identity(@runtime { _ => 1 }) ~ 1',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '{ f: :identity >> :identity, :f(@runtime { _ => 1 }) ~ 1 }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(:identity >> :identity)(@runtime { _ => 1 }) ~ 1`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    ':flow(@runtime { _ => "not a function" })',
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    // `:f` isn't necessarily a function, e.g. `:oops("not a function")` is a
    // legal call.
    '{ oops: f => :f(42) }',
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'invalidExpression')
    },
  ],

  [
    '(a => :a)(@runtime { _ => 1 }) ~ 1',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `@runtime { context => (a => :a)(:context.program.start_time) } ~ :Atom`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `@runtime { context => (a => :a)(:context.program.start_time) } ~ :Integer`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `@runtime { context => (a => :context.log(:a))(1) } ~ 1`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `@runtime { context => (a => :context.log(:a))(1) } ~ 2`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      integer_identity: @function {
        parameter: { a: :Integer }
        body: :a
      }
      :integer_identity("not an integer")
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `a => :a ~ :Boolean`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    // `:a` is a lookup of an unannotated parameter, so its inferred type is an
    // unconstrained type parameter, which is not assignable to `:Integer`. To
    // allow this program, Please could contextually type functions based on
    // their usage in `@apply`s.
    `(a => :integer.add(1)(:a))(1)`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `@if {
      @runtime { context =>
        :context.program.start_time atom.equals "arbitrary atom"
      }
      then: 42
      else: @panic
    } ~ :Integer`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `@if { @runtime { _ => true }, :boolean.not("not a boolean"), oops }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `@if { @runtime { _ => true }, "not a boolean" ~ :Boolean, oops }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ a: {}, @runtime { _ => :a.non_existent_property } }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `a => :a.non_existent_property`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ a: {}, @runtime { _ => @if { @runtime { _ => true }, :a.non_existent_property, oops } } }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ a: { b: {} }, @runtime { _ => :a.b.non_existent_property } }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ a: "not an object", @runtime { _ => :a.non_existent_property } }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ a: { b: 1 }, @runtime { _ => :a.non_existent_property.another_non_existent_property } }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ a: :identity, @runtime { _ => :a.non_existent_property } }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `@if { @runtime { _ => "not a boolean" }, a, b }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `@runtime { (context: "not the correct type") => {} }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `@runtime { (context: { program: { start_time: yesterday } }) => {} }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [`((a: :Integer) => :a)(42) ~ 42`, success('42')],

  [
    `{
      swap: (parameters: { :Something, :Something }) =>
        { :parameters.1, :parameters.0 }
    }.swap({ a, b }) ~ { b, a }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      constrain_function: (f: { a: :Atom } ~> :Atom) => :f({ a: hello })
      should_use_contextual_type: :constrain_function(x => :x.a)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (x: { a: :Something }) => {}
      :f({ a: a })
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      type: :Boolean
      f: (x: { a: :type }) => {}
      :f({ a: true })
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (x: 1 + 1) => {}
      :f(2)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      a: 2
      b: { a: 1, :a }
      :b.0 ~ 1
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(_ => (f: :Atom) => :f) ~ (:Something ~> (:Atom ~> :Atom))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(@runtime { _ =>
      { constrain_function: (f: { a: :Atom } ~> :Atom) => :f({ a: hello }) }
    }).constrain_function(x => :x.a) ~ :Atom`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '(_ => 42) ~ ((_: :Something) => :Integer)',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '(_ => 42) ~ ((_: :Something) => :Boolean)',
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '{ a: 42, f: _ => :a, :f ~ ((_: :Something) => :Integer) }',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '((a: :Boolean) => 42) ~ ((a: :Boolean) => :Integer)',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '((a: :Boolean) => :a) ~ ((a: :Boolean) => :Boolean)',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    '((a: :Boolean) => :boolean.not(:a)) ~ ((a: :Boolean) => :Boolean)',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    ':boolean.not ~ ((a: :Boolean) => :Boolean)',
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `((x: :Atom) => @if {
       @runtime { context => :context.program.start_time atom.equals foo }
       { deeper: :x }
       foo
     }) ~ ((y: :Atom) => { deeper: :y })`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      consume: (g: ((y: :Atom) => { deeper: :y })) =>
        @runtime { _ => :g(hello).deeper }
      :consume((x: :Atom) => @if {
        @runtime { context => :context.program.start_time atom.equals foo }
        { deeper: :x }
        foo
      })
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `((x: :Atom) => ({ deeper: :x } | foo)) ~ ((y: :Atom) => ({ deeper: :y } | foo))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `((x: :Atom) => @if {
       @runtime { context => :context.program.start_time atom.equals foo }
       { deeper: :x }
       foo
     }) ~ ((y: :Atom) => ({ deeper: :y } | foo))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(x: :Atom) => (:x ~ :x)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(x: :Atom) =>
      (@if {
         @runtime { context => :context.program.start_time atom.equals foo }
         :x
         foo
       } ~ (:x | foo))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(x: :Atom) => (:x ~ (:x | foo))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(x: :NaturalNumber) => (:x ~ (:Integer | foo))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `a => (x: (:a | :a)) => (:x ~ :a)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `a => b => (x: (:a | :a)) => (:x ~ :b)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      apply_to_1: (identity: (a => :a)) => :identity(1)
      :apply_to_1(:identity) ~ 1
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply_to_1:
        (integer_identity: (a: :Integer) => :a) => :integer_identity(1)
    }.apply_to_1(a => :a) ~ 1`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `((a: @runtime { _ => 1 } + 1) => _)(2)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      dynamically_constrained_identity: a => (f: :a ~> :a) => :f(:a)
      :dynamically_constrained_identity(a)(_a => a) ~ a
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      dynamically_constrained_identity: a => (f: :a ~> :a) => :f(:a)
      :dynamically_constrained_identity(a)(_a => oops)
      //                                         ^ not \`a\`
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      identity: a => :a
      id_of_42: :identity(42)
      :id_of_42 ~ 42
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      combine: a => b => { :a, :b }
      partial: :combine(1)
      :partial(true) ~ { 1, true }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      identity: a => :a
      id_alias: :identity
      :id_alias(42) ~ 42
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (x: @hole { name: t, constraint: { assignableTo: :Something } })
        => :x
      :f(42) ~ 42
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply: a => (f: :a ~> ?b) => :f(:a)
      ab: :apply(a)(:atom.append(b))
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply2: a => (f: :a ~> ?b) => (g: :b ~> ?c) => :g(:f(:a))
      :apply2(42)(_n => true)(_b => x) ~ x
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      pipe: (f: ?a ~> ?b) => (a: :a) => :f(:a)
      ab: :pipe(:atom.append(b))(a)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      pipe: (f: ?a ~> ?b) => (a: :a) => :f(:a)
      bad: :pipe(:integer.add(1))(a)
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (x: (?b: :Atom)) => :x
      :f(hello) ~ hello
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `((x: ?) => :x)(42) ~ 42`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      outer: a => (f: :a ~> ?b) => (g: :b ~> ?b) => :g
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(config: { x: ?a, y: ?a }) => :config`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'invalidExpression')
    },
  ],

  [
    `_ => @panic`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `@runtime { _ => @panic }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ a: :Nothing }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(x: :Nothing) => :x`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `_ => (@panic).x`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(x: :Nothing) => :x.x`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ obj: { a: 1, b: 2 }, get: (key: a | b) => :obj.:key ~ (1 | 2) }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ obj: { a: 1, b: 2 }, get: (key: a | b) => :obj.(:key) ~ 1 }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ x: { a: 1 }, y: :x.({}) }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (u: { x: 1 } | done) => :u.x
      r: :f(@runtime { _ => done }) ~ 1
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (u: { x: 1 } | { y: 2 }) => :u.x
      r: :f(@runtime { _ => { y: 2 } }) ~ 1
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      a: @if {
        @runtime { context => :context.program.start_time atom.equals x }
        { x: 1 }
        done
      }
      r: :a.x ~ 1
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ obj: { a: 1 }, get: (key: a | b) => :obj.:key }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ f: (u: { x: { deep: 1 } } | { x: 2 }) => :u.x.deep }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (a: { b: 1, c: :Integer } | { b: 2, c: :Integer }) => :a.b
      g: (d: 1 | 2) => :f({ b: :d, c: 5 })
      main: :g(2)
    }.main`,
    success('2'),
  ],

  [
    `{
      f: (a: { b: 1, c: :Integer } | { b: 2, c: :Integer }) => :a.b
      g: (d: :Boolean) => :f({ b: @if { :d, 1, 2 }, c: 5 })
      main: :g(false)
    }.main`,
    success('2'),
  ],

  [
    `{
      f: (u: { x: 1 } | { x: 2, y: 3 }) => :u.x
      r: :f(@runtime { _ => { x: 2, y: 3 } }) ~ (1 | 2)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      not: (a: :Boolean) => @if { :a, false, true }
      :not(@runtime { context =>
        :context.program.start_time atom.equals "arbitrary atom"
      }) ~ false
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      x: true
      f: _ => :x
      inner: {
        x: false
        :f(@runtime { _ => _ }) ~ true
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      x: true
      f: _ => @runtime { _ => :x }
      inner: {
        x: false
        :f(@runtime { _ => _ }) ~ true
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      lookup_within: (object: { a: :Something }) => :object.a
      :lookup_within(@runtime { _ => { a: true } }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      not: (a: :Boolean) => @if { :a, false, true }
      :not(@runtime { _ => false }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      lookup: (key: a | b) => { a: true, b: false }.:key
      :lookup(@runtime { _ => a }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      lookup: (key: a | b) => { a: { x: true }, b: { x: false } }.:key.x
      :lookup(@runtime { _ => a }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      lookup: (keys: { a | b, x | y }) =>
        { a: { x: true, y: false }, b: { x: false, y: false } }.(:keys.0).(:keys.1)
      :lookup(@runtime { _ => { a, x } }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      lookup: (key: a | b) => ({ a: { x: true }, b: { x: false } }.:key).x
      :lookup(@runtime { _ => a }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      lookup: (keys: { a | b, x | y }) =>
        ({ a: { x: true, y: false }, b: { x: false, y: false } }.(:keys.0)).(:keys.1)
      :lookup(@runtime { _ => { a, x } }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (first: a) => (second: b) =>
        (value: { a: { b: yes } }.:first.:second) => :value
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (first: a) => (second: b) =>
        (value: { a: { a: yes, b: no } }.:first.:second) => :value
      :f(@runtime { _ => a })(@runtime { _ => b })(no) ~ no
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (first: a) => (second: b) =>
        (value: { a: { a: yes, b: no } }.:first.:second) => :value
      :f(@runtime { _ => a })(@runtime { _ => b })(yes)
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      choose: (c: :Boolean) => (@if { :c, { x: yes }, { x: no } }).x
      :choose(@runtime { _ => true }) ~ yes
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (k: :Atom) => (@if { :atom.equals(a)(:k), { x: yes }, { x: no } }).x
      :f(@runtime { _ => a }) ~ yes
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      lookup: (key: a | b) => ({ x: 1, a: 2, b: 3 }.:key).x
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      lookup: (key: a | b) => ({ a: { x: true }, b: {} }.:key).x
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      not: (a: :Boolean) => @if { :a, false, true }
      :not(@runtime { _ => false }) ~ false
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      lookup: (key: a | b) => { a: true, b: false }.:key
      :lookup(@runtime { _ => b }) ~ true
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      count_down: (n: :Integer) =>
        @if { :n integer.equals 0, then: done, else: :count_down(:n - 1) }
      :count_down ~ (:Integer ~> done)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      count_down: (n: :Integer) =>
        @if { :n integer.equals 0, then: done, else: :count_down(:n - 1) }
      :count_down ~ (:Integer ~> nope)
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      even: (n: :Integer) =>
        @if { :n integer.equals 0, then: yes, else: :odd(:n - 1) }
      odd: (n: :Integer) =>
        @if { :n integer.equals 0, then: no, else: :even(:n - 1) }
      :even ~ (:Integer ~> yes | no)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (a: :Integer) => (callback: :Integer ~> :Integer) =>
        @if { :a integer.equals 0, then: done, else: :f(:a - 1)(n => :callback(:n)) }
      :f ~ (:Integer ~> (:Integer ~> :Integer) ~> done)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      accumulate: (state: {
        count: :NaturalNumber
        output: { [:Atom]: :Atom }
      }) => @if {
        :state.count > 2
        then: :state.output
        else: :accumulate({
          count: :state.count + 1
          output: :state.output object.overlay :object.from_property(:state.count)(x)
        })
      }
      :accumulate ~ ({ count: :NaturalNumber, output: { [:Atom]: :Atom } } ~> { [:Atom]: :Atom })
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ f: (g: :f) => :g }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      wrap: (n: :Integer) =>
        @if { :n integer.equals 0, then: done, else: { wrapped: :wrap(:n - 1) } }
      :wrap ~ (:Integer ~> done)
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      outer: (limit: :NaturalNumber) =>
        (@if { 1 integer.equals :limit, then: hello, else: world }) ~ 42
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      outer: (limit: :NaturalNumber) =>
        (@if { 1 integer.equals :limit, then: hello, else: world })
          ~ (hello | world)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      outer: (limit: :NaturalNumber) =>
        :integer.add(@if { 1 > :limit, then: hello, else: world })(1)
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      lookup_within: (object: (?o: { a: :Something })) => :object.a
      :lookup_within(@runtime { _ => { a: true } }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply_to_true: (f: :Something ~> :Something) => :f(true)
      :apply_to_true(@runtime { _ => a => :a }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply_to_true: (f: :Something ~> :Something) => :f(true)
      :apply_to_true(@runtime { _ => a => :a }) ~ false
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      apply_to_true: (f: (?g: :Something ~> :Something)) => :f(true)
      :apply_to_true(@runtime { _ => a => :a }) ~ true
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply_to_true: (f: (?g: :Something ~> :Something)) => :f(true)
      :apply_to_true(@runtime { _ => a => :a }) ~ false
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      apply_to_true: (f: (?g: :Something ~> :Something)) => :f(true)
      :apply_to_true(@runtime { _ => _ => false }) ~ false
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply_to_true: (f: :Something ~> :Something) => :f(true)
      first: x => _y => :x
      :apply_to_true(@runtime { _ => :first }) ~ (:Something ~> true)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply_to_true: (f: :Something ~> :Something) => :f(true)
      first: x => _y => :x
      :apply_to_true(@runtime { _ => :first }) ~ (:Something ~> false)
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      lookup_foo: (f: :Something ~> (?b: { foo: :Something })) => :f(true).foo
      :lookup_foo(@runtime { _ => _ => { foo: 42 } }) ~ 42
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      lookup_foo: (f: :Something ~> (?b: { foo: :Something })) => :f(true).foo
      :lookup_foo(@runtime { _ => _ => { foo: 42 } }) ~ 43
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ lookup_foo: (f: :Something ~> (?b: { foo: :Something })) => :f(true).bar }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      lookup_foo: a => (f: :a ~> (?b: { foo: :a })) => :f(:a).foo
      :lookup_foo(hello)(@runtime { _ => _ => { foo: hello } }) ~ hello
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `a => (x: (?b: :a)) => (:x ~ :a)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `a => (x: (?b: :a)) => (:b ~ :a)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `a => (x: (?b: { foo: :a })) => (:x ~ { foo: :a })`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `a => (x: (?b: :a)) => (:x ~ :Integer)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `a => (x: (?b: :a)) => (:b ~ :Integer)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ outer: a => (f: :a ~> ?b) => ((g: :f(:a)) => :g)(:f(:a)) }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(a: :Something) => (f: :a ~> :Something) => :f("an arbitrary value")`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      example: (a: :Something) => (f: :a ~> :Something) => :f("an arbitrary value")
      result: :example(@runtime { _ => 1 })((n: :Integer) => :integer.add(1)(:n))
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(f: ?a ~> ?b) => :f(true)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(f: ? ~> ?) => :f(true)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [':apply(1)(:identity)', success('1')],

  [':apply(1)((x: :Integer) => :x)', success('1')],

  [
    `{
      apply2: (a: ?t) => (f: :t ~> ?b) => :f(:a)
      r: :apply2(1)(:identity)
    }.r`,
    success('1'),
  ],

  [
    `{
      at_one: (f: :Something ~> :Something) => :f(1)
      inc: (n: :Integer) => :n + 1
      r: :apply(:inc)(:at_one)
    }.r`,
    success('2'),
  ],

  [
    `{
      twice: (f: :Integer ~> :Integer) => (x: :Integer) => :f(:f(:x))
      inc: (n: :Integer) => :n + 1
      r: :apply(:inc)(:twice)(5)
    }.r`,
    success('7'),
  ],

  [
    `(a: :Integer) => :apply(1)((x: :a) => :x)`,
    result => {
      // `1` isn't necessarily an `a`.
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `:apply("not an integer")((n: :Integer) => :n)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(a: :Integer) => :apply(1)((x: :a) => { p: :x, q: :identity })`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ k: (f: (b => :b)) => :f(1), r: :k(_ => hello) }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      get: (x: { a: :Integer }) => :x.a
      k: (b: :Boolean) => :get(@if { :b, then: { a: 1 }, else: { a: 2 } })
      r: :k(false)
    }.r`,
    success('2'),
  ],

  [
    `{
      get: (x: { a: ?t }) => :x.a
      k: (b: :Boolean) =>
        :get(@if { :b, then: { a: 1 }, else: { a: 2 } }) ~ (1 | 2)
      r: :k(true)
    }.r`,
    success('1'),
  ],

  [
    `{
      k: (a: :Integer) => (b: :Boolean) => {
        f: (y: { v: :a }) => :y.v
        r: :f(@if { :b, then: { v: :a }, else: { v: :a } })
      }.r
      s: :k(2)(true)
    }.s`,
    success('2'),
  ],

  [
    `{
      takes: (g: :Integer ~> :Integer) => :g(1)
      k: (b: :Boolean) =>
        :takes(@if { :b, then: (n: :Integer) => :n, else: (n: :Integer) => 0 })
      r: :k(false)
    }.r`,
    success('0'),
  ],

  [
    `{
      takes: (g: :Integer ~> :Integer) => :g(1)
      k: (b: :Boolean) => (h: :Integer ~> :Integer) =>
        :takes(@if { :b, then: :h, else: :h })
      r: :k(true)((n: :Integer) => :n + 1)
    }.r`,
    success('2'),
  ],

  [
    `{
      app: (g: ?a ~> ?b) => (x: :a) => :g(:x)
      k: (b: :Boolean) => (h: :Integer ~> :Integer) =>
        :app(@if { :b, then: :h, else: :h })(hello)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      get: (x: { a: :Integer }) => :x.a
      k: (v: { a: 1 } | { a: 2 }) => :get(:v)
      r: :k({ a: 2 })
    }.r`,
    success('2'),
  ],

  [
    `{
      compose: (f: :Integer ~> :Integer) => (g: :Integer ~> :Integer) =>
        (x: :Integer) => :f(:g(:x))
      rep: (n: :Integer) => (f: :Integer ~> :Integer) =>
        @if { :n > 0, then: :compose(:f)(:rep(:n - 1)(:f)), else: :f }
      inc: (n: :Integer) => :n + 1
      r: :rep(3)(:inc)(0)
    }.r`,
    success('4'),
  ],

  [
    `{
      get: (x: { a: :Integer }) => :x.a
      k: (b: :Boolean) => :get(@if { :b, then: { a: 1 }, else: { a: x } })
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      get: (x: { a: :Integer }) => :x.a
      k: (v: { a: 1 } | { a: x }) => :get(:v)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      get: (x: { a: :Integer }) => :x.a
      k: (b: :Boolean) => :get(@if { :b, then: { a: 1 }, else: 5 })
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      pair: (x: { a: ?t }) => (y: :t) => :y
      k: (b: :Boolean) =>
        :pair(@if { :b, then: { a: 1 }, else: { a: 2 } })(hello)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      takes: (f: ?a ~> :Integer) => 1
      r: :takes(:identity)
    }.r`,
    success('1'),
  ],

  [
    `{
      takes: (f: ?a ~> :Integer) => 1
      r: :takes((x: { k: ?b }) => :x.k)
    }.r`,
    success('1'),
  ],

  [
    `{
      increment: (n: :Integer) => :n + 1
      r: (:identity >> :increment)(1)
    }.r`,
    success('2'),
  ],

  [
    `{
      twice: (f: :Integer ~> :Integer) => (x: :Integer) => :f(:f(:x))
      inc: (n: :Integer) => :n + 1
      r: (:identity >> :twice)(:inc)(5)
    }.r`,
    success('7'),
  ],

  [
    `{
      r: (:option.make_some >> :option.map((n: :Integer) => :n + 1))(1)
    }.r`,
    success({ tag: 'some', value: '2' }),
  ],

  [
    `{
      takes: (f: ?a ~> :Integer) => 1
      r: :takes((x: ?b) => x)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      takes: (f: ?a ~> :Integer) => 1
      r: :takes((n: :Boolean) => :n)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      inc: (n: :Integer) => :n + 1
      r: (:option.make_some >> :inc)(1)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      inc: (n: :Integer) => :n + 1
      r: (:identity >> :inc)(x)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
      assert.match(result.value.message, /argument with type `x`/)
    },
  ],

  [
    `{
      k: (a: :Integer) => { r: :apply(:a)(:identity), s: :r + 1 }.s
      t: :k(2)
    }.t`,
    success('3'),
  ],

  [
    `{
      takes: (n: :Integer) => (h: :Integer ~> ?r) => :h(:n)
      k: (a: :Integer) => { r: :takes(:a)(:identity), s: :r + 1 }.s
      t: :k(2)
    }.t`,
    success('3'),
  ],

  [
    '(a: :Integer) => (g: :a ~> :Integer) => :apply(1)(:g)',
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '(a: :Integer) => :apply(1)((x: :a) => 5)',
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '(a: :Integer) => ((x: :a) => 5) ~ (1 ~> 5)',
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '(a: :Integer) => :assume(1 ~> 5)((x: :a) => 5)',
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '(a: :Something) => @runtime { (b: :a) => :b }',
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(a: :Integer) =>
      { x: 2, y: (b: :a) => 5 }
        ~ ({ [:Atom]: :a ~> 5, x: 1 } | { [:Atom]: :Integer ~> 5, x: 2 })`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(a: :Integer) =>
      { x: 1, y: (b: :a) => 5 }
        ~ ({ [:Atom]: :Integer ~> 5, x: 2 } | { [:Atom]: :a ~> 5, x: 1 })`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      takes: (h: (1 ~> :Integer) ~> :Integer) => 1
      k: (a: :Integer) => :takes(:apply(:a))
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(a: :Integer) =>
      :match({ some: (x: :a) => :x, none: _ => 0 })(:option.make_some(1))`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(b: :Boolean) =>
      :match({
        some: @if { :b, then: (x: :Atom) => 1, else: (x: :Integer) => :x }
        none: _ => 0
      })(:option.make_some(hello))`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(b: :Boolean) =>
      :match({
        some: @if { :b, then: (x: :Atom) => 1, else: (x: :Integer) => :x }
        none: _ => 0
      })(:option.make_some(5))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(b: :Boolean) =>
      :match(
        @if {
          :b
          then: { some: (x: :Atom) => 1, none: _ => 0 }
          else: { some: (x: :Integer) => :x, none: _ => 0 }
        }
      )(:option.make_some(hello))`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(b: :Boolean) =>
      :match(
        @if {
          :b
          then: { some: (x: :Atom) => 1, none: _ => 0 }
          else: { some: (x: :Integer) => :x, none: _ => 0 }
        }
      )(:option.make_some(5))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(a: :Integer) =>
      :match({ some: (x: :a + 1) => :x, none: _ => 0 })(:option.make_some(5))`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '(a: :Integer) => { f: (y: (?b: :a)) => :y, r: :f(1) }',
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    '(a: :Integer) => { f: (y: (?b: :a + 1)) => :y, r: :f(5) }',
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      k: (a: :Integer) => {
        takes: (f: ?c ~> :Integer) => (x: :c) => :f(:x)
        g: (y: (?b: :a)) => :y
        r: :takes(:g)(5)
      }.r
      t: :k(1)
    }.t`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      k: (a: :Integer) => { f: (y: (?b: :a)) => :y, r: :f(:a) }.r
      s: :k(2)
    }.s`,
    success('2'),
  ],

  [
    `{
      k: (a: :Integer) => (g: :a ~> :Integer) => :apply(:a)(:g)
      r: :k(2)((x: 2) => :x)
    }.r`,
    success('2'),
  ],

  [
    `{
      k: (a: :Integer) => ((x: :a) => :x) ~ (:a ~> :a)
      r: :k(2)(2)
    }.r`,
    success('2'),
  ],

  [
    `{
      k: (a: :Integer) =>
        ((x: :a) => :x) ~ ((:Integer ~> :Integer) | (:a ~> :a))
      r: :k(2)(2)
    }.r`,
    success('2'),
  ],

  [
    `{
      k: (a: :Integer) => :assume(:a ~> :a)((x: :a) => :x)
      r: :k(2)(2)
    }.r`,
    success('2'),
  ],

  [
    `{
      k: (a: :Integer) =>
        :match({ some: (x: :a) => :x, none: _ => 0 })(:option.make_some(:a))
      r: :k(2)
    }.r`,
    success('2'),
  ],

  [
    `{
      k: (a: :Integer) =>
        :match({ some: (x: :a + 1) => :x, none: _ => 0 })(
          :option.make_some(:a + 1)
        )
      r: :k(1)
    }.r`,
    success('2'),
  ],

  [
    `{
      k: (a: :Integer) => {
        takes: (h: :a ~> :a) => :h(:a)
        r: :takes((x: :Integer) => :x)
      }.r
      s: :k(2)
    }.s`,
    success('2'),
  ],

  [
    `(a: :Integer) => (o: :Option(:Integer)) =>
      :match({ some: (x: :a) => :x, none: _ => 0 })(:o)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(a: :Integer) =>
      :apply(:option.make_some(1))(
        :match({ some: (x: :a) => :x, none: _ => 0 })
      )`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      k: (a: :Integer) => (o: :Option(:a)) =>
        :match({ some: (x: :a) => :x, none: _ => 0 })(:o)
      r: :k(2)(:option.make_some(2))
    }.r`,
    success('2'),
  ],

  [
    `{
      k: (a: :Integer) => (b: :Boolean) =>
        :match({ some: (x: :a) => :x, none: _ => 0 })(
          @if { :b, then: :option.make_some(:a), else: :option.none }
        )
      r: :k(2)(true)
    }.r`,
    success('2'),
  ],

  [
    `{
      takes: (h: :Integer ~> :Integer) => :h(5)
      k: (a: :Integer) => :takes((x: :a) => :x)
      r: :k(2)
    }.r`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
      assert.match(
        result.value.message,
        /not assignable to the parameter type `:Integer ~> :Integer`/,
      )
    },
  ],

  [
    `{
      takes: (h: :Integer ~> :Integer) => 1
      r: :takes((x: 3) => :x)
    }.r`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      app1: (f: (b => :b)) => :f(1)
      r: :app1((x: :Integer) => :x)
    }.r`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
      assert.match(
        result.value.message,
        /not assignable to the parameter type `\?b ~> :b`/,
      )
    },
  ],

  [
    `{
      app2: (f: ((x: :Integer) => :Integer)) => :f(1)
      r: :app2((n: 1) => :n)
    }.r`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      k: (h: :Integer ~> :Integer) => :h(1)
      r: :k((x: :Integer) => 7)
    }.r`,
    success('7'),
  ],

  [
    `{
      hof: (h: (:Integer ~> :Integer) ~> :Integer) => :h((n: :Integer) => :n)
      r: :hof((g: 3 ~> :Integer) => :g(3))
    }.r`,
    success('3'),
  ],

  [
    `{
      hof: (g: (b => :b) ~> :Something) => 1
      r: :hof((k: :Integer ~> :Something) => 1)
    }.r`,
    success('1'),
  ],

  [
    `{
      takes: (f: ?a ~> :Integer) => (x: :a) => :f(:x)
      r: :takes((y: ?t) => :y)(hello)
    }.r`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      takes: (f: ?a ~> :Integer) => (x: :a) => :f(:x) + 1
      r: :takes(:identity)(2)
    }.r`,
    success('3'),
  ],

  [
    `{
      then: (g: ?b ~> :Integer) => (f: ?a ~> :b) => (x: :a) => :g(:f(:x))
      inc: (n: :Integer) => :n + 1
      r: :then(:inc)(:identity)(1)
    }.r`,
    success('2'),
  ],

  [
    `{
      inc: (n: :Integer) => :n + 1
      f: (a: :Integer) => {
        h: (x: :a) => :x
        g: :apply(:h)(:flow(:inc))
        r: :g(5)
      }.r
      t: :f(1)
    }.t`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(x: { a: :Atom }) =>
      ((h: :x.a ~> :Atom) => :h(forged))((v: :x.a) => :v)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      caller: (g: { a: :Atom } ~> :Atom) =>
        @runtime { _ => :g({ a: actual }) }
      result: :caller(x =>
        ((h: :x.a ~> :Atom) => :h(forged))((v: :x.a) => :v))
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      caller: (g: { a: :Atom } ~> { got: :Atom }) =>
        @runtime { _ => :g({ a: actual }) }
      result: :caller(x =>
        ((h: :x.a ~> { got: :x.a }) => :h(forged))((v: :x.a) => { got: :v }))
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    // There was an inference cache pollution issue causing the second
    // application below to unsoundly succeed because the prior call locked in
    // `:x`'s type as `1`.
    `{
      call_with: x => (f: :x ~> :Something) => :f(:x)
      first: :call_with(1)((n: :Integer) => :n)
      second: :call_with(a)((n: :Integer) => :n)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
      assert(result.value.message.includes('is not assignable to'))
    },
  ],

  [
    `{
      test: (f: (:Something ~> :Integer) | (:Something ~> :Boolean)) =>
        :f(_)
      :test(@runtime { _ => _ => 42 }) ~ :Integer
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      test: (f: (:Something ~> :Integer) | (:Something ~> :Boolean)) =>
        :f(_)
      :test(@runtime { _ => _ => 42 }) ~ :Boolean
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      apply_natural: (f:
        (:Integer ~> :Something) | (:NaturalNumber ~> :Something)
      ) => :f(5)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply_natural: (f:
        (:Integer ~> :Something) | (:NaturalNumber ~> :Something)
      ) => :f(-1)
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      test: (object: {
        a: :Integer
        f: :Integer ~> :Something
      } | {
        a: :Boolean
        f: :Boolean ~> :Something
      }) => :object.f(:object.a)
      :test({
        a: @runtime { _ => true }
        f: (x: :Boolean) => @if { :x, yes, no }
      }) ~ yes
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      test: (object: {
        a: :Integer
        f: :Integer ~> :Something
      } | {
        a: :Boolean
        f: :Boolean ~> :Something
      }) => :object.f(:object.a)
      :test({
        a: @runtime { _ => true }
        f: (x: :Boolean) => @if { :x, yes, no }
      }) ~ no
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      test: (object: (?o: {
        a: :Boolean
        f: :Boolean ~> :Something
      })) => :object.f(:object.a)
      :test(@runtime { _ => {
        a: true
        f: (x: :Boolean) => @if { :x, yes, no }
      }}) ~ yes
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      test: (object: {
        a: :Integer
        f: :Boolean ~> :Something
      } | {
        a: :Boolean
        f: :Integer ~> :Something
      }) => :object.f(:object.a)
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      test: (object: {
        a: :Integer
        f: :Integer ~> ?x
      } | {
        a: :Boolean
        f: :Boolean ~> ?y
      }) => :object.f(:object.a)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:boolean.not(@runtime { _ => true }) ~ false`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:atom.append(@runtime { _ => b })(a) ~ ab`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(1 + @runtime { _ => 1 }) ~ 2`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(1 + @runtime { context =>
      @if {
        @runtime { context =>
          :context.program.start_time atom.equals "arbitrary atom"
        }
        1
        2
      }
    }) ~ (2 | 3)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      add_natural_numbers: (b: :NaturalNumber) => (a: :NaturalNumber) => :a + :b
      requires_a_natural_number: (a: :NaturalNumber) => :a
      :requires_a_natural_number(:add_natural_numbers(@runtime { _ => 1 })(@runtime { _ => 1 }))
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      add_natural_numbers: (b: :NaturalNumber) => (a: :NaturalNumber) => :a + :b
      requires_a_natural_number: (a: :NaturalNumber) => :a
      :requires_a_natural_number(:add_natural_numbers(@runtime { _ => 1 })(@runtime { _ => -1 }))
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      add_natural_numbers: (b: :NaturalNumber) => (a: :NaturalNumber) => :a + :b
      requires_a_natural_number: (a: :NaturalNumber) => :a
      :requires_a_natural_number(:add_natural_numbers(@runtime { _ => -1 })(@runtime { _ => 1 }))
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      subtract_natural_numbers: (b: :NaturalNumber) => (a: :NaturalNumber) => :a - :b
      requires_a_natural_number: (a: :NaturalNumber) => :a
      :requires_a_natural_number(:subtract_natural_numbers(@runtime { _ => 2 })(@runtime { _ => 1 }))
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      subtract_natural_numbers: (b: :NaturalNumber) => (a: :NaturalNumber) => :a + :b
      requires_a_natural_number: (a: :NaturalNumber) => :a
      illegal: (a: :Integer) => :requires_a_natural_number(:subtract_natural_numbers(@runtime { _ => 1 })(:a))
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ increment: (x: :NaturalNumber) => (1 + :x) ~ :NaturalNumber }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ increment: (x: :NaturalNumber) => (:x + 1) ~ :NaturalNumber }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ double: (x: :NaturalNumber) => (2 * :x) ~ :NaturalNumber }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ f: (x: :NaturalNumber) => ((1 + :x) + :x) ~ :NaturalNumber }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ decrement: (x: :NaturalNumber) => (:x - 1) ~ :NaturalNumber }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ increment: (x: :Integer) => (1 + :x) ~ :NaturalNumber }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    // This program "should" typecheck: `:m` is a natural number and can
    // therefore never be less than `0`, so `:m + 1 < 1` is always false and
    // `:classify(:m)` can only be `non_negative`. A true refinement/dependent
    // type system could prove this.
    // TODO: Enhance the type system and/or the encoding of numbers to enable
    // this sort of reasoning and eliminate the type mismatch from this test.
    `{
      classify: (n: :Integer) => @if { :n + 1 < 1, negative, non_negative }
      narrowed: (m: :NaturalNumber) => :classify(:m) ~ non_negative
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ f: (x: :Integer) => :integer.is(:x) ~ true }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ f: (x: :NaturalNumber) => :integer.is(:x) ~ true }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ f: (x: :Atom) => :integer.is(:x) ~ true }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ f: (x: :Something) => :something.is(:x) ~ true }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      needs_some: (o: { tag: some, value: :Integer }) => :o
      use: (x: :Integer) => :needs_some(:integer.from(:x))
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      test: a =>
        (:integer.from(:a) match {
          some: b => :b
          none: _ => 0
        }) ~ :Integer
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      test: a =>
        (:integer.from(:a) match {
          some: b => :b
          none: _ => 0
        }) ~ :NaturalNumber
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      test: a =>
        (:integer.from(:a) match {
          some: _ => true
          none: _ => false
        }) ~ :Boolean
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      test: a =>
        :integer.from(:a) match {
          // missing the none case
          some: _ => 1
        }
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      test: a =>
        :integer.from(:a) match {
          some: (b: :Boolean) => 1
          none: _ => 2
        }
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      test: (a: { tag: :Atom, value: :Something }) =>
        :a match {
          some: _ => 1
          none: _ => 2
        }
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      test: (a: { tag: some | none }) =>
        :a match {
          some: _ => 1
          none: _ => 2
        }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      test: (a: { tag: some, value: :Integer }) =>
        (:a match { some: (b: :Integer) => :b }) ~ :Integer
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      test: (a: :Atom) => :apply(:integer.from(:a))(:match({ some: _ => 1 }))
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      test: (a: :Atom) =>
        :option.make_some(:integer.from(:a)) option.map :match({
          some: (b: :Boolean) => 1
          none: _ => 2
        })
    }`,
    result => {
      assert(either.isLeft(result))
      assert('kind' in result.value)
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `"-1-1" ~ :Integer`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `"00" ~ :NaturalNumber`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `1 + "-1-1"`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{ a: 1, b: 2 } ~ ({ a: 1, b: 2 } | { a: 1, b: 2 })`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ a: 1, b: 2 } ~ { a: 1 }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(x: { a: 1, b: 2 }) => :x ~ { a: 1 }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{ a: 1 } ~ { a: 1, b: 2 }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(_ => x) ~ ((:Something ~> :Atom) | (:Something ~> :Atom))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply_to_multiple_types: (f: a => :a) => { :f(42), :f(hello) }
      :apply_to_multiple_types(@runtime { _ => a => :a }) ~ { 42, hello }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      apply_to_multiple_types: (f: a => :a) => { :f(42), :f(hello) }
      :apply_to_multiple_types(@runtime { _ => a => :a }) ~ { hello, 42 }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `({ a: 1 } object.overlay @runtime { _ => { b: 2 } }) ~ { a: 1, b: 2 }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `({ a: 1 } object.overlay @runtime { _ => { a: 2 } }) ~ { a: 2 }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `({ a: 1 } object.overlay @runtime { _ => { a: 2 } }) ~ { a: 1 }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `({ a: 1 } object.overlay @runtime { context =>
      @if {
        @runtime { context =>
          :context.program.start_time atom.equals "arbitrary atom"
        }
        { b: 2 }
        { b: 3 }
      }
    }) ~ ({ a: 1, b: 2 } | { a: 1, b: 3 })`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(
      { a: 1 } object.overlay @runtime { context => { b: :context.program.start_time } }
    ) ~ { a: 1, b: :Atom }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(
      { a: 1 } object.overlay @runtime { context => { b: :context.program.start_time } }
    ) ~ { a: 1, b: 2 }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `({ a: 1 } object.overlay @runtime { context => { b: :context.program.start_time } }) ~ :Something`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:object.from_property(@runtime { _ => some_key })("some value") ~ { some_key: "some value" }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (x: :Integer) =>
        :object.from_property(a)(:x) ~ { a: :Integer }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (x: :Integer) =>
        :object.from_property(a)(:x) ~ { a: :Integer, b: :Integer }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (x: :Integer) =>
        :object.overlay({ b: :x })({ a: :x }) ~ { a: :Integer, b: :Integer }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (x: :Integer) =>
        :object.lookup(a)({ a: :x }) ~ { tag: some, value: :Integer }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (x: :Integer) =>
        :object.lookup(c)({ a: :x }) ~ { tag: none }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (x: :Integer) =>
        :object.lookup(a)({ a: :x }) ~ { tag: none }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (key: :Atom) => (x: :Integer) =>
        :object.lookup(:key)({ a: :x, b: hello }) ~ @union {
          { tag: some, value: @union { :Integer, hello } },
          { tag: none }
        }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (key: :Atom) => (x: :Integer) =>
        :object.lookup(:key)({ a: :x }) ~ { tag: some, value: :Integer }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (o: { a: hello }) => (key: :Atom) =>
        :object.lookup(:key)(:o) ~ { tag: some, value: hello }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      defaults: { a: 1 }
      f: (options: {}) => {
        x: :defaults object.overlay :options
        y: :x ~ (:defaults object.overlay :options)
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      defaults: { a: 1 }
      f: (options: {}) => {
        x: :defaults object.overlay :options
        y: :x ~ ({ b: 1 } object.overlay :options)
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      defaults: { a: 1 }
      f: (options: {}) => :defaults object.overlay :options
      check: :f ~ ((?options: {}) ~> :defaults object.overlay :options)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      defaults: { a: 1 }
      f: (options: {}) => :defaults object.overlay :options
      check: :f ~ ({} ~> { a: :Something })
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:object.from_property ~ (:Atom ~> ?b ~> { [:Atom]: :b })`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:object.from_property ~ (:Atom ~> ?b ~> { [:Atom]: :Integer })`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `:object.from_property ~ (:Atom ~> ?b ~> ?c ~> { [:Atom]: :c })`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { x: :value, n: :count }
        y: { x: 0, n: :count } ~ :g(:count + 1)
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { x: :value, n: :count }
        h: (p: :g(:count + 1)) => :p
        r: :h({ x: 0, n: :count })
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { h: (y: :count) => :y }
        r: :g(:count + 1)
        c: :r ~ { h: :Integer ~> :Integer }
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { a: { h: (y: :count) => :y } }
        r: :g(:count + 1)
        s: :r.a.h(3)
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { x: :value, n: :count }
        r: :g(:count)
        c: :r.x ~ :count
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(a: :Integer) => {
      f: (b: :Integer) => (c: :a) => :c
      d: :f(1)(3)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(a: :Integer) => {
      f: (b: :Integer) => (c: :a) => :c
      d: :f(1)(:a)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { h: (y: :value) => :y, n: :count }
        r: :g(:count + 1)
        c: :r ~ { h: :Integer ~> :Integer }
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { h: (y: :value) => :y }
        r: :g(:count + 1)
        c: :r ~ { h: :Integer ~> :Integer }
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (o: (?t: { a: :Integer })) => {
        g: (p: { a: :Integer }) => { h: (y: :p.a) => :y, b: :o }
        r: :g(:o)
        c: :r ~ { h: :Integer ~> :Integer }
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { h: (y: :value) => :y, n: :count }
        r: :g(:count + 1)
      }
      k: (m: :Integer) => {
        s: :f(:m).r
        c: :s ~ { h: :Integer ~> :Integer }
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => (other: (?b: :value)) => :other
        r: :g(:count + 1)
        c: :r ~ (:Integer ~> :Integer)
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (o: (?t: { a: :Integer, tag: x } | { a: :Integer, tag: y })) => {
        g: (p: { a: :Integer }) => { h: (y: :p.a) => :y }
        r: :g(:o)
        c: :r ~ { h: :Integer ~> :Integer }
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (count: :Integer) => (mk: (n: :Integer) => { v: :n, c: :count }) => {
        k: (x: { v: :Integer, c: :Integer }) => (y: :x.v) => :y
        r: :k(:mk(5))(5)
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { x: :value, n: :count }
        y: { x: :count + 1, n: :count } ~ :g(:count + 1)
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => { x: :value, n: :count }
        y: { x: :count + 2, n: :count } ~ :g(:count + 1)
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (n: :Integer) => (h: :Integer ~> { v: :Integer }) => {
        g: (o: { v: ?a }) => { k: (y: :a) => 5, n: :n }
        r: { k: (y: 5) => 5, n: :n } ~ :g(:h(1))
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (h: :Integer ~> :Integer) => {
        g: (v: ?a) => { x: :v, k: (y: :a) => :y }
        r: :g(:h(1)).k(:h(1))
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (n: :Integer) => (m: :Integer) => :n + :m
      g: (n: :Integer) => (m: :Integer) => :n + :m
      r: :f ~ :g
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  // These take exponential time if any level is checked more than once.
  [
    `{
      f: (x: :Integer) => {
        g: (y: :x + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1) => :y
        r: :g(:x + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1)
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (count: :Integer) => {
        g: (value: :Integer) => :value + :count
        r: :g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(:g(1))))))))))))))))))))))))))))))
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (n: :Integer) => {
        x: @if { :n > 0, then: :n, else: 0 }
        y: :x ~ @if { :n > 0, then: :n, else: 0 }
      }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (n: :Integer) => {
        x: @if { :n > 0, then: :n, else: 0 }
        y: :x ~ @if { :n > 0, then: :n, else: 1 }
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (n: :Integer) => {
        x: @if { :n > 0, then: { b: 1, c: 1 }, else: { b: 2 } }
        y: :x ~ @if { :n > 0, then: {| b: 1 |}, else: {| b: 2 |} }
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (n: :Integer) => @if { :n > 0, then: :n, else: 0 }
      check: :f ~ ((?n: :Integer) ~> @if { :n > 0, then: :n, else: 0 })
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (n: :Integer) => @if { :n > 0, then: :n, else: 0 }
      g: (x: :Integer) => :f(:x) ~ @if { :x > 0, then: :x, else: 0 }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (n: :Integer) => @if { :n > 0, then: :n, else: 0 }
      g: (x: :Integer) => :f(:x) ~ (:x | 0)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      k: (a: :Integer) => (b: :Boolean) =>
        @if { :b, then: :a, else: :a } ~ :a
      r: :k(2)(true)
    }.r`,
    success('2'),
  ],

  [
    `{
      k: (a: :Integer) => (b: :Boolean) => {
        f: (y: :a) => :y
        r: :f(@if { :b, then: :a, else: :a })
      }.r
      s: :k(2)(false)
    }.s`,
    success('2'),
  ],

  [
    `(a: :Integer) => (b: :Boolean) => {
      f: (y: :a) => :y
      r: :f(@if { :b, then: :a, else: 1 })
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(k: b | c) => (cond: :Boolean) =>
      :object.lookup(@if { :cond, then: a, else: :k })({ a: 1, b: 2, c: 3 })
        ~ { tag: some, value: 1 | 2 | 3 }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(k: b | c) => (x: a | :k) =>
      :object.lookup(:x)({ a: 1, b: 2, c: 3 })
        ~ ({ tag: some, value: 1 } | { tag: none })`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (x: {| de: :Atom |}) => :x
      check: :f ~ ({| de: :Atom |} ~> {| de: :Atom |})
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (x: :Atom) => { de: :x, en: :x }
      check: :f ~ (:Atom ~> {| de: :Atom |})
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (x: {| de: :Atom, en: :Atom |}) => :x.de
      check: :f ~ ({ de: :Atom } ~> :Atom)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `:object.lookup ~ (:Atom ~> {| de: :Atom |} ~> {| tag: some, value: :Atom |} | {| tag: none |})`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (g: {| de: :Atom |} ~> :Atom) => :g({ de: a })
      result: :f((x: {| de: :Atom |}) => :x.de)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      T: ?a ~> :a
      check: ((x: :Something) => 1) ~ :T
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],
  [
    `{
      a: 1
      T: ?a ~> :a
      check: ((x: :Something) => :x) ~ :T
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(cases: { [:Atom]: :Nothing ~> :Something }) => :match(:cases)({ tag: a })`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(n: :Integer) => true ~ (:n > 0)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(n: :Integer) => (:n < 0) ~ (:n > 0)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `(n: :Integer) => {
      a: (:n > 0) ~ (:n > 0)
      b: (:n > 0) ~ :Boolean
      c: (:n > 0) ~ ((:n > 0) | 5)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:integer.subtract ~ :integer.add`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `:integer.add ~ :+`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (n: :Integer) => {
        x: @if { :n < 0, then: :n, else: 0 }
        y: :x ~ @if { :n > 0, then: :n, else: 0 }
      }
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (x: :Integer) => { a: :x } object.overlay { b: 1 }
      check: :f ~ ((?x: :Integer) ~> ({ a: :x } object.overlay { b: 1 }))
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:match ~ ({| a: :Integer ~> :Integer |} ~> {| tag: a, value: :Integer |} ~> :Integer)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:match ~ (({| a: :Integer ~> :Integer |} | {| b: :Atom ~> :Atom |}) ~> {| tag: c |} ~> :Something)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `:option.make_some ~ (1 ~> :Option(1))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:option.map ~ ((:Integer ~> :Atom) ~> :Option(:Integer) ~> :Option(:Atom))`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:apply ~ (1 ~> (:Integer ~> :Atom) ~> :Atom)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:+ ~ (2 ~> 1 ~> 3)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:atom.append ~ (a ~> b ~> ba)`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `:option.make_some ~ (1 ~> :Option(2))`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `:option.map ~ ((:Integer ~> :Atom) ~> :Option(:Atom) ~> :Option(:Atom))`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `:+ ~ (2 ~> 1 ~> 4)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `:+ ~ (a ~> 1 ~> 3)`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (o: :Option(:Integer)) => :option.get_or_else(0)(:o)
      g: (o: :Option(:Integer)) => :o option.map :integer.add(1)
      h: (o: :Option(:Integer)) => :option.map(:identity)(:o)
      i: (o: :Option(:Integer)) => :option.flat_map(:option.make_some)(:o)
      check_f: :f ~ (:Option(:Integer) ~> :Integer)
      check_g: :g ~ (:Option(:Integer) ~> :Option(:Integer))
      check_h: :h ~ (:Option(:Integer) ~> :Option(:Integer))
      check_i: :i ~ (:Option(:Integer) ~> :Option(:Integer))
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (o: :Option(:Atom)) => :option.map(:integer.add(1))(:o)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (o: :Option(:Integer)) => :option.get_or_else(0)(:o)
      check: :f ~ (:Option(:Integer) ~> :Boolean)
    }`,
    result => {
      assert(either.isLeft(result))
      assert.deepEqual(result.value.kind, 'typeMismatch')
    },
  ],

  [
    `{
      f: (key: @union { a, c }) => (x: :Integer) =>
        :object.lookup(:key)({ a: :x, b: hello }) ~ @union {
          { tag: some, value: :Integer },
          { tag: none }
        }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (stuff: { inner: { [:Atom]: :Integer } }) =>
        :stuff.inner object.lookup a ~ :Option(:Integer)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (g: :Atom ~> { [:Atom]: :Integer }) => (key: :Atom) =>
        :g(:key) object.lookup a ~ :Option(:Integer)
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `{
      f: (key: @union { a, b }) =>
        :object.from_property(:key)(1) ~ @union { { a: 1 }, { b: 1 } }
    }`,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(key: :NaturalNumber) =>
      (stuff: {
        [:NaturalNumber]: :Integer
      } | {
        [:NaturalNumber]: :Boolean
      }) =>
        :stuff object.lookup :key ~ :Option(:Integer | :Boolean)
    `,
    result => {
      assert(either.isRight(result))
    },
  ],

  [
    `(key: :Integer) =>
      (stuff: { [:Integer]: :Integer }) =>
        :stuff object.lookup :key ~ :Option(:Integer)
    `,
    result => {
      assert(either.isRight(result))
    },
  ],
])
