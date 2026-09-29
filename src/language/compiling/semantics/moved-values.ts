/**
 * A "moved value" is one that elaboration takes from one place in the program
 * and writes in another. Consider the following program:
 *
 * ```plz
 * {
 *   a: :identity
 *   b: { identity: 1, c: :a }
 * }
 * ```
 *
 * In it, `:a` moves the standard library's `identity` function from `a:` to
 * `c:`.
 *
 * Moving a function can change what its free names refer to. In the example
 * above the function is written as `:identity`, which at `c:` would find
 * `identity: 1` instead of the standard library function. So a function like
 * that is written as the initial expression (`:a`) instead.
 */

import either from '@matt.kantor/either'
import option from '@matt.kantor/option'
import type { Atom } from '../../parsing.js'
import {
  applyKeyPathToSemanticGraph,
  arrayToMolecule,
  freeNamesOf,
  isExpression,
  lookup,
  makeIndexExpression,
  matchSemanticGraph,
  noNames,
  objectNodeFromMolecule,
  objectNodeFromOrderedEntries,
  orderedEntriesOfObjectNode,
  readIndexExpression,
  stringifyKeyPathForInternalUse,
  withSerialization,
  type ExpressionContext,
  type KeyPath,
  type ObjectNode,
  type SemanticGraph,
} from '../../semantics.js'

/**
 * Where a moved value was found.
 */
export type Origin = KeyPath | 'prelude'

/**
 * `value`, moved from `origin` to `context.location` via `reference`. If a
 * function in it has free names which would resolve differently at
 * `context.location`, the function is written as a reference instead.
 */
export const asMovedValue = (
  value: SemanticGraph,
  {
    reference,
    origin,
    context,
  }: {
    readonly reference: ObjectNode
    readonly origin: Origin
    readonly context: ExpressionContext
  },
): SemanticGraph => {
  const originContext = {
    ...context,
    // Only the prelude is consulted from the root.
    location: origin === 'prelude' ? [] : origin,
  }
  return withFunctionsWrittenAsReferences(value, {
    path: [],
    keysBoundWithinValue: noNames,
    reference,
    wouldResolveDifferently: name =>
      resolution(name, originContext) !== resolution(name, context),
  })
}

export const isObjectOfIndex = (context: ExpressionContext): boolean => {
  const [operandsKey, operandKey] = context.location.slice(-2)
  return (
    operandsKey === '1' &&
    (operandKey === 'object' || operandKey === '0') &&
    option.match(
      applyKeyPathToSemanticGraph(
        context.program,
        context.location.slice(0, -2),
      ),
      {
        none: _ => false,
        some: parent => isExpression(parent) && parent['0'] === '@index',
      },
    )
  )
}

const withFunctionsWrittenAsReferences = (
  node: SemanticGraph,
  options: {
    readonly path: KeyPath
    readonly keysBoundWithinValue: ReadonlySet<Atom>
    readonly reference: ObjectNode
    readonly wouldResolveDifferently: (name: Atom) => boolean
  },
): SemanticGraph =>
  matchSemanticGraph(node, {
    atom: _ => node,
    typeSymbol: _ => node,
    function: functionNode =>
      (
        freeNamesOf(functionNode)
          .difference(options.keysBoundWithinValue)
          .values()
          .some(options.wouldResolveDifferently)
      ) ?
        withSerialization(functionNode, () =>
          either.makeRight(indexedBy(options.reference, options.path)),
        )
      : functionNode,
    object: object => {
      if (isExpression(object)) {
        // TODO: Keyword expressions are left alone, even when their free names
        // mean something else in their new place.
        return object
      } else {
        const keysBoundWithinValue = options.keysBoundWithinValue.union(
          new Set(Object.keys(object)),
        )
        const entries = orderedEntriesOfObjectNode(object)
        const updatedEntries = entries.map(
          ([key, propertyValue]) =>
            [
              key,
              withFunctionsWrittenAsReferences(propertyValue, {
                ...options,
                path: [...options.path, key],
                keysBoundWithinValue,
              }),
            ] as const,
        )
        return (
            updatedEntries.every(
              ([_key, updatedValue], index) =>
                updatedValue === entries[index]?.[1],
            )
          ) ?
            object
          : objectNodeFromOrderedEntries(updatedEntries)
      }
    },
  })

const indexedBy = (reference: ObjectNode, path: KeyPath): ObjectNode => {
  const referenceIndexedByPath = (): ObjectNode =>
    makeIndexExpression({
      object: reference,
      query: objectNodeFromMolecule(arrayToMolecule(path)),
    })
  return path.length === 0 ?
      reference
    : either.match(readIndexExpression(reference), {
        right: ({ 1: { object, query } }) => {
          const queryKeys = Object.values(query)
          return queryKeys.every(queryKey => typeof queryKey === 'string') ?
              makeIndexExpression({
                object,
                query: objectNodeFromMolecule(
                  arrayToMolecule([...queryKeys, ...path]),
                ),
              })
            : referenceIndexedByPath()
        },
        left: _ => referenceIndexedByPath(),
      })
}

const resolution = (key: Atom, context: ExpressionContext): string =>
  either.match(lookup({ key, context }), {
    left: _ => 'nowhere',
    right: foundBinding =>
      option.match(foundBinding, {
        none: _ => 'nowhere',
        some: ({ foundLocation }) =>
          foundLocation === 'prelude' ? 'the prelude' : (
            stringifyKeyPathForInternalUse(foundLocation)
          ),
      }),
  })
