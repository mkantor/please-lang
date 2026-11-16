import either from '@matt.kantor/either'
import option, { type Option } from '@matt.kantor/option'
import type { RemoveIndexSignatures } from '../../utility-types.js'
import { keywordHandlers as compilerKeywordHandlers } from '../compiling.js'
import type { Atom, SyntaxTree } from '../parsing.js'
import {
  elaborateOperands,
  isFunctionNode,
  keyPathToLookupExpression,
  makeNativeFunctionNode,
  makeObjectNode,
  readRuntimeExpression,
  serialize,
  types,
  type FunctionNode,
  type KeywordHandlers,
  type ObjectNode,
  type Type,
} from '../semantics.js'
import type { NonEmptyKeyPath } from '../semantics/key-path.js'
import {
  makeTypeParameter,
  type FunctionType,
  type ObjectType,
  type OpaqueType,
  type UnionType,
} from '../semantics/type-system.js'

/**
 * Like `RuntimeContextNode`, but as native JavaScript values (not a
 * `SemanticGraph`) and lacking `program`.
 */
export type RuntimeContext = {
  readonly arguments: { readonly lookup: (key: Atom) => Option<Atom> }
  readonly environment: { readonly lookup: (key: Atom) => Option<Atom> }
  readonly log: (value: SyntaxTree) => void
}

const serializeFunction =
  (runtimeFunctionParameterName: Option<string>) =>
  (keyPath: NonEmptyKeyPath) => {
    const serialize = either.map(
      option.match(runtimeFunctionParameterName, {
        none: _ =>
          either.makeLeft({
            kind: 'unserializableValue',
            message: 'the runtime function cannot be serialized',
          }),
        some: either.makeRight,
      }),
      parameterName => keyPathToLookupExpression([parameterName, ...keyPath]),
    )
    return () => serialize
  }

const logValue = makeTypeParameter('value', { assignableTo: types.something })

const atomLookupFunction = (
  lookup: (key: Atom) => Option<Atom>,
  serialize: FunctionNode['serialize'],
) =>
  makeNativeFunctionNode({
    signature: {
      parameter: types.atom,
      return: types.option(types.atom),
    },
    serialize,
    call: key =>
      typeof key !== 'string' ?
        either.makeLeft({
          kind: 'panic',
          message: 'key was not an atom',
        })
      : either.makeRight(
          option.match(lookup(key), {
            none: _ => makeObjectNode({ tag: 'none' }),
            some: value => makeObjectNode({ tag: 'some', value }),
          }),
        ),
  })

const runtimeContextNode = (
  runtimeContext: RuntimeContext,
  startTime: Date,
  runtimeFunctionParameterName: Option<string>,
) => {
  const serializeRuntimeContextFunction = serializeFunction(
    runtimeFunctionParameterName,
  )
  return makeObjectNode({
    arguments: makeObjectNode({
      lookup: atomLookupFunction(
        runtimeContext.arguments.lookup,
        serializeRuntimeContextFunction(['arguments', 'lookup']),
      ),
    }),
    environment: makeObjectNode({
      lookup: atomLookupFunction(
        runtimeContext.environment.lookup,
        serializeRuntimeContextFunction(['environment', 'lookup']),
      ),
    }),
    log: makeNativeFunctionNode({
      signature: {
        parameter: logValue,
        return: logValue,
      },
      serialize: serializeRuntimeContextFunction(['log']),
      call: output => {
        const serializationResult = serialize(output)
        if (either.isLeft(serializationResult)) {
          return either.makeLeft({
            kind: 'panic',
            message: serializationResult.value.message,
          })
        } else {
          runtimeContext.log(serializationResult.value)
          return either.makeRight(output)
        }
      },
    }),
    program: makeObjectNode({
      start_time: startTime.toISOString(),
    }),
  }) satisfies RuntimeContextNode
}

export const keywordHandlers = (
  runtimeContext: RuntimeContext,
  startTime: Date,
): KeywordHandlers => ({
  ...compilerKeywordHandlers,
  /**
   * Evaluates the given function, passing it the runtime context.
   */
  '@runtime': (expression, dispatchContext) =>
    either.flatMap(
      elaborateOperands(expression, dispatchContext),
      ({ expression, context: expressionContext }) =>
        either.flatMap(
          readRuntimeExpression(expression),
          ({ 1: { function: runtimeFunction } }) => {
            if (!isFunctionNode(runtimeFunction)) {
              return either.makeLeft({
                kind: 'panic',
                message:
                  'a function must be provided via the property `function` or `0`',
              })
            } else {
              const result = runtimeFunction(
                runtimeContextNode(
                  runtimeContext,
                  startTime,
                  runtimeFunction.parameterName,
                ),
                expressionContext,
              )
              return either.mapLeft(result, error => ({
                // The runtime function panicked or had an unavailable
                // dependency (which results in a panic anyway in this context).
                kind: 'panic',
                message: error.message,
              }))
            }
          },
        ),
    ),
})

type TypeToNode<T extends Type> =
  T extends FunctionType ? FunctionNode & { readonly signature: T['signature'] }
  : T extends ObjectType ?
    RemoveIndexSignatures<
      ObjectNode & {
        readonly [K in keyof T['children']]: TypeToNode<T['children'][K]>
      }
    >
  : T extends UnionType & { members: Set<infer Member> } ? Member
  : T extends OpaqueType ?
    string // All opaque types are atoms.
  : never // TODO: Consider supporting other type formats.

type RuntimeContextNode = TypeToNode<typeof types.runtimeContext>
