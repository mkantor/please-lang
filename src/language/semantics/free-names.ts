import either from '@matt.kantor/either'
import option from '@matt.kantor/option'
import type { Atom } from '../parsing.js'
import { isExpression, operandsOf, type Expression } from './expression.js'
import {
  getParameterName,
  getParameterTypeAnnotation,
  readFunctionExpression,
} from './expressions/function-expression.js'
import { collectHolesByName } from './expressions/hole-expression.js'
import { readLookupExpression } from './expressions/lookup-expression.js'
import { matchSemanticGraph, type SemanticGraph } from './semantic-graph.js'

/**
 * A "free name" from the perspective of `node` is a name that is looked-up
 * within `node` but whose value is bound outside it. For example, `z` is free
 * in `{ a: :z, y: 1, c: :y }`, but `y` is not.
 *
 * Assuming the program is valid, the binding exists in an outer scope or in the
 * prelude.
 */
export const freeNamesOf = (node: SemanticGraph): ReadonlySet<Atom> =>
  matchSemanticGraph(node, {
    atom: _ => noNames,
    typeSymbol: _ => noNames,
    function: functionNode =>
      either.match(functionNode.serialize(), {
        left: _ => noNames,
        right: freeNamesOf,
      }),
    object: object =>
      isExpression(object) ?
        freeNamesOfExpression(object)
      : unionOf(Object.values(object).map(freeNamesOf)).difference(
          new Set(Object.keys(object)),
        ),
  })

export const noNames: ReadonlySet<Atom> = new Set()

const freeNamesOfExpression = (expression: Expression): ReadonlySet<Atom> =>
  either.match(readLookupExpression(expression), {
    right: ({ 1: { key } }) => new Set([key]),
    left: _ =>
      either.match(readFunctionExpression(expression), {
        right: functionExpression => {
          const annotation = getParameterTypeAnnotation(functionExpression)
          const boundNames = new Set([
            getParameterName(functionExpression),
            ...option.match(annotation, {
              none: _ => noNames,
              some: annotation =>
                new Set(collectHolesByName(annotation).keys()),
            }),
          ])
          return option
            .match(annotation, { none: _ => noNames, some: freeNamesOf })
            .union(freeNamesOf(functionExpression[1].body))
            .difference(boundNames)
        },
        left: _ => unionOf(operandsOf(expression).map(freeNamesOf)),
      }),
  })

const unionOf = (sets: readonly ReadonlySet<Atom>[]): ReadonlySet<Atom> =>
  sets.reduce((union, set) => union.union(set), noNames)
