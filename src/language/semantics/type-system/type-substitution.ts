import either, { type Either } from '@matt.kantor/either'
import option, { type Option } from '@matt.kantor/option'
import type { FunctionNodeCallError } from '../function-node.js'
import type { NonEmptyKeyPath } from '../key-path.js'
import { objectNodeFromOrderedEntries } from '../object-node.js'
import type { SemanticGraph } from '../semantic-graph.js'
import { nothing } from './prelude-types.js'
import {
  effectiveExcessClauses,
  isAssignable,
  noRigidTypeParameters,
} from './subtyping.js'
import {
  makeApplicationType,
  type ApplicationType,
} from './type-formats/application-type.js'
import {
  makeFunctionType,
  type FunctionType,
} from './type-formats/function-type.js'
import {
  makeIndexedAccessType,
  type IndexedAccessType,
} from './type-formats/indexed-access-type.js'
import {
  makeIntrinsicApplicationType,
  type IntrinsicApplicationBound,
  type IntrinsicApplicationType,
} from './type-formats/intrinsic-application-type.js'
import { matchTypeFormat } from './type-formats/match-type-format.js'
import { makeObjectType } from './type-formats/object-type.js'
import {
  makeTypeParameter,
  typeParameterWithConstraint,
  type TypeParameter,
} from './type-formats/type-parameter-type.js'
import {
  isBottomType,
  isCanonicalTopType,
  type Type,
} from './type-formats/type.js'
import { makeUnionType, unionOfTypes } from './type-formats/union-type.js'
import {
  atomKeyPathComponentFromType,
  functionParameterKey,
  functionReturnKey,
  nestedIndexedAccess,
  typeParameterAssignableToConstraintKey,
  type TypeKeyPath,
} from './type-key-path.js'
import {
  containedTypeParameters,
  typeParameterIdentitiesWithinType,
} from './type-parameter-analysis.js'

/**
 * Drill into `type` using the given `keyPath`, returning `none` whenever no
 * match is found. A union can be drilled into only when every member contains
 * the key path; otherwise `none` is returned. A resolved type may legitimately
 * be the bottom type (e.g. `:Nothing`), which is distinct from `none`.
 */
export const applyKeyPathToType = (
  type: Type,
  keyPath: TypeKeyPath,
): Option<Type> => {
  const [firstKey, ...remainingKeyPath] = keyPath
  if (firstKey === undefined) {
    // If the key path is empty, this is the type we're looking for.
    return option.makeSome(type)
  } else if (typeof firstKey === 'object') {
    switch (firstKey.kind) {
      case 'parameter':
        // A type parameter key keeps the access stuck (it reduces once the key
        // is instantiated), but only when the path resolves for the parameter's
        // constraint. Without this guard an instantiation could access a
        // missing property.
        return option.map(
          applyKeyPathToType(type, [
            firstKey.constraint.assignableTo,
            ...remainingKeyPath,
          ]),
          _typeAtKeyPathInConstraint =>
            nestedIndexedAccess(type, [firstKey, ...remainingKeyPath]),
        )
      case 'union': {
        const resultsPerKeyPossibility = [...firstKey.members].map(
          firstKeyMember =>
            applyKeyPathToType(type, [firstKeyMember, ...remainingKeyPath]),
        )
        // The runtime key could be any member, so every possible path must be
        // valid.
        return option.map(
          option.sequence(resultsPerKeyPossibility),
          unionOfTypes,
        )
      }
    }
  } else {
    // Indexing into a stuck type stays stuck, provided the key path is valid
    // for the type's upper bound (which accounts for every type the stuck
    // type could resolve to). Otherwise the property definitely doesn't
    // exist. If the upper bound is itself still stuck, no progress can be
    // made and the property can't be confirmed to exist.
    const applyKeyPathToStuckType = (
      stuckType: ApplicationType | IndexedAccessType | IntrinsicApplicationType,
    ): Option<Type> => {
      const upperBound = replaceAllTypeParametersWithTheirConstraints(stuckType)
      return upperBound.kind === stuckType.kind ?
          option.none
        : option.map(
            applyKeyPathToType(upperBound, keyPath),
            _typeAtKeyPathInUpperBound =>
              nestedIndexedAccess(stuckType, [firstKey, ...remainingKeyPath]),
          )
    }
    return matchTypeFormat<Option<Type>>(type, {
      application: applyKeyPathToStuckType,
      intrinsicApplication: applyKeyPathToStuckType,
      function: type => {
        if (typeof firstKey === 'string') {
          // Functions do not have properties.
          return option.none
        } else {
          switch (firstKey) {
            case functionParameterKey:
              return option.map(
                applyKeyPathToType(type.signature.parameter, remainingKeyPath),
                parameter =>
                  makeFunctionType({
                    parameter,
                    return: type.signature.return,
                  }),
              )
            case functionReturnKey:
              return option.map(
                applyKeyPathToType(type.signature.return, remainingKeyPath),
                returnType =>
                  makeFunctionType({
                    parameter: type.signature.parameter,
                    return: returnType,
                  }),
              )
            case typeParameterAssignableToConstraintKey:
              // Functions aren't type parameters.
              return option.none
          }
        }
      },
      object: type => {
        if (typeof firstKey === 'string') {
          const child = type.children[firstKey]
          if (child === undefined) {
            return option.none
          } else {
            return applyKeyPathToType(child, remainingKeyPath)
          }
        } else {
          // Objects have properties, not parameters/returns/constraints/etc.
          return option.none
        }
      },
      indexedAccess: applyKeyPathToStuckType,
      opaque: _type => option.none,
      parameter: type => {
        if (typeof firstKey === 'string') {
          // Indexing into a type parameter yields a stuck (object-neutral)
          // indexed access, kept dependent on the parameter so it can be reduced
          // once the parameter is instantiated. This is only done when the key
          // path is valid for the parameter's constraint; otherwise the property
          // genuinely doesn't exist.
          return option.map(
            applyKeyPathToType(type.constraint.assignableTo, keyPath),
            _typeAtKeyPathInConstraint =>
              nestedIndexedAccess(type, [firstKey, ...remainingKeyPath]),
          )
        } else {
          switch (firstKey) {
            case typeParameterAssignableToConstraintKey:
              return option.map(
                applyKeyPathToType(
                  type.constraint.assignableTo,
                  remainingKeyPath,
                ),
                assignableTo =>
                  makeTypeParameter(
                    type.name,
                    { assignableTo },
                    type.valueKeyPath,
                  ),
              )
            case functionParameterKey:
            case functionReturnKey:
              // Type parameters aren't function types, and drilling into the
              // constraint would lose precision.
              return option.none
          }
        }
      },
      union: type =>
        // The bottom type (an empty union) has no properties.
        type.members.size === 0 ?
          option.none
        : option.map(
            option.sequence(
              [...type.members].map(member =>
                // Atoms have no properties.
                typeof member === 'string' ?
                  option.none
                : applyKeyPathToType(member, keyPath),
              ),
            ),
            unionOfTypes,
          ),
    })
  }
}

