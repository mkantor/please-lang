import either, { type Either } from '@matt.kantor/either'
import option, { type Option } from '@matt.kantor/option'
import type { ElaborationError } from '../../../errors.js'
import {
  alternativesOf,
  applicableFunctionSignatures,
  argumentWithOwnTypeParametersInstantiated,
  attachSpanIfAbsent,
  containedTypeParameters,
  containsAnyUnelaboratedNodes,
  elaborateOperands,
  getTypesForFlexibleTypeParameters,
  inferType,
  isAssignable,
  isFunctionNode,
  makeApplyExpression,
  readApplyExpression,
  rigidTypeParameterIdentities,
  stringifyResolvedTypeForEndUser,
  supplyTypeArgument,
  supplyTypeArguments,
  typeParameterAssignableToConstraintKey,
  typeParameterIdentitiesWithinType,
  typeParametersChosenByAppliedFunction,
  type ApplyExpression,
  type Expression,
  type ExpressionContext,
  type SemanticGraph,
  type Type,
  type TypeParameter,
  type UnionType,
} from '../../../semantics.js'
import { isReference } from './index-handler.js'

const checkArgumentType = (
  argumentType: Type,
  parameterType: Type,
  rigidTypeParameters: ReadonlySet<symbol>,
): Either<ElaborationError, undefined> => {
  const flexibleTypeArgumentsInferredFrom = (argumentTypeToInferFrom: Type) =>
    getTypesForFlexibleTypeParameters({
      parameterType,
      argumentType: argumentTypeToInferFrom,
      rigidTypeParameters,
    })
  const flexibleTypeArguments = flexibleTypeArgumentsInferredFrom(argumentType)

  const isValidWith = (typeArgumentsToTry: ReadonlyMap<TypeParameter, Type>) =>
    isAssignable({
      source: argumentType,
      target: supplyTypeArguments(parameterType, typeArgumentsToTry),
      rigidTypeParameters,
    })

  // Inferred type arguments can mention the argument's own type parameters (in
  // `:apply(1)(:identity)`, `apply`'s `?result` becomes `identity`'s `?value`),
  // which `isValidWith` only instantiates on the argument's side. This version
  // instantiates such type parameters before checking validity.
  const isValidWithOwnTypeParametersInstantiated = () =>
    isValidWith(
      flexibleTypeArgumentsInferredFrom(
        argumentWithOwnTypeParametersInstantiated({
          argumentType,
          parameterType,
          rigidTypeParameters: () => rigidTypeParameters,
        }),
      ),
    )

  // This version tries such type arguments at their type parameters'
  // constraints.
  // TODO: Avoiding own type parameters in every type argument at once can
  // reject a valid argument, e.g. `:apply(:identity)(:twice)(5)`, which only
  // needs `?result` replaced.
  const isValidWithOwnTypeParametersAvoided = () =>
    isValidWith(
      withTypeArgumentsAvoiding(
        flexibleTypeArguments,
        typeParameterIdentitiesWithinType(argumentType)
          .difference(rigidTypeParameters)
          .difference(typeParameterIdentitiesWithinType(parameterType)),
        rigidTypeParameters,
      ),
    )

  if (
    isValidWith(flexibleTypeArguments) ||
    isValidWithOwnTypeParametersInstantiated() ||
    isValidWithOwnTypeParametersAvoided()
  ) {
    return either.makeRight(undefined)
  } else {
    // Type arguments can't be inferred from a stuck argument or one whose upper
    // bound is a union (e.g. an `@if` whose condition isn't known yet), so its
    // alternatives are checked individually (every one must be valid).
    const hasTypeArgumentsToInfer =
      parameterType.kind !== 'parameter' &&
      !typeParameterIdentitiesWithinType(parameterType).isSubsetOf(
        rigidTypeParameters,
      )
    return option.match(
      hasTypeArgumentsToInfer ? alternativesOf(argumentType) : option.none,
      {
        none: _ => {
          const parameterTypeOrConstraint =
            (
              parameterType.kind === 'parameter' &&
              !rigidTypeParameters.has(parameterType.identity)
            ) ?
              parameterType.constraint.assignableTo
            : parameterType
          // Compute upper bounds here because rendering doesn't know which type
          // parameters are rigid.
          const simplifiedParameterType =
            parameterTypeOrConstraint.kind === 'intrinsicApplication' ?
              parameterTypeOrConstraint.computeUpperBound(
                parameterTypeOrConstraint.parameterTypes,
                rigidTypeParameters,
              )
            : parameterTypeOrConstraint
          return either.makeLeft({
            kind: 'typeMismatch',
            message: `argument with type \`${stringifyResolvedTypeForEndUser(asWrittenInAnnotations(argumentType))}\` is not assignable to the parameter type \`${stringifyResolvedTypeForEndUser(asWrittenInAnnotations(simplifiedParameterType))}\``,
          })
        },
        some: alternatives =>
          either.map(
            either.sequence(
              alternatives.map(alternative =>
                checkArgumentType(
                  alternative,
                  parameterType,
                  rigidTypeParameters,
                ),
              ),
            ),
            _ => undefined,
          ),
      },
    )
  }
}

