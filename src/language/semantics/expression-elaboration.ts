import either, { type Either } from '@matt.kantor/either'
import option, { type Option } from '@matt.kantor/option'
import { withPhantomData, type WithPhantomData } from '../../phantom-data.js'
import type { Writable } from '../../utility-types.js'
import type { Configuration } from '../configuration.js'
import type { ElaborationError, InvalidSyntaxTreeError } from '../errors.js'
import type { Atom, ExpressionSpans, Molecule, SyntaxTree } from '../parsing.js'
import {
  asSemanticGraph,
  isSemanticGraph,
  noNames,
  stringifyKeyPathForInternalUse,
  type Type,
} from '../semantics.js'
import type { Span } from '../source-location.js'
import { isExpression, type Expression } from './expression.js'
import type { FunctionExpression } from './expressions/function-expression.js'
import type { KeyPath, KeyPathStringifiedForInternalUse } from './key-path.js'
import { isKeyword, type Keyword } from './keyword.js'
import {
  objectNodeFromMolecule,
  objectNodeFromOrderedEntries,
  orderedEntriesOfObjectNode,
  orderedKeys,
  withProperty,
  type ObjectNode,
} from './object-node.js'
import {
  applyKeyPathToSemanticGraph,
  containsAnyUnelaboratedNodes,
  extractStringValueIfPossible,
  serialize,
  updateValueAtKeyPathInSemanticGraph,
  type SemanticGraph,
} from './semantic-graph.js'
import type { TypeKeyPathStringifiedForInternalUse } from './type-system.js'

declare const _elaborated: unique symbol
type Elaborated = { readonly [_elaborated]: true }
export type ElaboratedSemanticGraph = WithPhantomData<SemanticGraph, Elaborated>

declare const _operandsElaborated: unique symbol
type OperandsElaborated = { readonly [_operandsElaborated]: true }
export type ExpressionWithElaboratedOperands = WithPhantomData<
  Expression,
  OperandsElaborated
>

/**
 * The (possibly genericized) type of a function's parameter, plus the
 * identities of the type parameters introduced by that specific function's
 * signature. Such type parameters are "rigid" within the function's body (they
 * aren't instantiated by applications occurring there).
 */
export type FunctionParameterTypeInfo = {
  readonly parameterType: Type
  readonly typeParametersBoundByFunction: ReadonlySet<symbol>
}

export type ExpressionContext = {
  readonly configuration: Configuration
  readonly keywordHandlers: KeywordHandlers
  readonly location: KeyPath
  readonly program: SemanticGraph
  readonly mutableInferenceCache: Map<
    TypeKeyPathStringifiedForInternalUse,
    Type
  >
  readonly mutableFunctionParameterCache: Map<
    TypeKeyPathStringifiedForInternalUse,
    FunctionParameterTypeInfo
  >
  /**
   * The latest elaborated value of each binding (a plain object's property,
   * which `@lookup`s can find). Properties which didn't need elaborating aren't
   * recorded. While an object's properties are being elaborated, its own entry
   * holds its partial value.
   */
  readonly mutableBindingValues: Map<
    KeyPathStringifiedForInternalUse,
    SemanticGraph
  >
  /**
   * Source spans for the program being elaborated, keyed by stringified key
   * path (matching `location`). This is used to attach spans to errors. It's
   * absent when elaborating from a sourceless origin.
   */
  readonly sourceSpans?: ExpressionSpans | undefined
  /**
   * `location` is typically both the origin for `@lookup`s and the prefix for
   * cache keys, but a few inference sites run with `location` pointing at a
   * scope other than the node's true position (e.g. function parameter
   * annotations are looked up from the function's scope rather than the
   * annotation's). For those, `cacheKeyPrefixOverride` is used.
   *
   * When this is `undefined`, `location` is used for cache keys.
   */
  readonly cacheKeyPrefixOverride?: KeyPath | undefined
  /**
   * The scope objects which applications have spliced into `program`, innermost
   * last.
   */
  readonly callScopes: readonly CallScope[]
  /**
   * Marks a context originating outside the program (e.g. functions called from
   * higher-order standard library functions).
   */
  readonly isExternalToProgram?: true | undefined
  readonly skipReelaboration?: true | undefined
  /**
   * When set, `@panic` returns its (un-elaborated) expression instead of
   * aborting.
   */
  readonly panicsAreDeferred?: true | undefined

  // The remaining properties are dynamic evaluation state (they describe the
  // evaluation in progress rather than the program being elaborated).

  /**
   * Set while elaborating the body of a not-yet-applied `@function`. Function
   * applications occurring in such positions are speculative: their results
   * may never be demanded, so reduction must be bounded.
   */
  readonly applicationsAreSpeculative?: true | undefined
  /**
   * The dynamic chain of in-flight function applications (innermost last),
   * consulted by re-entrancy deferral, speculation fuel, and the demanded
   * budget (see `configuration.ts`).
   */
  readonly applicationChain: readonly ApplicationChainEntry[]
  /**
   * The keyword expression currently being handled in its unelaborated form.
   */
  readonly unelaboratedExpression?: SemanticGraph | undefined
  /**
   * For a call made by a standard library function, where the call's result
   * ends up in the program (see `resultDestinationOf`).
   */
  readonly resultDestination?: ResultDestination | undefined
}