export const replaceAllTypeParametersWithTheirConstraints = (
  type: Type,
): Type =>
  replaceFlexibleTypeParametersWithTheirConstraints(type, noRigidTypeParameters)

export const replaceFlexibleTypeParametersWithTheirConstraints = (
  type: Type,
  rigidTypeParameters: ReadonlySet<symbol>,
): Type =>
  // Replacing `a` in `:a + 1` would leave it stuck, so use its upper bound
  // instead (unless `a` is rigid, since the upper bound would lose it).
  (
    type.kind === 'intrinsicApplication' &&
    typeParameterIdentitiesWithinType(type).isDisjointFrom(rigidTypeParameters)
  ) ?
    replaceFlexibleTypeParametersWithTheirConstraints(
      type.computeUpperBound(type.parameterTypes, rigidTypeParameters),
      rigidTypeParameters,
    )
    // TODO: Specialize the below to only traverse `type` once.
  : containedTypeParameters(type)
      .values()
      .flatMap(({ typeParameters }) => typeParameters.members)
      .filter(typeParameter => !rigidTypeParameters.has(typeParameter.identity))
      .reduce<Type>(
        (partiallyAppliedType, typeParameter) =>
          supplyTypeArgument(
            partiallyAppliedType,
            typeParameter,
            typeParameter.constraint.assignableTo,
          ),
        type,
      )

/**
 * The most specific upper bound of a type which is neither a type parameter nor
 * a stuck type, if one exists. Types which are already concrete are returned
 * unchanged, as are stuck types whose bounds can't be resolved further.
 */
export const concreteUpperBound = (type: Type): Type =>
  matchTypeFormat(type, {
    application: upperBoundOfResolvableStuckType,
    function: _ => type,
    indexedAccess: upperBoundOfResolvableStuckType,
    intrinsicApplication: upperBoundOfResolvableStuckType,
    object: _ => type,
    opaque: _ => type,
    parameter: type => concreteUpperBound(type.constraint.assignableTo),
    union: type => {
      const members = [...type.members]
      const boundedMembers = members.map(member =>
        typeof member === 'string' ? member : concreteUpperBound(member),
      )
      return (
          boundedMembers.every((member, index) => member === members[index])
        ) ?
          type
        : unionOfTypes(
            boundedMembers.map(member =>
              typeof member === 'string' ? makeUnionType([member]) : member,
            ),
          )
    },
  })

export const alternativesOf = (type: Type): Option<readonly Type[]> => {
  const upperBound = concreteUpperBound(type)
  return (
    upperBound.kind === 'union' && upperBound.members.size > 1 ?
      option.makeSome(
        [...upperBound.members].map(member =>
          typeof member === 'string' ? makeUnionType([member]) : member,
        ),
      )
    : upperBound !== type && type.kind !== 'parameter' ?
      option.makeSome([upperBound])
    : option.none
  )
}

/**
 * The most specific resolvable upper bound of a stuck type, or `none` when
 * nothing further can be resolved. It can still contain type parameters.
 */
export const upperBoundOfStuckType = (
  stuckType: ApplicationType | IndexedAccessType | IntrinsicApplicationType,
): Option<Type> =>
  option.match(resolvedStuckApplication(stuckType), {
    // This is only a fallback since a type parameter's constraint isn't an
    // upper bound where the type parameter occurs contravariantly.
    none: _ => upperBoundFromConstraints(stuckType),
    some: option.makeSome,
  })

const resolvedStuckApplication = (type: Type): Option<Type> =>
  type.kind === 'application' ? resolveApplication(type)
  : type.kind === 'indexedAccess' ?
    option.map(resolvedStuckApplication(type.object), object =>
      reduceIndexedAccess(object, type.key),
    )
  : option.none

const upperBoundFromConstraints = (
  stuckType: ApplicationType | IndexedAccessType | IntrinsicApplicationType,
): Option<Type> => {
  const substituted =
    stuckType.kind === 'indexedAccess' ?
      replaceTypeParametersWithTheirConstraintsKeyFirst(stuckType)
    : replaceAllTypeParametersWithTheirConstraints(stuckType)
  if (substituted !== stuckType) {
    return option.makeSome(substituted)
  } else {
    switch (stuckType.kind) {
      case 'application':
        return applyTypeToArgumentType(stuckType.function, stuckType.argument)
      case 'indexedAccess':
        return option.flatMap(
          either.match(atomKeyPathComponentFromType(stuckType.key), {
            left: _ => option.none,
            right: option.makeSome,
          }),
          key =>
            applyKeyPathToType(
              replaceAllTypeParametersWithTheirConstraints(stuckType.object),
              [key],
            ),
        )
      case 'intrinsicApplication':
        // TODO: Feels like this case should look like the following, but `none`
        // seems to work (I'm not sure execution can ever make it here):
        // return option.makeSome(
        //   stuckType.computeUpperBound(
        //     stuckType.parameterTypes,
        //     noRigidTypeParameters,
        //   ),
        // )
        return option.none
    }
  }
}

