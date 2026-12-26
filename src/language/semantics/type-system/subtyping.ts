import type { Option } from '@matt.kantor/option'
import option from '@matt.kantor/option'
import type { Atom } from '../../parsing.js'
import { atom, pendingTypeSymbol, something } from './prelude-types.js'
import type { IntrinsicApplicationType } from './type-formats/intrinsic-application-type.js'
import { matchTypeFormat } from './type-formats/match-type-format.js'
import {
  makeObjectType,
  type ExcessClause,
  type ObjectType,
} from './type-formats/object-type.js'
import type { TypeParameter } from './type-formats/type-parameter-type.js'
import { isCanonicalTopType, type Type } from './type-formats/type.js'
import {
  makeUnionType,
  unionOfTypes,
  type UnionType,
} from './type-formats/union-type.js'
import {
  containedTypeParameters,
  typeParameterIdentitiesWithinType,
} from './type-parameter-analysis.js'
import {
  concreteUpperBound,
  getTypesForTypeParameters,
  reduceStuckApplication,
  resolveApplication,
  supplyTypeArguments,
  upperBoundOfStuckType,
} from './type-substitution.js'

export const noRigidTypeParameters: ReadonlySet<symbol> = new Set()

export const isAssignable = ({
  source: rawSource,
  target: rawTarget,
  rigidTypeParameters,
}: {
  readonly source: Type | Atom
  readonly target: Type | Atom
  readonly rigidTypeParameters: ReadonlySet<symbol>
}): boolean => {
  const source =
    typeof rawSource === 'string' ? makeUnionType([rawSource]) : rawSource
  const target =
    typeof rawTarget === 'string' ? makeUnionType([rawTarget]) : rawTarget
  const isAssignableFromUnion =
    (unionSource: UnionType) => (nonUnionTarget: Exclude<Type, UnionType>) =>
      isUnionAssignableToNonUnion({
        source: unionSource,
        target: nonUnionTarget,
        rigidTypeParameters,
      })

  return (
    source === target || // in this case there's no reason to spend time checking structural assignability
    // A stuck application target can be compared by what it reduces to. When
    // the source is also an application, the source case below compares them
    // structurally.
    (target.kind === 'application' &&
      source.kind !== 'application' &&
      option.match(reduceStuckApplication(target), {
        none: _ => false,
        some: reducedTarget =>
          isAssignable({ source, target: reducedTarget, rigidTypeParameters }),
      })) ||
    // A stuck intrinsic application's result isn't known yet, so a source
    // must be assignable to whatever it turns out to be.
    (target.kind === 'intrinsicApplication' &&
      (isSameIntrinsicApplication(source, target, rigidTypeParameters) ||
        option.match(target.computeLowerBound, {
          none: _ => false,
          some: computeLowerBound =>
            isAssignable({
              source,
              target: computeLowerBound(
                target.parameterTypes,
                rigidTypeParameters,
              ),
              rigidTypeParameters,
            }),
        }))) ||
    matchTypeFormat(source, {
      application: source =>
        (target.kind === 'application' &&
          // Two stuck applications are assignable when their functions and
          // arguments are mutually assignable.
          isAssignable({
            source: source.function,
            target: target.function,
            rigidTypeParameters,
          }) &&
          isAssignable({
            source: target.function,
            target: source.function,
            rigidTypeParameters,
          }) &&
          isAssignable({
            source: source.argument,
            target: target.argument,
            rigidTypeParameters,
          }) &&
          isAssignable({
            source: target.argument,
            target: source.argument,
            rigidTypeParameters,
          })) ||
        // When the stuck application's signature is concrete, it can be
        // compared by what it would produce if it were reduced now. This
        // allows stuck applications to be assigned to (rigid) type
        // parameters.
        // TODO: That isn't always an upper bound on what it will produce (see
        // `resolveApplication`), so this can accept too much.
        option.match(resolveApplication(source), {
          none: _ => false,
          some: resolvedSource =>
            isAssignable({
              source: resolvedSource,
              target,
              rigidTypeParameters,
            }),
        }) ||
        option.match(upperBoundOfStuckType(source), {
          none: _ => false,
          // TODO: This case can also accept too much.
          some: upperBound =>
            isAssignable({ source: upperBound, target, rigidTypeParameters }),
        }),
      function: source =>
        matchTypeFormat(target, {
          function: target =>
            // Functions are contravariant in parameters, covariant in return
            // types. The source's type parameters are instantiated from the
            // target's parameter type. For example, when checking whether
            // `?a ~> :Option(:a)` is assignable to `1 ~> :Option(1)`, `a` is
            // instantiated as `1`.
            // TODO: A function whose result mentions two of its type
            // parameters (e.g. `(n: :Integer) => (m: :Integer) => :n + :m`)
            // isn't assignable to its own type.
            option.match(
              typeArgumentsForSourceFunction(
                source.signature.parameter,
                target.signature.parameter,
                rigidTypeParameters,
              ),
              {
                none: _ => false,
                some: typeArguments =>
                  isAssignable({
                    source: target.signature.parameter,
                    target: supplyTypeArguments(
                      source.signature.parameter,
                      typeArguments,
                    ),
                    rigidTypeParameters,
                  }) &&
                  isAssignable({
                    source: supplyTypeArguments(
                      source.signature.return,
                      typeArguments,
                    ),
                    target: target.signature.return,
                    rigidTypeParameters,
                  }),
              },
            ),
          application: _target => false,
          indexedAccess: _target => false,
          intrinsicApplication: _target => false,
          object: _target => false, // functions are never assignable to objects
          opaque: target => target.isAssignableFrom(source),
          parameter: _target => false, // a function type is never directly assignable to a type parameter
          union: target =>
            isNonUnionAssignableToUnion({
              source,
              target,
              rigidTypeParameters,
            }),
        }),
      indexedAccess: source =>
        (target.kind === 'indexedAccess' &&
          isAssignable({
            source: source.object,
            target: target.object,
            rigidTypeParameters,
          }) &&
          isAssignable({
            source: source.key,
            target: target.key,
            rigidTypeParameters,
          }) &&
          isAssignable({
            source: target.key,
            target: source.key,
            rigidTypeParameters,
          })) ||
        option.match(upperBoundOfStuckType(source), {
          none: _ => false,
          some: upperBound =>
            isAssignable({ source: upperBound, target, rigidTypeParameters }),
        }),
      intrinsicApplication: source =>
        (target.kind === 'union' &&
          isNonUnionAssignableToUnion({
            source,
            target,
            rigidTypeParameters,
          })) ||
        isAssignable({
          source: source.computeUpperBound(
            source.parameterTypes,
            rigidTypeParameters,
          ),
          target,
          rigidTypeParameters,
        }) ||
        option.match(upperBoundOfStuckType(source), {
          none: _ => false,
          some: upperBound =>
            isAssignable({ source: upperBound, target, rigidTypeParameters }),
        }),
      object: source =>
        matchTypeFormat(target, {
          function: _target => false, // objects are never assignable to functions
          application: _target => false,
          indexedAccess: _target => false,
          intrinsicApplication: _target => false,
          object: target => {
            // Every property required by the target must be present and valid
            // in the source (recursively).
            const requiredPropertiesAreSatisfied = Object.entries(
              target.children,
            ).every(([key, targetChild]) => {
              const sourceChild = source.children[key]
              return (
                sourceChild !== undefined &&
                isAssignable({
                  source: sourceChild,
                  target: targetChild,
                  rigidTypeParameters,
                })
              )
            })
            // Each source property beyond the target's children must fit
            // within the target's bound for its specific key.
            const unlistedSourceChildrenAreSatisfied = Object.entries(
              source.children,
            ).every(([key, sourceChild]) => {
              const targetBound = excessBoundForKey(key, target.excess)
              return (
                target.children[key] !== undefined ||
                isCanonicalTopType(targetBound) ||
                isAssignable({
                  source: sourceChild,
                  target: targetBound,
                  rigidTypeParameters,
                })
              )
            })
            // Whatever the source's clauses admit must fit within the
            // target's clauses wherever they overlap. A pair of clauses
            // overlaps only if some key can inhabit both domains while
            // escaping all later domains. Clauses with no overlap are
            // irrelevant to subtyping.
            const sourceExcess = effectiveExcessClauses(source.excess)
            const targetExcess = effectiveExcessClauses(target.excess)
            const keysListedBySource = makeUnionType(
              Object.keys(source.children),
            )
            const excessClausesAreSatisfied = sourceExcess.every(
              (sourceClause, sourceIndex) =>
                targetExcess.every((targetClause, targetIndex) => {
                  const laterDomains = unionOfTypes([
                    ...sourceExcess
                      .slice(sourceIndex + 1)
                      .map(clause => clause.keys),
                    ...targetExcess
                      .slice(targetIndex + 1)
                      .map(clause => clause.keys),
                  ])
                  const pairIsUnreachable =
                    isAssignable({
                      source: sourceClause.keys,
                      target: laterDomains,
                      rigidTypeParameters,
                    }) ||
                    isAssignable({
                      source: targetClause.keys,
                      target: laterDomains,
                      rigidTypeParameters,
                    }) ||
                    isAssignable({
                      source: targetClause.keys,
                      target: keysListedBySource,
                      rigidTypeParameters,
                    })
                  return (
                    pairIsUnreachable ||
                    isAssignable({
                      source: sourceClause.values,
                      target: targetClause.values,
                      rigidTypeParameters,
                    })
                  )
                }),
            )
            return (
              requiredPropertiesAreSatisfied &&
              unlistedSourceChildrenAreSatisfied &&
              excessClausesAreSatisfied
            )
          },
          opaque: target => target.isAssignableFrom(source),
          parameter: _target => false, // an object type is never directly assignable to a type parameter
          union: target =>
            isNonUnionAssignableToUnion({
              source,
              target,
              rigidTypeParameters,
            }),
        }),
      opaque: source => source.isAssignableTo(target),
      parameter: source =>
        // A type parameter is only assignable to a type parameter if they are
        // identical. If the target is a union and the type parameter is a
        // member of that union (by identity), it's also assignable. Otherwise
        // the constraint must be assignable to the target.
        (target.kind === 'parameter' && source.identity === target.identity) ||
        (target.kind === 'union' &&
          isNonUnionAssignableToUnion({
            source,
            target,
            rigidTypeParameters,
          })) ||
        isAssignable({
          source: source.constraint.assignableTo,
          target,
          rigidTypeParameters,
        }),
      union: source =>
        matchTypeFormat(target, {
          function: isAssignableFromUnion(source),
          application: isAssignableFromUnion(source),
          indexedAccess: isAssignableFromUnion(source),
          intrinsicApplication: isAssignableFromUnion(source),
          object: isAssignableFromUnion(source),
          opaque: isAssignableFromUnion(source),
          parameter: isAssignableFromUnion(source),
          union: target => {
            // Return true if every member of the source is assignable to some
            // member of the target.
            for (const sourceMember of source.members) {
              const sourceMemberIsAssignableToSomeMemberOfSupertype = (() => {
                const preparedTarget = simplifyUnionType(target)
                for (const targetMember of preparedTarget.members) {
                  if (sourceMember === targetMember) {
                    return true
                  } else if (typeof targetMember !== 'string') {
                    if (
                      isAssignable({
                        target: targetMember,
                        source:
                          typeof sourceMember !== 'string' ? sourceMember : (
                            makeUnionType([sourceMember])
                          ),
                        rigidTypeParameters,
                      })
                    ) {
                      return true
                    }
                  }
                }
                // A stuck member can be assignable to the target union even
                // if it's not assignable to any single member of it, e.g. the
                // stuck type's upper bound could itself be a union which
                // spans multiple members.
                return (
                  typeof sourceMember !== 'string' &&
                  isStuck(sourceMember) &&
                  isAssignable({
                    source: sourceMember,
                    target,
                    rigidTypeParameters,
                  })
                )
              })()

              if (!sourceMemberIsAssignableToSomeMemberOfSupertype) {
                return false
              }
            }
            return true
          },
        }),
    })
  )
}