/**
 * Where the result of a call ends up: `writtenAs` evaluates to it where
 * `context` is, within objects binding `keysBound`.
 */
export type ResultDestination = {
  readonly context: ExpressionContext
  readonly writtenAs: ObjectNode
  readonly keysBound: ReadonlySet<Atom>
}

/**
 * Where the result of the call made in `context` ends up: the `@apply` being
 * elaborated, or else the destination the caller gave.
 */
export const resultDestinationOf = (
  context: ExpressionContext,
): Option<ResultDestination> =>
  (
    context.unelaboratedExpression !== undefined &&
    isExpression(context.unelaboratedExpression) &&
    context.unelaboratedExpression['0'] === '@apply'
  ) ?
    option.makeSome({
      context,
      writtenAs: context.unelaboratedExpression,
      keysBound: noNames,
    })
  : context.resultDestination !== undefined ?
    option.makeSome(context.resultDestination)
  : option.none

/**
 * A scope object spliced into the program to apply a function, at `location`.
 * Some of its keys stand for bindings elsewhere (e.g. the function's own name
 * for its definition); `bindingLocations` holds their locations.
 */
export type CallScope = {
  readonly location: KeyPath
  readonly bindingLocations: ReadonlyMap<Atom, KeyPath>
}

export type ApplicationChainEntry = {
  /** The applied function's definition location, stringified. */
  readonly locationKey: KeyPathStringifiedForInternalUse
  /** The applied function's expression, compared by reference. */
  readonly expression: FunctionExpression
  /** Whether the application began in a speculative position. */
  readonly speculative: boolean
}

/**
 * Copy configuration and application state to a new `ExpressionContext`. Use
 * this whenever an application site's context comes from somewhere other than
 * its call site (e.g. applications occurring within the standard library).
 */
export const withDynamicEvaluationState = (
  base: ExpressionContext,
  source: ExpressionContext,
): ExpressionContext => ({
  ...base,
  configuration: source.configuration,
  applicationsAreSpeculative: source.applicationsAreSpeculative,
  applicationChain: source.applicationChain,
})

export type KeywordElaborationResult = Either<ElaborationError, SemanticGraph>

export type KeywordHandler = (
  expression: Expression,
  context: ExpressionContext,
) => KeywordElaborationResult

export type KeywordHandlers = Readonly<Record<Keyword, KeywordHandler>>