/**
 * Replaces the type parameters in an indexed access's key with their
 * constraints, keeping others. If it's still an indexed access after that,
 * they're all replaced.
 */
const replaceTypeParametersWithTheirConstraintsKeyFirst = (
  indexedAccess: IndexedAccessType,
): Type => {
  const reduced = reduceIndexedAccess(
    indexedAccess.object,
    replaceAllTypeParametersWithTheirConstraints(indexedAccess.key),
  )
  return reduced.kind === 'indexedAccess' ?
      replaceAllTypeParametersWithTheirConstraints(indexedAccess)
    : reduced
}

const upperBoundOfResolvableStuckType = (
  stuckType: ApplicationType | IndexedAccessType | IntrinsicApplicationType,
): Type =>
  option.match(upperBoundOfStuckType(stuckType), {
    none: _ => stuckType,
    some: concreteUpperBound,
  })

export const getTypesForTypeParameters = ({
  parameterType,
  argumentType,
}: {
  readonly parameterType: Type
  readonly argumentType: Type
}): ReadonlyMap<TypeParameter, Type> =>
  new Map(
    inferTypeArguments({ parameterType, argumentType })
      .entries()
      .map(([typeParameter, typeArgument]) => [
        typeParameter,
        typeArgument.type,
      ]),
  )

export type InferredTypeArgument = {
  readonly type: Type
  /**
   * Whether `type` is only an upper bound, e.g. one computed from a stuck type.
   */
  readonly isUpperBound: boolean
}

/**
 * Finds concrete types for the `TypeParameter`s in `parameter` by locating the
 * corresponding position for each in `argument`.
 *
 * The types are not checked for consistency with each other, nor for
 * assignability to `argument`. Callers should use `supplyInferredTypeArguments`
 * to create a concrete type and then perform any needed checks.
 */
