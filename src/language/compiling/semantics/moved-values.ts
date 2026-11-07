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

import either, { type Either } from '@matt.kantor/either'
import option, { type Option } from '@matt.kantor/option'
import type { DependencyUnavailable } from '../../errors.js'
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
  type CallScope,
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
      resolvesDifferently(name, originContext, context),
  })
}

/**
 * Like `asMovedValue`, for the `result` of a call. The result moves from inside
 * the call (`bodyContext`) to where the call was made (`applySiteContext`).
 *
 * If the call wasn't made by an `@apply`, the result is left as it is.
 */
export const asResultOfCall = (
  result: SemanticGraph,
  {
    bodyContext,
    applySiteContext,
  }: {
    readonly bodyContext: ExpressionContext
    readonly applySiteContext: ExpressionContext
  },
): Either<DependencyUnavailable, SemanticGraph> =>
  option.match(applyExpressionAt(applySiteContext), {
    none: _ => either.makeRight(result),
    some: applyExpression => {
      const wouldResolveDifferently = (name: Atom): boolean =>
        resolvesDifferently(name, bodyContext, applySiteContext)
      const namesResolvingDifferently = [
        ...namesLeftFreeByKeywordExpressionsWithin(result, noNames),
      ].filter(wouldResolveDifferently)
      return namesResolvingDifferently.length === 0 ?
          either.makeRight(
            withFunctionsWrittenAsReferences(result, {
              path: [],
              keysBoundWithinValue: noNames,
              reference: applyExpression,
              wouldResolveDifferently,
            }),
          )
        : either.makeLeft({
            kind: 'dependencyUnavailable',
            message: `application was deferred because keyword expressions in its result refer to ${namesResolvingDifferently.map(name => `\`${name}\``).join(', ')}, which would mean something else where it was made`,
          })
    },
  })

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

/**
 * The `@apply` expression elaborated in `context`, if that's what it is.
 */
const applyExpressionAt = (context: ExpressionContext): Option<ObjectNode> =>
  (
    context.unelaboratedExpression !== undefined &&
    isExpression(context.unelaboratedExpression) &&
    context.unelaboratedExpression['0'] === '@apply'
  ) ?
    option.makeSome(context.unelaboratedExpression)
  : option.none

/**
 * Like `freeNamesOf(node)`, but counting only keyword expressions in `node`.
 */
const namesLeftFreeByKeywordExpressionsWithin = (
  node: SemanticGraph,
  keysBoundWithinValue: ReadonlySet<Atom>,
): ReadonlySet<Atom> =>
  matchSemanticGraph(node, {
    atom: _ => noNames,
    typeSymbol: _ => noNames,
    function: _ => noNames,
    object: object => {
      if (isExpression(object)) {
        return freeNamesOf(object).difference(keysBoundWithinValue)
      } else {
        const keysBoundWithinObject = keysBoundWithinValue.union(
          new Set(Object.keys(object)),
        )
        return Object.values(object).reduce(
          (names, propertyValue) =>
            names.union(
              namesLeftFreeByKeywordExpressionsWithin(
                propertyValue,
                keysBoundWithinObject,
              ),
            ),
          noNames,
        )
      }
    },
  })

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

/**
 * Whether `key` resolves to a different binding in `context` than it does in
 * `originContext`.
 */
const resolvesDifferently = (
  key: Atom,
  originContext: ExpressionContext,
  context: ExpressionContext,
): boolean => {
  const fromOrigin = resolution(key, originContext)
  const fromContext = resolution(key, context)
  return (
    fromOrigin.location !== fromContext.location ||
    fromOrigin.callScope !== fromContext.callScope
  )
}

/**
 * Where a binding is, and which call's scope object holds it (if any).
 * `location` alone isn't enough since every call of a function binds its
 * parameter at the same location.
 */
type Resolution = {
  readonly location: string
  readonly callScope: CallScope | undefined
}

const resolution = (key: Atom, context: ExpressionContext): Resolution =>
  either.match(lookup({ key, context }), {
    left: _ => nowhere,
    right: foundBinding =>
      option.match(foundBinding, {
        none: _ => nowhere,
        some: ({ foundLocation }) => {
          if (foundLocation === 'prelude') {
            return { location: 'the prelude', callScope: undefined }
          } else {
            const location = bindingLocation(foundLocation, context.callScopes)
            return {
              location: stringifyKeyPathForInternalUse(location),
              callScope: context.callScopes.findLast(scope =>
                isWithin(location, scope),
              ),
            }
          }
        },
      }),
  })

const nowhere: Resolution = { location: 'nowhere', callScope: undefined }

const bindingLocation = (
  location: KeyPath,
  callScopes: readonly CallScope[],
): KeyPath => {
  const key = location[location.length - 1]
  return key === undefined ? location : (
      (callScopes
        .findLast(
          scope =>
            scope.location.length === location.length - 1 &&
            isWithin(location, scope),
        )
        ?.bindingLocations.get(key) ?? location)
    )
}

const isWithin = (location: KeyPath, scope: CallScope): boolean =>
  scope.location.length < location.length &&
  scope.location.every((key, index) => key === location[index])