export const elaborate =
  (configuration: Configuration) =>
  (
    program: SyntaxTree,
    keywordHandlers: KeywordHandlers,
    spans?: ExpressionSpans,
  ): Either<ElaborationError, ElaboratedSemanticGraph> =>
    elaborateWithContext(
      program,
      makeInitialElaborationContext(
        configuration,
        program,
        keywordHandlers,
        spans,
      ),
    )

/**
 * The context in which elaboration of a whole program begins.
 */
export const makeInitialElaborationContext = (
  configuration: Configuration,
  program: SyntaxTree,
  keywordHandlers: KeywordHandlers,
  spans?: ExpressionSpans,
): ExpressionContext => ({
  configuration,
  keywordHandlers,
  location: [],
  mutableInferenceCache: new Map(),
  mutableFunctionParameterCache: new Map(),
  mutableBindingValues: new Map(),
  program:
    typeof program === 'string' ? program : objectNodeFromMolecule(program),
  sourceSpans: spans,
  callScopes: [],
  applicationChain: [],
})

export const elaborateWithContext = (
  program: SyntaxTree,
  context: ExpressionContext,
): Either<ElaborationError, ElaboratedSemanticGraph> =>
  either.map(
    typeof program === 'string' ?
      handleAtomWhichMayNotBeAKeyword(program)
    : elaborateWithinMolecule(program, context),
    withPhantomData<Elaborated>(),
  )

/**
 * Elaborate a keyword expression's operands (the sub-properties within its `1`
 * property), returning the expression with its operands elaborated together
 * with a context whose `program` reflects those elaborations.
 *
 * Most keyword handlers are expected to call this (though some like `@if`
 * handle subexpression elaboration more granularly) before reading/using the
 * operands. Handlers must proceed with the returned context (the original
 * context doesn't capture the operands' elaborated values, so lookups made
 * against it would resolve to stale forms).
 */
export const elaborateOperands = (
  expression: Expression,
  context: ExpressionContext,
): Either<
  ElaborationError,
  {
    readonly expression: ExpressionWithElaboratedOperands
    readonly context: ExpressionContext
  }
> => {
  const operands = expression[1]
  if (operands === undefined) {
    return either.makeRight({
      expression: withPhantomData<OperandsElaborated>()(expression),
      context,
    })
  } else if (typeof operands === 'string') {
    return either.map(
      handleAtomWhichMayNotBeAKeyword(operands),
      unescapedOperands => ({
        expression: withPhantomData<OperandsElaborated>()(
          withProperty(
            withProperty(expression, '1', unescapedOperands),
            '0',
            expression[0],
          ),
        ),
        context,
      }),
    )
  } else if (typeof operands === 'symbol' || typeof operands === 'function') {
    // The operands are already elaborated.
    return either.makeRight({
      expression: withPhantomData<OperandsElaborated>()(expression),
      context,
    })
  } else {
    return either.map(
      elaborateProperties(orderedEntriesOfObjectNode(operands), context, {
        keyPathPrefix: ['1'],
        skipReelaboration: true,
        arePlainObjectProperties: false,
      }),
      ({ properties: elaboratedOperands, program }) => ({
        expression: withPhantomData<OperandsElaborated>()(
          withProperty(
            withProperty(expression, '1', elaboratedOperands),
            '0',
            expression[0],
          ),
        ),
        context: {
          ...context,
          program: programWithValueAtKeyPath(
            program,
            [...context.location, '1'],
            elaboratedOperands,
          ),
        },
      }),
    )
  }
}