// TODO: Key the return with identity symbols instead of full `TypeParameter`s.
export const inferTypeArguments = ({
  parameterType,
  argumentType,
}: {
  readonly parameterType: Type
  readonly argumentType: Type
}): ReadonlyMap<TypeParameter, InferredTypeArgument> => {
  // Avoid infinite recursion when we hit the top type.
  if (isCanonicalTopType(parameterType)) {
    return new Map()
  } else if (argumentType.kind === 'intrinsicApplication') {
    return parameterType.kind === 'parameter' ?
        typeArgumentFor(parameterType, argumentType)
      : asUpperBounds(
          inferTypeArguments({
            parameterType,
            argumentType:
              replaceAllTypeParametersWithTheirConstraints(argumentType),
          }),
        )
  } else if (argumentType.kind === 'application') {
    return option.match(reduceStuckApplication(argumentType), {
      some: reducedArgument =>
        inferTypeArguments({ parameterType, argumentType: reducedArgument }),
      none: _ => {
        if (parameterType.kind === 'parameter') {
          return typeArgumentFor(parameterType, argumentType)
        } else {
          const argumentUpperBound = option.match(
            resolveApplication(argumentType),
            {
              none: _ =>
                replaceAllTypeParametersWithTheirConstraints(argumentType),
              some: resolvedArgument => resolvedArgument,
            },
          )
          // When the stuck application's bound can't be resolved any further, no
          // type arguments are derivable from it (and recursing would loop
          // forever).
          return argumentUpperBound === argumentType ?
              new Map()
            : asUpperBounds(
                inferTypeArguments({
                  parameterType,
                  argumentType: argumentUpperBound,
                }),
              )
        }
      },
    })
  } else {
    return matchTypeFormat(parameterType, {
      function: parameterType =>
        argumentType.kind === 'function' ?
          new Map([
            ...inferTypeArguments({
              parameterType: parameterType.signature.return,
              argumentType: argumentType.signature.return,
            }),
            ...inferTypeArguments({
              parameterType: parameterType.signature.parameter,
              argumentType: argumentType.signature.parameter,
            }),
          ])
        : new Map(),

      object: parameterType => {
        if (argumentType.kind !== 'object') {
          return argumentType.kind === 'parameter' ?
              asUpperBounds(
                inferTypeArguments({
                  parameterType,
                  argumentType: argumentType.constraint.assignableTo,
                }),
              )
            : new Map()
        } else {
          // Type parameters in excess bounds unify against everything the
          // argument could hold beyond the parameter's required properties.
          // Which clause an unlisted key would select isn't computed here, so
          // every clause unifies against the same union (wide bindings are
          // acceptable; they're validated downstream).
          const unmatchedArgumentBound = (): Type => {
            const unmatchedArgumentChildTypes = Object.entries(
              argumentType.children,
            )
              .filter(
                ([key, _child]) => parameterType.children[key] === undefined,
              )
              .map(([_key, child]) => child)
            return unionOfTypes([
              ...unmatchedArgumentChildTypes,
              ...effectiveExcessClauses(argumentType.excess)
                .map(clause => clause.values)
                .filter(clauseValues => !isBottomType(clauseValues)),
            ])
          }
          return [
            ...Object.entries(parameterType.children).map(
              ([key, childParameter]) => {
                const childArgument = argumentType.children[key]
                return childArgument === undefined ?
                    new Map<TypeParameter, InferredTypeArgument>()
                  : inferTypeArguments({
                      parameterType: childParameter,
                      argumentType: childArgument,
                    })
              },
            ),
            ...parameterType.excess.map(clause =>
              containedTypeParameters(clause.values).size === 0 ?
                new Map<TypeParameter, InferredTypeArgument>()
                // Excess bindings come last so type parameters prefer binding
                // to required properties instead (when the same type parameter
                // appears in both places).
              : inferTypeArguments({
                  parameterType: clause.values,
                  argumentType: unmatchedArgumentBound(),
                }),
            ),
          ].reduce(
            (types, typesFromChild) => new Map([...typesFromChild, ...types]),
            new Map<TypeParameter, InferredTypeArgument>(),
          )
        }
      },

      opaque: _ => new Map(),

      // TODO: I don't think this case is solvable when the `IndexedAccessType`
      // is stuck on its key (e.g. `(?a: :b.:c)`), but when the key is concrete
      // I could perhaps use it to drill into the argument type. Is that sound?
      indexedAccess: _ => new Map(),

      // A application type in a function parameter is necessarily stuck on an
      // argument from an enclosing function that hasn't been applied, so no
      // bindings are inferred from it.
      application: _ => new Map(),

      // Likewise, a stuck intrinsic application yields no bindings.
      intrinsicApplication: _ => new Map(),

      parameter: parameterType => typeArgumentFor(parameterType, argumentType),

      union: parameterType => {
        // Union members as additional candidates enable alignment between
        // parameter unions and argument unions. For example, given a
        // `parameterType` of `(A <: atom) | object` and an `argumentType` of
        // `atom | object`, `A` should be inferred as `atom`.
        const unionMembersOf = (type: Type): readonly Type[] =>
          type.kind === 'union' ?
            [...type.members].flatMap((member): readonly Type[] =>
              typeof member === 'string' ? [makeUnionType([member])] : [member],
            )
          : []
        // A type parameter argument may not fit any parameter member as a
        // whole while its constraint's members do.
        const boundCandidates =
          argumentType.kind === 'parameter' ?
            [
              argumentType.constraint.assignableTo,
              ...unionMembersOf(argumentType.constraint.assignableTo),
            ]
          : []
        const typeArgumentsFrom =
          (parameterMember: Type) => (candidate: Type) =>
            (
              isAssignable({
                source: candidate,
                target:
                  replaceAllTypeParametersWithTheirConstraints(parameterMember),
                rigidTypeParameters: noRigidTypeParameters,
              })
            ) ?
              [
                ...inferTypeArguments({
                  parameterType: parameterMember,
                  argumentType: candidate,
                }),
              ]
            : []
        return [...parameterType.members]
          .flatMap(parameterMember =>
            typeof parameterMember === 'string' ?
              []
            : [
                ...[argumentType, ...unionMembersOf(argumentType)].flatMap(
                  typeArgumentsFrom(parameterMember),
                ),
                ...boundCandidates
                  .flatMap(typeArgumentsFrom(parameterMember))
                  .map(
                    ([typeParameter, typeArgument]) =>
                      [typeParameter, asUpperBound(typeArgument)] as const,
                  ),
              ],
          )
          .reduce(
            (typeArguments, [typeParameter, typeArgument]) =>
              typeArguments.has(typeParameter) ? typeArguments : (
                new Map([...typeArguments, [typeParameter, typeArgument]])
              ),
            new Map<TypeParameter, InferredTypeArgument>(),
          )
      },
    })
  }
}

const typeArgumentFor = (
  typeParameter: TypeParameter,
  argumentType: Type,
): ReadonlyMap<TypeParameter, InferredTypeArgument> =>
  (
    isAssignable({
      source: argumentType,
      target: replaceAllTypeParametersWithTheirConstraints(
        typeParameter.constraint.assignableTo,
      ),
      rigidTypeParameters: noRigidTypeParameters,
    })
  ) ?
    new Map([[typeParameter, { type: argumentType, isUpperBound: false }]])
  : new Map()

export const asUpperBounds = (
  typeArguments: ReadonlyMap<TypeParameter, InferredTypeArgument>,
): ReadonlyMap<TypeParameter, InferredTypeArgument> =>
  new Map(
    typeArguments
      .entries()
      .map(([typeParameter, typeArgument]) => [
        typeParameter,
        asUpperBound(typeArgument),
      ]),
  )

const asUpperBound = (
  typeArgument: InferredTypeArgument,
): InferredTypeArgument => ({
  type: typeArgument.type,
  // Only the bottom type is narrower than a singleton type.
  isUpperBound: !isSingleAtom(typeArgument.type),
})

export const isSingleAtom = (type: Type) =>
  type.kind === 'union' &&
  type.members.size === 1 &&
  [...type.members].every(member => typeof member === 'string')

/**
 * Like `getTypesForTypeParameters`, but only for the applied function's own
 * type parameters, not `rigidTypeParameters` (whose types aren't determined by
 * this argument).
 */
export const getTypesForFlexibleTypeParameters = ({
  parameterType,
  argumentType,
  rigidTypeParameters,
}: {
  readonly parameterType: Type
  readonly argumentType: Type
  readonly rigidTypeParameters: ReadonlySet<symbol>
}): ReadonlyMap<TypeParameter, Type> =>
  new Map(
    getTypesForTypeParameters({ parameterType, argumentType })
      .entries()
      .filter(
        ([typeParameter, typeArgument]) =>
          !rigidTypeParameters.has(typeParameter.identity) &&
          // `getTypesForTypeParameters` checks constraints as if no type
          // parameters were rigid.
          satisfiesConstraint(typeParameter, typeArgument, rigidTypeParameters),
      ),
  )

type Variance = 'covariant' | 'contravariant'