/**
 * `typeArguments` with those mentioning any member of `typeParameters` replaced
 * by its constraint (unless it also mentions a rigid type parameter).
 */
const withTypeArgumentsAvoiding = (
  typeArguments: ReadonlyMap<TypeParameter, Type>,
  typeParameters: ReadonlySet<symbol>,
  rigidTypeParameters: ReadonlySet<symbol>,
): ReadonlyMap<TypeParameter, Type> => {
  const isReplaceable = (typeArgument: Type) => {
    const mentioned = typeParameterIdentitiesWithinType(typeArgument)
    return (
      !mentioned.isDisjointFrom(typeParameters) &&
      mentioned.isDisjointFrom(rigidTypeParameters)
    )
  }
  return new Map(
    typeArguments
      .entries()
      .map(([typeParameter, typeArgument]): readonly [TypeParameter, Type] => [
        typeParameter,
        isReplaceable(typeArgument) ?
          typeParameter.constraint.assignableTo
        : typeArgument,
      ]),
  )
}

/**
 * A "correlated scrutinee" is a type parameter that the given `functionType` is
 * stuck on, whose constraint is a union, and which `argumentType` also
 * mentions. The function and argument are *correlated*. For example, given this
 * function:
 *
 * ```plz
 * (object: {
 *   a: :Integer
 *   f: :Integer ~> :Something
 * } | {
 *   a: :Boolean
 *   f: :Boolean ~> :Something
 * }) => :object.f(:object.a)
 * ```
 *
 * `:object.f(:object.a)` is a correlated application. Static analysis must
 * prove that this expression is valid for every individual member of `object`'s
 * union type, and `CorrelatedScrutinee` is an intermediate concept used during
 * that analysis.
 */
const correlatedScrutinee = (
  functionType: Type,
  argumentType: Type,
): Option<CorrelatedScrutinee> => {
  const argumentParameterIdentities =
    typeParameterIdentitiesWithinType(argumentType)
  const [scrutinee] = containedTypeParameters(functionType)
    .values()
    .filter(
      ({ keyPath }) =>
        !keyPath.includes(typeParameterAssignableToConstraintKey),
    )
    .flatMap(({ typeParameters }) => typeParameters.members)
    .flatMap(typeParameter => {
      const constraint = typeParameter.constraint.assignableTo
      return (
          constraint.kind === 'union' &&
            argumentParameterIdentities.has(typeParameter.identity) &&
            constraint.members
              .values()
              .some(member => typeof member !== 'string')
        ) ?
          [{ parameter: typeParameter, constraint: constraint }]
        : []
    })
  return scrutinee === undefined ? option.none : option.makeSome(scrutinee)
}
type CorrelatedScrutinee = {
  readonly parameter: TypeParameter
  readonly constraint: UnionType
}

/**
 * Check that applying `functionType` to `argumentType` is valid.
 *
 * When the function and argument are correlated through a union-constrained
 * type parameter (and the function's type is stuck, not just a plain
 * `FunctionType` or union thereof), the check is distributed over that union's
 * members so the correlation is respected (see `correlatedScrutinee`'s docblock
 * for an example).
 *
 * Otherwise the argument is checked against the (possibly-union-typed) function
 * directly.
 */
const checkApplication = (
  argument: SemanticGraph,
  functionType: Type,
  argumentType: Type,
  rigidTypeParameters: ReadonlySet<symbol>,
): Either<ElaborationError, undefined> =>
  option.match(applicableFunctionSignatures(functionType), {
    none: _ =>
      either.makeLeft({
        kind: 'invalidExpression',
        message: `only functions can be applied, but got a \`${stringifyResolvedTypeForEndUser(functionType)}\``,
      }),
    some: signatures => {
      const analysisResults = option.match(
        functionType.kind === 'function' ?
          option.none
        : correlatedScrutinee(functionType, argumentType),
        {
          none: _ =>
            signatures.map(signature =>
              checkArgumentType(
                argumentType,
                signature.parameter,
                rigidTypeParameters.union(
                  typeParametersChosenByAppliedFunction(signature.parameter),
                ),
              ),
            ),
          some: ({ parameter, constraint }) =>
            [...constraint.members].flatMap(member =>
              typeof member === 'string' ?
                []
              : [
                  checkApplication(
                    argument,
                    supplyTypeArgument(functionType, parameter, member),
                    supplyTypeArgument(argumentType, parameter, member),
                    rigidTypeParameters,
                  ),
                ],
            ),
        },
      )
      return either.map(either.sequence(analysisResults), _ => undefined)
    },
  })