const elaborateWithinMolecule = (
  molecule: Molecule | ObjectNode,
  context: ExpressionContext,
): Either<ElaborationError, SemanticGraph> => {
  const moleculeAsSemanticGraph = asSemanticGraph(molecule)

  if (
    isExpression(moleculeAsSemanticGraph) &&
    isKeyword(moleculeAsSemanticGraph['0'])
  ) {
    // Keyword handlers are passed the raw expression; each handler explicitly
    // elaborates its own operands (typically via `elaborateOperands`).
    return handleObjectNodeWhichMayBeAExpression(moleculeAsSemanticGraph, {
      ...context,
      unelaboratedExpression: moleculeAsSemanticGraph,
    })
  } else {
    const propertiesResult = elaborateProperties(
      isSemanticGraph(molecule) ?
        orderedEntriesOfObjectNode(molecule)
      : molecule.entries,
      context,
      {
        keyPathPrefix: [],
        skipReelaboration: context.skipReelaboration,
        arePlainObjectProperties: true,
      },
    )
    if (either.isLeft(propertiesResult)) {
      // Immediately bail on error.
      return propertiesResult
    } else {
      const possibleExpressionAsObjectNode = propertiesResult.value.properties
      const keysNeedingReelaboration =
        propertiesResult.value.keysNeedingReelaboration
      let updatedProgram = propertiesResult.value.program

      // Re-elaborate nodes which are still not fully-elaborated now that
      // sibling properties have been processed. This resolves forward
      // references where a `@lookup` is elaborated before its target (e.g. in a
      // program like `{ a: :b, b: :identity(42) }`, the `:b` lookup originally
      // resolved to the raw `:identity` application rather than its return
      // value.
      //
      // Re-elaboration repeats until a fixed point is reached where no progress
      // is made (a chain of forward references may require multiple passes, and
      // cycles like `{ a: :a }` simply don't make progress). Only properties
      // whose elaboration produced unelaborated nodes are re-elaborated.
      //
      // The nested `elaborateWithContext` call uses `skipReelaboration` to
      // prevent cascading: without it, each re-elaborated subtree would run
      // its own re-elaboration loops, causing exponential blowup in recursive
      // programs.
      //
      // TODO: Consider less-imperative/more-functional approaches for this (and
      // also for elaboration as a whole).
      if (!context.skipReelaboration) {
        let madeProgress = true
        while (madeProgress && keysNeedingReelaboration.size > 0) {
          madeProgress = false
          for (const key of keysNeedingReelaboration) {
            const location = [...context.location, key]
            const value = possibleExpressionAsObjectNode[key]
            if (value === undefined) {
              keysNeedingReelaboration.delete(key)
              continue
            }
            const serialized = serialize(value)
            if (either.isLeft(serialized)) {
              continue
            }
            const reelaborationResult = elaborateWithContext(serialized.value, {
              ...context,
              location,
              program: updatedProgram,
              skipReelaboration: true,
            })
            if (
              either.isLeft(reelaborationResult) ||
              containsAnyUnelaboratedNodes(reelaborationResult.value)
            ) {
              continue
            }
            possibleExpressionAsObjectNode[key] = reelaborationResult.value
            updatedProgram = programWithValueAtKeyPath(
              updatedProgram,
              location,
              reelaborationResult.value,
            )
            context.mutableBindingValues.set(
              stringifyKeyPathForInternalUse(location),
              reelaborationResult.value,
            )
            recordPartialValue(context, updatedProgram)
            keysNeedingReelaboration.delete(key)
            madeProgress = true
          }
        }
      }

      // Directly-written keyword expressions were already handled above, but a
      // `0` property which elaborated to a string may be a computed keyword.
      const possibleKeyword = possibleExpressionAsObjectNode['0']
      if (possibleKeyword === undefined) {
        // The input didn't have a `0` property, so it's not an expression.
        return either.makeRight(possibleExpressionAsObjectNode)
      } else {
        return option.match(extractStringValueIfPossible(possibleKeyword), {
          none: () => {
            // The `0` property was not a string, so it's not an expression.
            return either.makeRight(possibleExpressionAsObjectNode)
          },
          some: possibleKeywordAsString =>
            handleObjectNodeWhichMayBeAExpression(
              {
                ...possibleExpressionAsObjectNode,
                0: possibleKeywordAsString,
              },
              {
                ...context,
                program: updatedProgram,
                location: context.location,
                unelaboratedExpression: moleculeAsSemanticGraph,
              },
            ),
        })
      }
    }
  }
}