/**
 * Type arguments for the flexible type parameters in
 * `sourceFunctionParameterType`.
 */
const typeArgumentsForSourceFunction = (
  sourceFunctionParameterType: Type,
  targetFunctionParameterType: Type,
  rigidTypeParameters: ReadonlySet<symbol>,
): Option<ReadonlyMap<TypeParameter, Type>> => {
  const isFlexible = (typeParameter: TypeParameter) =>
    !rigidTypeParameters.has(typeParameter.identity)
  const boundTypeArguments = new Map(
    getTypesForTypeParameters({
      parameterType: sourceFunctionParameterType,
      argumentType: targetFunctionParameterType,
    })
      .entries()
      .filter(([typeParameter]) => isFlexible(typeParameter)),
  )
  const boundIdentities = new Set(
    boundTypeArguments.keys().map(typeParameter => typeParameter.identity),
  )
  const typeArguments = new Map([
    ...containedTypeParameters(sourceFunctionParameterType)
      .values()
      .flatMap(({ typeParameters }) => typeParameters.members)
      .filter(
        typeParameter =>
          isFlexible(typeParameter) &&
          !boundIdentities.has(typeParameter.identity),
      )
      .map((typeParameter): readonly [TypeParameter, Type] => [
        typeParameter,
        typeParameter.constraint.assignableTo,
      ]),
    ...boundTypeArguments,
  ])
  return (
      boundTypeArguments.entries().every(([typeParameter, typeArgument]) =>
        isAssignable({
          source: typeArgument,
          target: supplyTypeArguments(
            typeParameter.constraint.assignableTo,
            typeArguments,
          ),
          rigidTypeParameters,
        }),
      )
    ) ?
      option.makeSome(typeArguments)
    : option.none
}