/**
 * For example, `:Integer ~> :Integer` instead of
 * `(?"f.#parameter": :Integer) ~> (?"f.#return": :Integer)`.
 */
const asWrittenInAnnotations = (type: Type): Type => {
  const occurrences = [
    ...containedTypeParameters(type)
      .values()
      .flatMap(({ typeParameters }) => typeParameters.members),
  ]
  return occurrences
    .filter(
      typeParameter =>
        typeParameter.isBoundByFunctionTypeInAnnotation &&
        // `?b ~> :b` can't be written without its type parameter.
        occurrences.filter(other => other.identity === typeParameter.identity)
          .length === 1,
    )
    .reduce<Type>(
      (partiallyRewrittenType, typeParameter) =>
        supplyTypeArgument(
          partiallyRewrittenType,
          typeParameter,
          typeParameter.constraint.assignableTo,
        ),
      type,
    )
}

export const applyKeywordHandler = (
  expression: Expression,
  context: ExpressionContext,
): Either<ElaborationError, SemanticGraph> =>
  either.flatMap(
    readAndAnalyzeApplyExpression(expression, context),
    (applyExpression): Either<ElaborationError, SemanticGraph> => {
      const functionToApply = applyExpression[1].function
      const argument = applyExpression[1].argument

      // The residual form for stuck/deferred applications. Elaborated arguments
      // are kept, but if the function referred to a binding by name in the
      // source it stays that way when residualizing.
      const residualFunction: SemanticGraph | undefined =
        context.unelaboratedExpression === undefined ?
          undefined
        : either.match(readApplyExpression(context.unelaboratedExpression), {
            right: unelaboratedApplyExpression => {
              const unelaboratedFunctionToApply =
                unelaboratedApplyExpression[1].function
              return isReference(unelaboratedFunctionToApply) ?
                  unelaboratedFunctionToApply
                : undefined
            },
            left: _ => undefined,
          })
      const residualApplyExpression =
        residualFunction === undefined ? applyExpression : (
          makeApplyExpression({ function: residualFunction, argument })
        )

      if (containsAnyUnelaboratedNodes(argument)) {
        // The argument isn't ready, so keep the @apply unelaborated.
        return either.makeRight(residualApplyExpression)
      } else if (isFunctionNode(functionToApply)) {
        const result = functionToApply(argument, context)
        if (either.isLeft(result)) {
          if (result.value.kind === 'dependencyUnavailable') {
            // Keep the @apply unelaborated.
            return either.makeRight(residualApplyExpression)
          } else {
            return either.makeLeft(result.value)
          }
        } else {
          return result
        }
      } else if (containsAnyUnelaboratedNodes(functionToApply)) {
        // The function isn't ready, so keep the @apply unelaborated.
        return either.makeRight(residualApplyExpression)
      } else {
        return either.makeLeft({
          kind: 'invalidExpression',
          message: 'only functions can be applied',
        })
      }
    },
  )

export const readAndAnalyzeApplyExpression = (
  expression: Expression,
  context: ExpressionContext,
): Either<ElaborationError, ApplyExpression> =>
  either.flatMap(
    elaborateOperands(expression, context),
    ({ expression, context }) =>
      either.flatMap(readApplyExpression(expression), applyExpression => {
        const functionToApply = applyExpression[1].function
        const argument = applyExpression[1].argument

        const subContextForFunction = {
          ...context,
          location: [...context.location, '1', 'function'],
        }
        const subContextForArgument = {
          ...context,
          location: [...context.location, '1', 'argument'],
        }

        const argumentTypeCheck = either.flatMap(
          either.sequence([
            either.mapLeft(
              inferType(functionToApply, subContextForFunction),
              attachSpanIfAbsent(subContextForFunction),
            ),
            either.mapLeft(
              inferType(argument, subContextForArgument),
              attachSpanIfAbsent(subContextForArgument),
            ),
          ]),
          ([functionType, argumentType]) =>
            either.flatMap(
              rigidTypeParameterIdentities(context),
              rigidTypeParameters =>
                either.mapLeft(
                  checkApplication(
                    argument,
                    functionType,
                    argumentType,
                    rigidTypeParameters,
                  ),
                  error =>
                    // A `typeMismatch` here means the argument didn't fit the
                    // parameter, so blame the argument specifically.
                    error.kind === 'typeMismatch' ?
                      attachSpanIfAbsent(subContextForArgument)(error)
                    : error,
                ),
            ),
        )

        return either.map(argumentTypeCheck, _ => applyExpression)
      }),
  )