const handleObjectNodeWhichMayBeAExpression = (
  node: ObjectNode & { readonly 0: Atom },
  context: ExpressionContext,
): Either<ElaborationError, SemanticGraph> => {
  const possibleKeyword = node[0]
  const result =
    isKeyword(possibleKeyword) ?
      context.keywordHandlers[possibleKeyword](
        withProperty(node, '0', possibleKeyword),
        context,
      )
    : /^@[^@]/.test(possibleKeyword) ?
      either.makeLeft({
        kind: 'unknownKeyword',
        message: `unknown keyword: \`${possibleKeyword}\``,
      })
    : either.makeRight(
        withProperty(node, '0', unescapeKeywordSigil(possibleKeyword)),
      )

  return either.mapLeft(result, attachSpanIfAbsent(context))
}

/**
 * Elaborate each of the given properties, updating the program.
 *
 * The returned `properties` and `keysNeedingReelaboration` are freshly-created
 * and may be safely mutated at return sites.
 */
const elaborateProperties = (
  propertiesToElaborate: readonly (readonly [Atom, SemanticGraph | Molecule])[],
  context: ExpressionContext,
  options: {
    /** Appended to `context.location` to locate the properties themselves. */
    readonly keyPathPrefix: KeyPath
    readonly skipReelaboration: true | undefined
    /**
     * Whether the properties are a plain object's rather than a keyword
     * expression's operands. A plain object's properties are bindings, so their
     * elaborated values are recorded in `mutableBindingValues`.
     */
    readonly arePlainObjectProperties: boolean
  },
): Either<
  ElaborationError,
  {
    readonly properties: Writable<ObjectNode>
    readonly program: SemanticGraph
    readonly keysNeedingReelaboration: Set<Atom>
  }
> => {
  const properties: Writable<ObjectNode> = objectNodeFromOrderedEntries([])

  // Used to initialize the resulting `ObjectNode`'s `orderedKeys` sidecar.
  const orderedKeysAccumulator: Atom[] = []

  let updatedProgram = context.program
  const keysNeedingReelaboration = new Set<Atom>()
  // When a function's body is re-elaborated, the program holds this object
  // serialized, so the entry keeps the previous value (whose functions are
  // elaborated).
  if (
    options.arePlainObjectProperties &&
    !context.mutableBindingValues.has(
      stringifyKeyPathForInternalUse(context.location),
    )
  ) {
    recordPartialValue(context, updatedProgram)
  }

  for (const [key, value] of propertiesToElaborate) {
    const keyUpdateResult = handleAtomWhichMayNotBeAKeyword(key)
    if (either.isLeft(keyUpdateResult)) {
      // Immediately bail on error.
      return keyUpdateResult
    } else {
      const updatedKey = keyUpdateResult.value
      if (
        typeof value === 'string' ||
        typeof value === 'symbol' ||
        typeof value === 'function'
      ) {
        // No elaboration is required.
        if (!(updatedKey in properties)) {
          orderedKeysAccumulator.push(updatedKey)
        }
        properties[updatedKey] = value
      } else {
        const location = [...context.location, ...options.keyPathPrefix, key]
        const elaborationResult = elaborateWithinMolecule(value, {
          ...context,
          location,
          program: updatedProgram,
          skipReelaboration: options.skipReelaboration,
        })
        if (either.isLeft(elaborationResult)) {
          // Immediately bail on error.
          return elaborationResult
        } else {
          updatedProgram = programWithValueAtKeyPath(
            updatedProgram,
            location,
            elaborationResult.value,
          )
          if (options.arePlainObjectProperties) {
            context.mutableBindingValues.set(
              stringifyKeyPathForInternalUse(location),
              elaborationResult.value,
            )
            recordPartialValue(context, updatedProgram)
          }
          if (!(updatedKey in properties)) {
            orderedKeysAccumulator.push(updatedKey)
          }
          properties[updatedKey] = elaborationResult.value
          if (
            options.skipReelaboration === undefined &&
            typeof elaborationResult.value !== 'string' &&
            containsAnyUnelaboratedNodes(elaborationResult.value)
          ) {
            keysNeedingReelaboration.add(updatedKey)
          }
        }
      }
    }
  }
  properties[orderedKeys] = orderedKeysAccumulator

  // At this point `properties` may still have raw escape sequences.
  for (const [key, value] of Object.entries(properties)) {
    const valueUpdateResult =
      options.arePlainObjectProperties && key === '0' ?
        either.makeRight(value)
      : unescapeIfAtom(value)
    if (either.isLeft(valueUpdateResult)) {
      // Immediately bail on error.
      return valueUpdateResult
    } else {
      properties[key] = valueUpdateResult.value
    }
  }

  return either.makeRight({
    properties,
    program: updatedProgram,
    keysNeedingReelaboration,
  })
}