// TODO: Equivalent applications written differently aren't recognized, so e.g.
// `(x: …) => :match(:cases)(:x)` isn't assignable to `:match(:cases)`.
const isSameIntrinsicApplication = (
  source: Type,
  target: IntrinsicApplicationType,
  rigidTypeParameters: ReadonlySet<symbol>,
): boolean =>
  source.kind === 'intrinsicApplication' &&
  source.reduce === target.reduce &&
  source.parameterTypes.length === target.parameterTypes.length &&
  source.parameterTypes.every((sourceParameterType, index) => {
    const targetParameterType = target.parameterTypes[index]
    return (
      targetParameterType !== undefined &&
      isAssignable({
        source: sourceParameterType,
        target: targetParameterType,
        rigidTypeParameters,
      }) &&
      isAssignable({
        source: targetParameterType,
        target: sourceParameterType,
        rigidTypeParameters,
      })
    )
  })

const isStuck = (type: Exclude<Type, UnionType>): boolean =>
  type.kind === 'parameter' ||
  type.kind === 'application' ||
  type.kind === 'indexedAccess' ||
  type.kind === 'intrinsicApplication'

const isNonUnionAssignableToUnion = ({
  source,
  target,
  rigidTypeParameters,
}: {
  readonly source: Exclude<Type, UnionType>
  readonly target: UnionType
  readonly rigidTypeParameters: ReadonlySet<symbol>
}): boolean => {
  if (source.kind === 'opaque') {
    return source.isAssignableTo(target)
  } else {
    // The strategy for this case is to check whether any of the target's
    // members are assignable to the source type. However this alone is not
    // sufficient—for example `{ a: 'a' | 'b' }` should be assignable to `{ a:
    // 'a' } | { a: 'b' }` even though `{ a: 'a' | 'b' }` is not directly
    // assignable to `{ a: 'a' }` nor `{ a: 'b' }`. To make things work the
    // target type is first converted into a standard form (e.g. `{ a: 'a' } | {
    // a: 'b' }` is translated into `{ a: 'a' | 'b' }`.

    const preparedTarget = simplifyUnionType(target)

    for (const type of preparedTarget.members) {
      if (
        typeof type !== 'string' &&
        isAssignable({ target: type, source, rigidTypeParameters })
      ) {
        return true
      }
    }
    return decomposedObjectIsAssignableToUnion({
      source,
      target,
      rigidTypeParameters,
    })
  }
}

