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
      resolvesDifferently(name, originContext, context),
  })
}

/**
 * Like `asMovedValue`, for the `result` of a call whose body was elaborated in
 * `callContext`, written where the call was made (`callerContext.location`) if
 * that's an `@apply`, and otherwise left as it is. The call is deferred if
 * keyword expressions in `result` use names which would resolve differently
 * there.
 */
export const asResultOfCall = (
  result: SemanticGraph,
  {
    callContext,
    callerContext,
  }: {
    readonly callContext: ExpressionContext
    readonly callerContext: ExpressionContext
  },
): Either<DependencyUnavailable, SemanticGraph> =>
  option.match(applyExpressionAt(callerContext), {
    none: _ => either.makeRight(result),
    some: applyExpression => {
      const wouldResolveDifferently = (name: Atom): boolean =>
        resolvesDifferently(name, callContext, callerContext)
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
 * The names the keyword expressions within `node` look up (outside functions),
 * except those which the objects around them bind.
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
 * Whether `key` resolves to another binding from `context` than from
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
 * Where a binding is, and the call whose scope object holds it, since different
 * calls' scope objects can be at the same location.
 */
type Resolution = {
  readonly location: string
  readonly callScope: CallScope | undefined
}

/**
 * Where `key` resolves from `context.location`: the binding it finds, or the
 * one that binding stands for in a call's scope object.
 */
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

/**
 * The location of the binding which `location` stands for, if it's a key of
 * one of `callScopes`' scope objects.
 */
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