/**
 * For example, a function whose parameter is `(f: :Integer ~> :Integer)` chooses
 * what to pass to `f`, so its argument must accept every integer.
 */
export const typeParametersChosenByAppliedFunction = (
  parameterType: Type,
): ReadonlySet<symbol> => {
  const occurrences = occurrencesOfTypeParametersBoundByFunctionTypes(
    parameterType,
    'covariant',
  )
  return new Set(
    occurrences
      .filter(
        ([identity, variance], index) =>
          variance === 'contravariant' &&
          // TODO: Handle contravariant occurrences after the first one. For
          // example, `(f: ((a: :Integer ~> :Integer) => :a))` shouldn't accept
          // `(b: 3 ~> :Integer) => (c: 3) => :b(:c)`.
          occurrences.findIndex(([other]) => other === identity) === index,
      )
      .map(([identity]) => identity),
  )
}

const occurrencesOfTypeParametersBoundByFunctionTypes = (
  type: Type,
  variance: Variance,
): readonly (readonly [identity: symbol, variance: Variance])[] =>
  isCanonicalTopType(type) ?
    []
  : matchTypeFormat(type, {
      application: _ => [],
      function: type => [
        ...occurrencesOfTypeParametersBoundByFunctionTypes(
          type.signature.parameter,
          variance === 'covariant' ? 'contravariant' : 'covariant',
        ),
        ...occurrencesOfTypeParametersBoundByFunctionTypes(
          type.signature.return,
          variance,
        ),
      ],
      indexedAccess: _ => [],
      intrinsicApplication: _ => [],
      object: type =>
        Object.values(type.children).flatMap(child =>
          occurrencesOfTypeParametersBoundByFunctionTypes(child, variance),
        ),
      opaque: _ => [],
      parameter: type =>
        type.isBoundByFunctionTypeInAnnotation ?
          [[type.identity, variance]]
        : [],
      union: type =>
        [...type.members].flatMap(member =>
          typeof member === 'string' ?
            []
          : occurrencesOfTypeParametersBoundByFunctionTypes(member, variance),
        ),
    })

/**
 * Instantiates a function argument's own type parameters, using what it will be
 * passed or, if that isn't known yet, what it has to return.
 */
export const argumentWithOwnTypeParametersInstantiated = ({
  argumentType,
  parameterType,
  rigidTypeParameters,
}: {
  readonly argumentType: Type
  readonly parameterType: Type
  readonly rigidTypeParameters: () => ReadonlySet<symbol>
}): Type =>
  argumentType.kind === 'function' && parameterType.kind === 'function' ?
    supplyTypeArguments(
      argumentType,
      instantiationsOfArgumentsOwnTypeParameters(
        argumentType,
        parameterType,
        rigidTypeParameters().union(
          typeParametersChosenByAppliedFunction(parameterType),
        ),
      ),
    )
  : argumentType

const instantiationsOfArgumentsOwnTypeParameters = (
  argumentType: FunctionType,
  parameterType: FunctionType,
  rigidTypeParameters: ReadonlySet<symbol>,
): ReadonlyMap<TypeParameter, Type> => {
  const ownTypeParameters =
    typeParameterIdentitiesWithinType(argumentType).difference(
      rigidTypeParameters,
    )

  const instantiationsOfOwnTypeParametersByIdentity = (
    typeArguments: ReadonlyMap<TypeParameter, Type>,
  ) =>
    new Map(
      typeArguments
        .entries()
        .filter(([typeParameter, _typeArgument]) =>
          ownTypeParameters.has(typeParameter.identity),
        )
        .map(
          ([typeParameter, typeArgument]): readonly [
            symbol,
            readonly [TypeParameter, Type],
          ] => [typeParameter.identity, [typeParameter, typeArgument]],
        ),
    )

  const instantiationsFromParameters =
    instantiationsOfOwnTypeParametersByIdentity(
      getTypesForFlexibleTypeParameters({
        parameterType: argumentType.signature.parameter,
        argumentType: parameterType.signature.parameter,
        rigidTypeParameters,
      }),
    )

  const instantiationsFromReturns = instantiationsOfOwnTypeParametersByIdentity(
    getTypesForFlexibleTypeParameters({
      parameterType: argumentType.signature.return,
      argumentType: parameterType.signature.return,
      rigidTypeParameters,
    }),
  )

  const isFlexibleTypeParameter = (type: Type) =>
    type.kind === 'parameter' && !rigidTypeParameters.has(type.identity)

  return new Map(
    ownTypeParameters.values().flatMap(identity => {
      const fromParameter = instantiationsFromParameters.get(identity)
      const fromReturn = instantiationsFromReturns.get(identity)
      const instantiation =
        (
          fromParameter !== undefined &&
          !isFlexibleTypeParameter(fromParameter[1])
        ) ?
          fromParameter
        : (fromReturn ?? fromParameter)
      return instantiation === undefined ? [] : [instantiation]
    }),
  )
}

const satisfiesConstraint = (
  typeParameter: TypeParameter,
  typeArgument: Type,
  rigidTypeParameters: ReadonlySet<symbol>,
): boolean =>
  isAssignable({
    source: typeArgument,
    target: replaceFlexibleTypeParametersWithTheirConstraints(
      typeParameter.constraint.assignableTo,
      rigidTypeParameters,
    ),
    rigidTypeParameters,
  })

/**
 * If `type` can be applied as a function, returns its signatures. Multiple
 * signatures may be returned if `type` is a union or a type parameter
 * constrained to a union. Returns `none` for anything that isn't applicable as
 * a function.
 */