/**
 * Attach the current location's source span to a freshly-produced error,
 * leaving any already-attached (deeper, more specific) span untouched so the
 * innermost one wins.
 */
export const attachSpanIfAbsent =
  (context: ExpressionContext) =>
  (error: ElaborationError): ElaborationError => {
    if (error.span !== undefined) {
      return error
    } else {
      const span = spanForLocation(context.sourceSpans, context.location)
      if (span === undefined) {
        return error
      } else {
        return { ...error, span }
      }
    }
  }

/**
 * Resolve a location to its source span, walking up to the nearest enclosing
 * expression when the exact node has no recorded span.
 */
const spanForLocation = (
  spans: ExpressionSpans | undefined,
  location: KeyPath,
): Span | undefined =>
  spans === undefined ? undefined : (
    (spans.get(stringifyKeyPathForInternalUse(location)) ??
    (location.length === 0 ?
      undefined
    : spanForLocation(spans, location.slice(0, -1))))
  )

/**
 * Write `value` into `program` at `keyPath`, leaving the program unchanged if
 * the path doesn't resolve (elaboration also runs on expressions which aren't
 * located in `program`, e.g. user functions called from the standard library).
 */
export const programWithValueAtKeyPath = (
  program: SemanticGraph,
  keyPath: KeyPath,
  value: SemanticGraph,
): SemanticGraph =>
  either.unwrapOrElse(
    updateValueAtKeyPathInSemanticGraph(program, keyPath, _ => value),
    _ => program,
  )

/**
 * Record a partial value of the object being elaborated at `context.location`,
 * so calls made meanwhile can use its finished parts.
 */
const recordPartialValue = (
  context: ExpressionContext,
  program: SemanticGraph,
): void =>
  option.match(applyKeyPathToSemanticGraph(program, context.location), {
    none: _ => undefined,
    some: partialValue => {
      context.mutableBindingValues.set(
        stringifyKeyPathForInternalUse(context.location),
        partialValue,
      )
    },
  })

const unescapeIfAtom = (
  value: SemanticGraph,
): Either<InvalidSyntaxTreeError, SemanticGraph> =>
  option.match(extractStringValueIfPossible(value), {
    none: _ => either.makeRight(value),
    some: handleAtomWhichMayNotBeAKeyword,
  })

const handleAtomWhichMayNotBeAKeyword = (
  atom: Atom,
): Either<InvalidSyntaxTreeError, Atom> => {
  if (/^@[^@]/.test(atom)) {
    return either.makeLeft({
      kind: 'invalidSyntaxTree',
      message: `keywords cannot be used here: ${atom}`,
    })
  } else {
    return either.makeRight(unescapeKeywordSigil(atom))
  }
}

const unescapeKeywordSigil = (value: string) =>
  value.startsWith('@@') ? value.substring(1) : value