/**
 * The dual of `simplifyUnionType`'s merging.
 *
 * `{ a | b, :A }` is be checked against `{ a, :A } | { b, :B }` by first
 * decomposing the source to `{ a, :A } | { b, :A }`.
 *
 * Only one property is decomposed at a time. The recursive `isAssignable` call
 * will make sure multiple get handled as needed.
 */
const decomposedObjectIsAssignableToUnion = ({
  source,
  target,
  rigidTypeParameters,
}: {
  readonly source: Exclude<Type, UnionType>
  readonly target: UnionType
  readonly rigidTypeParameters: ReadonlySet<symbol>
}): boolean => {
  if (source.kind !== 'object') {
    return false
  } else {
    const [discriminant] = relevantDiscriminantsOfObjectType(source, target)
    return discriminant === undefined ? false : (
        discriminant.possibleValues.every(possibleValue =>
          isAssignable({
            source: makeObjectType(
              {
                ...source.children,
                [discriminant.key]: makeUnionType([possibleValue]),
              },
              source.excess,
            ),
            target,
            rigidTypeParameters,
          }),
        )
      )
  }
}

type ObjectTypeDiscriminant = {
  readonly key: Atom
  readonly possibleValues: readonly Atom[]
}

/**
 * Properties of `source` potentially worth splitting on for assignability
 * checks: unions of literal atoms (or types bounded by them) which some member
 * of `target` also requires. Splitting on anything else would be wasted work.
 */