export const applicableFunctionSignatures = (
  type: Type,
): Option<readonly FunctionType['signature'][]> =>
  matchTypeFormat(type, {
    function: type => option.makeSome([type.signature]),

    parameter: type =>
      applicableFunctionSignatures(type.constraint.assignableTo),

    union: type =>
      type.members.size === 0 ?
        option.none
      : // Prettier goes a little crazy here. This seems to be fixed in the
        // `next` branch (currently 2be16eca1).
        // TODO: Try un-ignoring this after the next Prettier release.
        // prettier-ignore
        type.members.values().reduce<
          Option<readonly FunctionType['signature'][]>
        >(
          (accumulated, member) =>
            option.flatMap(accumulated, signaturesSoFar =>
              typeof member === 'string' ?
                option.none
              : option.map(
                  applicableFunctionSignatures(member),
                  memberSignatures => [...signaturesSoFar, ...memberSignatures],
                ),
            ),
          option.makeSome([]),
        ),

    // A stuck application/indexed access is applicable when its upper bound is.
    application: type =>
      option.flatMap(upperBoundOfStuckType(type), applicableFunctionSignatures),
    indexedAccess: type =>
      option.flatMap(upperBoundOfStuckType(type), applicableFunctionSignatures),
    intrinsicApplication: type =>
      option.flatMap(upperBoundOfStuckType(type), applicableFunctionSignatures),

    object: _ => option.none,
    opaque: _ => option.none,
  })

/**
 * Apply a function-like type to an argument type, returning the union of its
 * signatures' return types (with type parameters bound from the argument), or
 * `none` when `functionLikeType` isn't applicable as a function.
 */
export const applyTypeToArgumentType = (
  functionLikeType: Type,
  argumentType: Type,
): Option<Type> =>
  option.map(applicableFunctionSignatures(functionLikeType), signatures =>
    unionOfTypes(
      signatures.map(signature =>
        supplyInferredTypeArguments(
          signature.return,
          inferTypeArguments({
            parameterType: signature.parameter,
            argumentType,
          }),
        ),
      ),
    ),
  )

/**
 * What a stuck application would produce if it were reduced now, i.e. its
 * return type with type arguments inferred from its argument (or `none` if its
 * function isn't concrete).
 *
 * This is an approximation which can be wider than what the application will
 * reduce to.
 */
export const resolveApplication = (type: ApplicationType): Option<Type> =>
  type.function.kind === 'function' ?
    applyTypeToArgumentType(type.function, type.argument)
  : option.none

/**
 * What a stuck application will reduce to, if that's already determined. Unlike
 * `resolveApplication`, this is precise.
 */
export const reduceStuckApplication = (type: ApplicationType): Option<Type> => {
  if (
    type.function.kind === 'function' &&
    typeParameterIdentitiesWithinType(
      type.function.signature.parameter,
    ).isDisjointFrom(type.parametersStuckOn)
  ) {
    const { signature } = type.function
    const typeArguments = inferTypeArguments({
      parameterType: signature.parameter,
      argumentType: type.argument,
    })
    return (
        typeParameterIdentitiesWithinType(type.argument).size === 0 ||
          areExactAndComplete(typeArguments, signature.parameter)
      ) ?
        option.makeSome(
          supplyInferredTypeArguments(signature.return, typeArguments),
        )
      : option.none
  } else {
    return option.none
  }
}

const areExactAndComplete = (
  typeArguments: ReadonlyMap<TypeParameter, InferredTypeArgument>,
  parameterType: Type,
): boolean =>
  typeArguments.values().every(({ isUpperBound }) => !isUpperBound) &&
  typeParameterIdentitiesWithinType(parameterType).isSubsetOf(
    new Set(typeArguments.keys().map(({ identity }) => identity)),
  )

/**
 * Recursively replace stuck applications with what they would produce if they
 * were reduced now (see `resolveApplication`). Type parameters are preserved.
 */
export const withStuckApplicationsResolved = (type: Type): Type =>
  // Avoid infinite recursion when we hit the top type.
  isCanonicalTopType(type) ? type : (
    matchTypeFormat(type, {
      application: type =>
        option.match(resolveApplication(type), {
          none: _ => type,
          some: withStuckApplicationsResolved,
        }),
      function: type =>
        makeFunctionType({
          parameter: withStuckApplicationsResolved(type.signature.parameter),
          return: withStuckApplicationsResolved(type.signature.return),
        }),
      indexedAccess: type =>
        makeIndexedAccessType(
          withStuckApplicationsResolved(type.object),
          withStuckApplicationsResolved(type.key),
        ),
      intrinsicApplication: type =>
        makeIntrinsicApplicationType(
          type.parameterTypes,
          type.reduce,
          (parameterTypes, rigidTypeParameters) =>
            withStuckApplicationsResolved(
              type.computeUpperBound(parameterTypes, rigidTypeParameters),
            ),
          option.map(
            type.computeLowerBound,
            computeLowerBound => (parameterTypes, rigidTypeParameters) =>
              withStuckApplicationsResolved(
                computeLowerBound(parameterTypes, rigidTypeParameters),
              ),
          ),
          type.functionKeyPath,
        ),
      object: type =>
        makeObjectType(
          Object.fromEntries(
            Object.entries(type.children).map(([key, child]) => [
              key,
              withStuckApplicationsResolved(child),
            ]),
          ),
          type.excess.map(clause => ({
            keys: withStuckApplicationsResolved(clause.keys),
            values: withStuckApplicationsResolved(clause.values),
          })),
        ),
      opaque: type => type,
      parameter: type => type,
      union: type =>
        unionOfTypes(
          [...type.members].map(member =>
            typeof member === 'string' ?
              makeUnionType([member])
            : withStuckApplicationsResolved(member),
          ),
        ),
    })
  )

