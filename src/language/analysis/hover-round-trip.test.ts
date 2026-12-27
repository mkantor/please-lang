import either, { type Either } from '@matt.kantor/either'
import option, { type Option } from '@matt.kantor/option'
import assert from 'node:assert'
import { promises as fileSystem } from 'node:fs'
import path from 'node:path'
import test, { suite } from 'node:test'
import * as orderedRecord from '../../ordered-record.js'
import {
  compileWithoutSpans,
  testCases,
  valueAtKeyPath,
} from '../../test-utilities.test.js'
import { defaultConfiguration } from '../configuration.js'
import type { ParseError } from '../errors.js'
import { parse, type Atom, type Molecule, type SyntaxTree } from '../parsing.js'
import {
  applyKeyPathToSemanticGraph,
  ignoredKey,
  isExpression,
  isFunctionNode,
  isObjectNode,
  orderedEntriesOfObjectNode,
  prelude,
  stringifyKeyPathForEndUser,
  type KeyPath,
  type SemanticGraph,
} from '../semantics.js'
import { analyze, type ParsedProgram } from './analyze.js'
import {
  hoverAt,
  hoverTargetAt,
  isWithinTypeAnnotation,
  type HoverTarget,
} from './hover.js'

/**
 * Check everything which can be hovered in `source` against the type its hover
 * shows.
 */
const failedChecks = (source: string): readonly string[] => {
  const program = parsedProgram(source)
  const targets = new Map(
    Array.from({ length: source.length }, (_, offset) => offset).flatMap(
      offset =>
        option.match(hoverTargetAt(program, offset), {
          none: _ => [],
          some: target =>
            canBeChecked(program, target) ?
              [[describeTarget(target), { target, offset }] as const]
            : [],
        }),
    ),
  )
  return [...targets].flatMap(([description, { target, offset }]) => {
    const type = option.match(hoverAt(program, offset), {
      none: _ => {
        throw new Error(`no hover for ${description}`)
      },
      some: hover => hover.type,
    })
    return either.match(
      either.flatMap(withCheck(program, target, type), compileWithoutSpans),
      {
        left: ({ message }) => [
          `${description}\n  hover: ${type}\n  ${message}`,
        ],
        right: _ => [],
      },
    )
  })
}

const parsedProgram = (source: string): ParsedProgram =>
  option.match(analyze(defaultConfiguration)(source).parsed, {
    none: _ => {
      throw new Error(`unexpected parse error in: ${source}`)
    },
    some: program => program,
  })

const describeTarget = ({ keyPath, role }: HoverTarget): string =>
  `${role.kind} at \`${stringifyKeyPathForEndUser(keyPath)}\``

/**
 * Whether a check can be added without changing what the program means.
 */
const canBeChecked = (program: ParsedProgram, target: HoverTarget): boolean =>
  option.match(parameterAt(program, target), {
    some: ({ name }) => name !== ignoredKey,
    none: _ => {
      const { keyPath } = target
      const isKeywordExpressionOperands =
        keyPath.at(-1) === '1' &&
        option.match(
          applyKeyPathToSemanticGraph(
            program.context.program,
            keyPath.slice(0, -1),
          ),
          { none: _ => false, some: isExpression },
        )
      const isRuntimeFunction =
        keyPath.at(-2) === '1' &&
        keywordAt(program, keyPath.slice(0, -2)) === '@runtime'
      return (
        !isWithinTypeAnnotation(program, keyPath) &&
        !isKeywordExpressionOperands &&
        !isRuntimeFunction
      )
    },
  })

const parameterAt = (
  program: ParsedProgram,
  { keyPath, role }: HoverTarget,
): Option<{ readonly name: Atom; readonly functionExpression: KeyPath }> => {
  const [functionExpression, name] =
    role.kind === 'parameterName' ?
      [role.functionExpression, valueAtKeyPath(program.tree, keyPath)]
    : [keyPath.slice(0, -3), keyPath.at(-1)]
  return (
      typeof name === 'string' &&
        keyPath[functionExpression.length + 1] === 'parameter' &&
        keywordAt(program, functionExpression) === '@function'
    ) ?
      option.makeSome({ name, functionExpression })
    : option.none
}