const relevantDiscriminantsOfObjectType = (
  source: ObjectType,
  target: UnionType,
): readonly ObjectTypeDiscriminant[] => {
  const relevantProperties = Object.entries(source.children).filter(
    ([key, _child]) => someMemberOfUnionRequiresKey(key, target),
  )
  return [
    ...relevantProperties,
    // Upper bounds come last because `target` may only accept the exact type.
    ...relevantProperties.map(
      ([key, child]) => [key, concreteUpperBound(child)] as const,
    ),
  ].flatMap(([key, type]): readonly ObjectTypeDiscriminant[] =>
    type.kind !== 'union' ?
      []
    : option.match(asUnionWithLiteralAtomMembers(type), {
        none: _ => [],
        some: atoms =>
          atoms.members.size > 1 ?
            [{ key, possibleValues: [...atoms.members] }]
          : [],
      }),
  )
}

const someMemberOfUnionRequiresKey = (key: Atom, union: UnionType): boolean =>
  union.members
    .values()
    .some(
      member =>
        typeof member !== 'string' &&
        member.kind === 'object' &&
        member.children[key] !== undefined,
    )

const isUnionAssignableToNonUnion = ({
  source,
  target,
  rigidTypeParameters,
}: {
  readonly source: UnionType
  readonly target: Exclude<Type, UnionType>
  readonly rigidTypeParameters: ReadonlySet<symbol>
}): boolean => {
  if (target.kind === 'opaque') {
    return target.isAssignableFrom(source)
  } else {
    // Return true if every member of the source is assignable to the target.
    for (const sourceMember of source.members) {
      // Atoms cannot be subtypes of objects, functions, or type parameters.
      if (typeof sourceMember === 'string') {
        return false
      }
      if (
        !isAssignable({
          target,
          source: sourceMember,
          rigidTypeParameters,
        })
      ) {
        return false
      }
    }
    return true
  }
}