/**
 * Attempt to reduce a (possibly stuck) application of `functionType(argument)`.
 * While the function still contains any of the `parametersStuckOn` (type
 * parameters an enclosing function will instantiate), the application stays
 * stuck. Once they're all gone the function is applied: any of its own type
 * parameters are bound from the argument, and type parameters appearing only in
 * the return legitimately remain.
 */
const reduceApplication = (
  functionType: Type,
  argumentType: Type,
  parametersStuckOn: ReadonlySet<symbol>,
): Type => {
  const stillStuckOnParameter = typeParameterIdentitiesWithinType(functionType)
    .values()
    .some(identity => parametersStuckOn.has(identity))
  return !stillStuckOnParameter && functionType.kind === 'function' ?
      supplyInferredTypeArguments(
        functionType.signature.return,
        inferTypeArguments({
          parameterType: functionType.signature.parameter,
          argumentType: argumentType,
        }),
      )
    : makeApplicationType(functionType, argumentType, parametersStuckOn)
}

const cartesianProduct = <Element>(lists: readonly (readonly Element[])[]) =>
  lists.reduce<readonly (readonly Element[])[]>(
    (tuples, list) =>
      tuples.flatMap(tuple => list.map(value => [...tuple, value])),
    [[]],
  )

/**
 * Enumerate every value inhabiting the given finitely-sized `type`, or return
 * `none` if `type` has infinite inhabitants. Literal atom types, closed object
 * types (no excess properties) whose property types are enumerable, and unions
 * of enumerable types are enumerable.
 */
export const enumerateInhabitants = (
  type: Type,
): Option<readonly SemanticGraph[]> =>
  // Avoid infinite recursion when we hit the top type.
  isCanonicalTopType(type) ?
    option.none
  : matchTypeFormat(type, {
      application: _ => option.none,
      function: _ => option.none,
      indexedAccess: _ => option.none,
      intrinsicApplication: _ => option.none,
      opaque: _ => option.none,
      parameter: _ => option.none,
      object: type =>
        (
          !effectiveExcessClauses(type.excess).every(clause =>
            isBottomType(clause.values),
          )
        ) ?
          option.none
        : option.map(
            option.sequence(
              Object.entries(type.children).map(([key, child]) =>
                option.map(enumerateInhabitants(child), childInhabitants =>
                  childInhabitants.map(
                    childInhabitant => [key, childInhabitant] as const,
                  ),
                ),
              ),
            ),
            entryPossibilitiesPerProperty =>
              cartesianProduct(entryPossibilitiesPerProperty).map(
                objectNodeFromOrderedEntries,
              ),
          ),
      union: type =>
        option.map(
          option.sequence([
            ...type.members
              .values()
              .map(member =>
                typeof member === 'string' ?
                  option.makeSome([member])
                : enumerateInhabitants(member),
              ),
          ]),
          inhabitantsPerMember => inhabitantsPerMember.flat(),
        ),
    })

export const isSingletonType = (type: Type): boolean =>
  option.match(enumerateInhabitants(type), {
    none: _ => false,
    some: inhabitants => inhabitants.length === 1,
  })

/**
 * Attempt to reduce a (possibly stuck) intrinsic application.
 */
const reduceIntrinsicApplication = (
  parameterTypes: readonly Type[],
  reduce: (
    argumentValues: readonly SemanticGraph[],
  ) => Either<FunctionNodeCallError, Type>,
  computeUpperBound: IntrinsicApplicationBound,
  computeLowerBound: Option<IntrinsicApplicationBound>,
  functionKeyPath: Option<NonEmptyKeyPath>,
): Type => {
  const argumentPossibilities = parameterTypes.map(enumerateInhabitants)
  const stuck = makeIntrinsicApplicationType(
    parameterTypes,
    reduce,
    computeUpperBound,
    computeLowerBound,
    functionKeyPath,
  )
  return option.match(option.sequence(argumentPossibilities), {
    none: _ => stuck,
    some: argumentPossibilities =>
      either.match(
        either.sequence(cartesianProduct(argumentPossibilities).map(reduce)),
        {
          left: _ => stuck,
          right: unionOfTypes,
        },
      ),
  })
}

/**
 * Attempt to reduce a (possibly stuck) indexed access.
 */
const reduceIndexedAccess = (object: Type, key: Type): Type => {
  // A stuck intrinsic application key is reduced to its upper bound so indexing
  // can proceed (e.g. `{ false: …, true: … }[boolean]`), but not while it
  // mentions type parameters (since instantiating them later could produce
  // something more specific).
  const keyForIndexing =
    (
      key.kind === 'intrinsicApplication' &&
      containedTypeParameters(key).size === 0
    ) ?
      key.computeUpperBound(key.parameterTypes, noRigidTypeParameters)
    : key
  return either.match(atomKeyPathComponentFromType(keyForIndexing), {
    left: _ =>
      // Keep it stuck, unless the key is the bottom type in which case we know
      // the access can never happen.
      isBottomType(keyForIndexing) ? nothing : (
        makeIndexedAccessType(object, key)
      ),
    right: keyPathComponent =>
      option.match(applyKeyPathToType(object, [keyPathComponent]), {
        none: _ => nothing,
        some: typeAtKeyPath => typeAtKeyPath,
      }),
  })
}

/**
 * Substitute the given `typeParameter` with the given `typeArgument` within
 * `type`, recursively visiting object properties, union members, etc.
 *
 * Note that this function does *not* check whether `typeArgument` is compatible
 * with the constraints of `typeParameter`.
 */