const keywordAt = ({ tree }: ParsedProgram, keyPath: KeyPath) =>
  valueAtKeyPath(tree, [...keyPath, '0'])

const withCheck = (
  program: ParsedProgram,
  target: HoverTarget,
  expectedTypeAsPlz: string,
): Either<ParseError, SyntaxTree> =>
  either.map(parse(expectedTypeAsPlz), type => {
    const { tree } = program
    const { keyPath, role } = target
    const check = (value: SyntaxTree) => expression('@check', { value, type })
    return option.match(parameterAt(program, target), {
      some: ({ name, functionExpression }) =>
        replaceAt(tree, [...functionExpression, '1', 'body'], body =>
          alongside(body, check(expression('@lookup', { key: name }))),
        ),
      none: _ =>
        role.kind === 'queryComponent' ?
          replaceAt(tree, role.expression, index =>
            alongside(
              index,
              check(
                replaceAt(index, ['1', 'query'], query =>
                  typeof query === 'string' ? query : (
                    orderedRecord.filter(
                      query,
                      (_component, key) => Number(key) <= role.componentIndex,
                    )
                  ),
                ),
              ),
            ),
          )
        : replaceAt(
            tree,
            role.kind === 'nameOperand' ? role.expression : keyPath,
            check,
          ),
    })
  })

/**
 * `{ __value: value, __check: check }.__value`
 */
const alongside = (value: SyntaxTree, check: SyntaxTree): Molecule =>
  expression('@index', {
    object: molecule({ __value: value, __check: check }),
    query: molecule({ 0: '__value' }),
  })

const expression = (
  keyword: `@${string}`,
  operands: Readonly<Record<string, SyntaxTree>>,
): Molecule => molecule({ 0: keyword, 1: molecule(operands) })

const molecule = (properties: Readonly<Record<string, SyntaxTree>>): Molecule =>
  orderedRecord.make(Object.entries(properties))

const replaceAt = (
  tree: SyntaxTree,
  keyPath: KeyPath,
  replace: (node: SyntaxTree) => SyntaxTree,
): SyntaxTree => {
  const [key, ...remainingKeyPath] = keyPath
  if (key === undefined) {
    return replace(tree)
  } else {
    const child = valueAtKeyPath(tree, [key])
    if (typeof tree === 'string' || child === undefined) {
      throw new Error(`no \`${key}\` property to replace`)
    } else {
      return orderedRecord.set(
        tree,
        key,
        replaceAt(child, remainingKeyPath, replace),
      )
    }
  }
}

const keyPathsOfFunctionsIn = (node: SemanticGraph): readonly KeyPath[] =>
  isFunctionNode(node) ?
    [[]] // `node` itself, so there are no keys to follow.
  : isObjectNode(node) ?
    orderedEntriesOfObjectNode(node).flatMap(([key, value]) =>
      keyPathsOfFunctionsIn(value).map(keyPath => [key, ...keyPath]),
    )
  : []

const checkHovers = testCases(failedChecks, source => source)

