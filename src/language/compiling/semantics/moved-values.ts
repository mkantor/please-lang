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
 * Where a value was found: a location in the program, or the prelude.
 */
export type Origin = KeyPath | 'prelude'

/**
 * `value`, found at `origin` by `reference`, to be written at
 * `context.location`. A function in it whose names would resolve differently
 * there is written as `reference` instead (indexed by the function's path within
 * `value`), and is still called as before.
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

/**
 * Whether the expression at `context.location` is the object of an `@index`,
 * which reads part of it and moves that part itself.
 */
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
        // TODO: Keyword expressions are written as they are, even where their
        // names, or those of functions within them, mean something else.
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

/**
 * `reference`, indexed by `path` (extending its query if it's already an index
 * by atoms).
 */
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

/**
 * Where `key` resolves from `context.location`.
 */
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
