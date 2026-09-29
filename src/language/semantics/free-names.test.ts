import either, { type Either } from '@matt.kantor/either'
import assert from 'node:assert'
import test from 'node:test'
import { testCases } from '../../test-utilities.test.js'
import type { BadSyntax } from '../errors.js'
import { parse, type Atom } from '../parsing.js'
import { asSemanticGraph, freeNamesOf, prelude } from '../semantics.js'

const sortedFreeNamesOf = (
  source: string,
): Either<BadSyntax, readonly Atom[]> =>
  either.map(parse(source), tree =>
    [...freeNamesOf(asSemanticGraph(tree))].sort(),
  )

testCases(sortedFreeNamesOf, source => `the free names of \`${source}\``)(
  'free names',
  [
    [':a', either.makeRight(['a'])],
    ['{ a: 1, b: :a }', either.makeRight([])],
    ['{ b: :a }', either.makeRight(['a'])],
    ['x => { y: :x, z: :y, w: :v }', either.makeRight(['v'])],
    ['(x: :Integer) => :x', either.makeRight(['Integer'])],
    ['(x: :Integer) => :y', either.makeRight(['Integer', 'y'])],
    ['(first: ?a) => (second: :a) => :second', either.makeRight(['Something'])],
    [':f(:x)', either.makeRight(['f', 'x'])],
    ['{ a: :b }.a', either.makeRight(['b'])],
  ],
)

test('the free names of a function value are those of its written form', () => {
  assert.deepEqual([...freeNamesOf(prelude.identity)], ['identity'])
})