suite('types shown in hovers pass type checking', () => {
  checkHovers(
    'functions in the prelude',
    keyPathsOfFunctionsIn(prelude).map(keyPath => [
      `{ f: :${keyPath.map(key => JSON.stringify(key)).join('.')} }`,
      [],
    ]),
  )

  const examplesDirectory = path.join(import.meta.dirname, '../../../examples')

  suite('examples', async () => {
    const fileNames = (await fileSystem.readdir(examplesDirectory)).filter(
      fileName => fileName.endsWith('.plz'),
    )
    fileNames.forEach(fileName => {
      test(fileName, async () => {
        const source = await fileSystem.readFile(
          path.join(examplesDirectory, fileName),
          'utf8',
        )
        assert.deepEqual(failedChecks(source), [])
      })
    })
  })

  // TODO: Some programs in `hover.test.ts` have hovers which would fail here.
  checkHovers('reproductions of fixed bugs', [
    [
      `{
        at_one: (f: :Integer ~> :Integer) => :f(1)
        increment: (n: :Integer) => :n + 1
        :apply(:increment)(:at_one)
      }`,
      [],
    ],

    [
      `{
        get: (x: { a: :Integer }) => :x.a
        k: (b: :Boolean) =>
          :get(@if {
            :b
            then: { a: 1 }
            else: { a: 2 }
          })
      }`,
      [],
    ],

    ['{ f: :apply(1)(:identity) }', []],

    [
      `{
        takes: (h: :Integer ~> ?r) => :h(1)
        :takes(:identity)
      }`,
      [],
    ],

    ['{ f: (a: :Integer) => :apply(:a)(:identity) }', []],
    ['{ f: (a: :Integer) => (g: :a ~> :Integer) => :apply(:a)(:g) }', []],

    [
      `{
        increment: (n: :Integer) => :n + 1
        (:identity >> :increment)(1)
      }`,
      [],
    ],

    [
      `{
        takes: (h: :Integer ~> :Integer) => :h(5)
        :takes((x: :Integer) => :x + 1)
      }`,
      [],
    ],

    [
      `{
        k: (h: :Integer ~> :Integer) => :h(1)
        :k((x: :Integer) => 7)
      }`,
      [],
    ],

    [
      `{
        app1: (f: (b => :b)) => :f(1)
        :app1(:identity)
      }`,
      [],
    ],

    [
      `{
        hof: (h: (:Integer ~> :Integer) ~> :Integer) =>
          :h((n: :Integer) => :n)
        :hof((g: 3 ~> :Integer) => :g(3))
      }`,
      [],
    ],

    [
      `{
        f: (a: :Integer) => (b: :Boolean) =>
          :match({
            some: (x: :a) => :x
            none: _ => 0
          })(@if {
            :b
            then: :option.make_some(:a)
            else: :option.none
          })
      }`,
      [],
    ],

    [
      `{
        f: (a: :Integer) => (b: :Boolean) => {
          g: (y: :a) => :y
          :g(@if { :b, then: :a, else: :a })
        }
      }`,
      [],
    ],

    [
      `{
        f: (b: :Boolean) =>
          (y: :atom.append(@if { :b, then: a, else: c })(x)) => :y
      }`,
      [],
    ],

    [
      `{
        one: { two: { three: { four: 4 } } }
        key: two
        :one.(:key).three.four
      }`,
      [],
    ],
  ])
})

// Make sure the checks can fail. Nothing has the type `:Nothing`.
testCases(
  ([source, targetText]: readonly [source: string, targetText: string]) => {
    const program = parsedProgram(source)
    return option.match(
      hoverTargetAt(program, source.lastIndexOf(targetText)),
      {
        none: _ => 'nothing to hover',
        some: target =>
          either.match(
            either.flatMap(
              withCheck(program, target, ':Nothing'),
              compileWithoutSpans,
            ),
            { left: ({ kind }) => kind, right: _ => 'compiled' },
          ),
      },
    )
  },
  ([source, targetText]) => `\`${targetText}\` in \`${source}\``,
)('checks reject types which do not hold', [
  [['{ f: (x: :Integer) => :x }', 'x:'], 'typeMismatch'],
  [['{ f: x => :x }', 'x =>'], 'typeMismatch'],
  [['{ b: 1, a: :b }', 'b }'], 'typeMismatch'],
  [['{ one: { two: 2 }, a: :one.two }', 'two }'], 'typeMismatch'],
  [['{ a: 1 }', 'a:'], 'typeMismatch'],
])