/**
 * Returns a narrowed version of the `UnionType` if all of its members are
 * literal atom types.
 */
export const asUnionWithLiteralAtomMembers = (
  type: UnionType,
): Option<
  Omit<UnionType, 'members'> & { readonly members: ReadonlySet<Atom> }
> => {
  const simplifiedType = simplifyUnionType(type)

  const atomMembers = [
    ...simplifiedType.members
      .values()
      .filter(member => typeof member === 'string'),
  ]

  const isAtomUnion = atomMembers.length === simplifiedType.members.size

  return !isAtomUnion ?
      option.none
    : option.makeSome(makeUnionType(atomMembers))
}

/**
 * The bound an object type places on the value of the given property when it
 * isn't among the type's required children.
 */
export const excessBoundForKey = (
  key: Atom,
  excess: ObjectType['excess'],
): Type =>
  excess.findLast(clause =>
    isAssignable({
      source: makeUnionType([key]),
      target: clause.keys,
      rigidTypeParameters: noRigidTypeParameters,
    }),
  )?.values ?? something

/**
 * Whether every possible key inhabits some explicit clause's `keys`.
 */
export const excessClausesAreTotal = (
  excess: readonly ExcessClause[],
): boolean =>
  excess.some(clause => clause.keys === atom) || // fast path
  isAssignable({
    source: atom,
    target: unionOfTypes(excess.map(clause => clause.keys)),
    rigidTypeParameters: noRigidTypeParameters,
  })

/**
 * Make an excess clause list total by prepending an open base clause when
 * necessary, which is often more convenient to work with.
 */
export const effectiveExcessClauses = (
  excess: readonly ExcessClause[],
): readonly ExcessClause[] =>
  excessClausesAreTotal(excess) ? excess : (
    [{ keys: atom, values: something }, ...excess]
  )

export const typesAreEquivalent = (first: Type, second: Type): boolean => {
  const rigidTypeParameters = typeParameterIdentitiesWithinType(first).union(
    typeParameterIdentitiesWithinType(second),
  )
  return (
    isAssignable({ source: first, target: second, rigidTypeParameters }) &&
    isAssignable({ source: second, target: first, rigidTypeParameters })
  )
}

/**
 * Removes redundancies and otherwise attempts to reduce the number of members
 * in a union while preserving the semantics of the given `UnionType`.
 *
 * For example, `{ a: 'a' | 'b' } | { a: 'b' } | { a: 'c' } | atom | 'a'` is
 * simplified to `{ a: 'a' | 'b' | 'c' } | atom`.
 */