export const supplyTypeArgument = (
  type: Type,
  typeParameter: TypeParameter,
  typeArgument: Type,
): Type => {
  // Unchanged parts aren't copied, since `isAssignable` can reject a copy of a
  // stuck type.
  const supplyWithin = (part: Type): Type =>
    supplyTypeArgument(part, typeParameter, typeArgument)
  // Avoid infinite recursion when we hit the top type.
  return isCanonicalTopType(type) ? type : (
      matchTypeFormat(type, {
        function: type => {
          const parameter = supplyWithin(type.signature.parameter)
          const returnType = supplyWithin(type.signature.return)
          return (
              parameter === type.signature.parameter &&
                returnType === type.signature.return
            ) ?
              type
            : makeFunctionType({ parameter, return: returnType })
        },
        object: type => {
          const children = Object.entries(type.children).map(
            ([key, child]) => [key, supplyWithin(child)] as const,
          )
          const excess = type.excess.map(clause => {
            const keys = supplyWithin(clause.keys)
            const values = supplyWithin(clause.values)
            return keys === clause.keys && values === clause.values ?
                clause
              : { keys, values }
          })
          return (
              children.every(([key, child]) => child === type.children[key]) &&
                excess.every((clause, index) => clause === type.excess[index])
            ) ?
              type
            : makeObjectType(Object.fromEntries(children), excess)
        },
        application: type => {
          const functionType = supplyWithin(type.function)
          const argument = supplyWithin(type.argument)
          return functionType === type.function && argument === type.argument ?
              type
            : reduceApplication(functionType, argument, type.parametersStuckOn)
        },
        intrinsicApplication: type => {
          const parameterTypes = type.parameterTypes.map(supplyWithin)
          return (
              parameterTypes.every(
                (parameterType, index) =>
                  parameterType === type.parameterTypes[index],
              )
            ) ?
              type
            : reduceIntrinsicApplication(
                parameterTypes,
                type.reduce,
                type.computeUpperBound,
                type.computeLowerBound,
                type.functionKeyPath,
              )
        },
        indexedAccess: type => {
          const object = supplyWithin(type.object)
          const key = supplyWithin(type.key)
          return object === type.object && key === type.key ?
              type
            : reduceIndexedAccess(object, key)
        },
        opaque: type => type,
        parameter: type =>
          type.identity === typeParameter.identity ?
            typeArgument
          : typeParameterWithConstraint(
              type,
              // A parameter which isn't the one being supplied may still mention
              // it in the constraint.
              supplyWithin(type.constraint.assignableTo),
            ),
        union: type => {
          const members = [...type.members]
          const substitutedMembers = members.map(member =>
            typeof member === 'string' ? member : supplyWithin(member),
          )
          return (
              substitutedMembers.every(
                (member, index) => member === members[index],
              )
            ) ?
              type
            : makeUnionType(
                substitutedMembers.flatMap(member =>
                  typeof member !== 'string' && member.kind === 'union' ?
                    [...member.members]
                  : [member],
                ),
              )
        },
      })
    )
}

/** @see `supplyTypeArgument` */
// TODO: If this becomes a performance bottleneck it could be specialized to
// only match the format of `type` once.
export const supplyTypeArguments = (
  type: Type,
  typeArguments: ReadonlyMap<TypeParameter, Type>,
): Type =>
  typeArguments
    .entries()
    .reduce(
      (partiallyAppliedType, [typeParameter, typeArgument]) =>
        supplyTypeArgument(partiallyAppliedType, typeParameter, typeArgument),
      type,
    )

/**
 * Like `supplyTypeArguments`, but supplies `nothing` in place of upper bounds
 * where they would occur contravariantly (they're too wide there).
 */
export const supplyInferredTypeArguments = (
  type: Type,
  typeArguments: ReadonlyMap<TypeParameter, InferredTypeArgument>,
): Type =>
  typeArguments
    .entries()
    .reduce(
      (partiallyAppliedType, [typeParameter, typeArgument]) =>
        typeArgument.isUpperBound ?
          supplyUpperBound(
            partiallyAppliedType,
            typeParameter,
            typeArgument.type,
            'covariant',
          )
        : supplyTypeArgument(
            partiallyAppliedType,
            typeParameter,
            typeArgument.type,
          ),
      type,
    )

const supplyUpperBound = (
  type: Type,
  typeParameter: TypeParameter,
  upperBound: Type,
  variance: Variance,
): Type => {
  const supplyWithin = (part: Type, partVariance: Variance): Type =>
    supplyUpperBound(part, typeParameter, upperBound, partVariance)
  const flippedVariance =
    variance === 'covariant' ? 'contravariant' : 'covariant'
  const typeArgument = variance === 'covariant' ? upperBound : nothing
  // Avoid infinite recursion when we hit the top type.
  return isCanonicalTopType(type) ? type : (
      matchTypeFormat(type, {
        function: type =>
          makeFunctionType({
            parameter: supplyWithin(type.signature.parameter, flippedVariance),
            return: supplyWithin(type.signature.return, variance),
          }),
        object: type =>
          makeObjectType(
            Object.fromEntries(
              Object.entries(type.children).map(([key, child]) => [
                key,
                supplyWithin(child, variance),
              ]),
            ),
            type.excess.map(clause => ({
              keys: supplyWithin(clause.keys, flippedVariance),
              values: supplyWithin(clause.values, variance),
            })),
          ),
        union: type =>
          unionOfTypes(
            [...type.members].map(member =>
              typeof member === 'string' ?
                makeUnionType([member])
              : supplyWithin(member, variance),
            ),
          ),
        parameter: type =>
          type.identity === typeParameter.identity ?
            typeArgument
          : supplyTypeArgument(type, typeParameter, typeArgument),
        opaque: type => type,
        // TODO: When this reduces, it can treat an upper bound as exact.
        application: type =>
          supplyTypeArgument(type, typeParameter, typeArgument),
        indexedAccess: type =>
          supplyTypeArgument(type, typeParameter, typeArgument),
        intrinsicApplication: type =>
          supplyTypeArgument(type, typeParameter, typeArgument),
      })
    )
}