export const simplifyUnionType = (typeToSimplify: UnionType): UnionType => {
  const members = [...typeToSimplify.members]

  // Object types with a single key are mergeable with other object types
  // containing the same single key (as long as their excess bounds agree).
  // For example `{ a: 'a' } | { a: 'b' }` can become `{ a: 'a' | 'b' }`.
  //
  // TODO: Handle cases where there is more than one key but property types
  // are compatible. For example `{ a: 'a', b: 'b' } | { a: 'b', b: 'b' }`
  // can become `{ a: 'a' | 'b', b: 'b' }`.
  const isObjectType = (member: Atom | Exclude<Type, UnionType>) =>
    typeof member !== 'string' && member.kind === 'object'
  const isMergeable = (member: ObjectType) =>
    Object.keys(member.children).length === 1

  const excessBoundsAgree = (
    first: ObjectType['excess'],
    second: ObjectType['excess'],
  ): boolean => {
    const effectiveFirst = effectiveExcessClauses(first)
    const effectiveSecond = effectiveExcessClauses(second)
    return (
      effectiveFirst.length === effectiveSecond.length &&
      effectiveFirst.every((firstClause, index) => {
        const secondClause = effectiveSecond[index]
        return (
          secondClause !== undefined &&
          typesAreEquivalent(firstClause.keys, secondClause.keys) &&
          typesAreEquivalent(firstClause.values, secondClause.values)
        )
      })
    )
  }

  type MergeGroup = {
    readonly key: string
    readonly excess: ObjectType['excess']
    readonly typesToMerge: readonly ObjectType[]
  }

  const mergeGroups = members
    .filter(isObjectType)
    .filter(isMergeable)
    .reduce<readonly MergeGroup[]>((groups, objectType) => {
      const [key] = Object.keys(objectType.children)
      const groupIndex =
        key === undefined ? -1 : (
          groups.findIndex(
            group =>
              group.key === key &&
              excessBoundsAgree(group.excess, objectType.excess),
          )
        )
      return (
        key === undefined ? groups
        : groupIndex === -1 ?
          [
            ...groups,
            { key, excess: objectType.excess, typesToMerge: [objectType] },
          ]
        : groups.map((group, index) =>
            index === groupIndex ?
              { ...group, typesToMerge: [...group.typesToMerge, objectType] }
            : group,
          )
      )
    }, [])

  // Merge each group into a single object type whose sole required property is
  // the union of every group member's sole property type.
  const mergedObjectTypes = mergeGroups.map(({ key, excess, typesToMerge }) => {
    const typesForTheProperty = typesToMerge.flatMap(objectType => {
      const propertyType = objectType.children[key]
      return (
        propertyType === undefined ? []
        : propertyType.kind === 'union' ?
          [...propertyType.members] // flatten any existing unions in property types
        : [propertyType]
      )
    })
    return makeObjectType(
      {
        [key]: excludeRedundantUnionTypeMembers(
          makeUnionType(typesForTheProperty),
        ),
      },
      excess,
    )
  })

  return excludeRedundantUnionTypeMembers(
    makeUnionType([
      ...members.filter(
        member => !isObjectType(member) || !isMergeable(member),
      ),
      ...mergedObjectTypes,
    ]),
  )
}

export const isPendingType = (type: Atom | Type): boolean =>
  typeof type !== 'string' &&
  type.kind === 'opaque' &&
  type.symbol === pendingTypeSymbol

const excludeRedundantUnionTypeMembers = (type: UnionType) => {
  // Type parameters are treated as rigid so that members which are only
  // redundant for some instantiations are kept.
  const membersWithTypeParameters = [...type.members].map(
    member =>
      [
        member,
        typeof member === 'string' ?
          noRigidTypeParameters
        : typeParameterIdentitiesWithinType(member),
      ] as const,
  )
  return makeUnionType(
    membersWithTypeParameters
      .filter(
        ([possiblyRedundantMember, typeParametersOfPossiblyRedundant], index) =>
          // If `possiblyRedundantMember` is assignable to any other member,
          // filter it out.
          !membersWithTypeParameters.some(
            ([otherMember, typeParametersOfOther], otherIndex) => {
              const rigidTypeParameters =
                typeParametersOfPossiblyRedundant.union(typeParametersOfOther)
              return (
                index !== otherIndex &&
                // Don't allow `pending` to eat other members.
                !isPendingType(possiblyRedundantMember) &&
                !isPendingType(otherMember) &&
                isAssignable({
                  source: possiblyRedundantMember,
                  target: otherMember,
                  rigidTypeParameters,
                }) &&
                // If the members are mutually-assignable, only omit the
                // latter one.
                (!isAssignable({
                  source: otherMember,
                  target: possiblyRedundantMember,
                  rigidTypeParameters,
                }) ||
                  index > otherIndex)
              )
            },
          ),
      )
      .map(([member]) => member),
  )
}
