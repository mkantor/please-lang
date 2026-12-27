import either from '@matt.kantor/either'
import option, { type Option } from '@matt.kantor/option'
import type { Atom } from '../../parsing.js'
import { makeApplyExpression } from '../expressions/apply-expression.js'
import {
  stringifySemanticGraphForEndUser,
  stringifyTargetTypeForEndUser,
} from '../semantic-graph.js'
import {
  isAssignable,
  makeFunctionType,
  makeIntrinsicApplicationType,
  makeObjectType,
  makeTypeParameter,
  makeUnionType,
  matchTypeFormat,
  noRigidTypeParameters,
  types,
  unionOfTypes,
  type IntrinsicApplicationBound,
  type Type,
} from '../type-system.js'
import { typeFromSemanticGraph } from '../type-system/literal-type.js'
import {
  asUnionWithLiteralAtomMembers,
  excessBoundForKey,
} from '../type-system/subtyping.js'
import {
  applicableFunctionSignatures,
  applyKeyPathToType,
  applyTypeToArgumentType,
  concreteUpperBound,
  replaceAllTypeParametersWithTheirConstraints,
  replaceFlexibleTypeParametersWithTheirConstraints,
} from '../type-system/type-substitution.js'
import {
  anyValue,
  functionParameter,
  named,
  objectOfFunctionsParameter,
  parameterTypeParameter,
  taggedParameter,
  typeOfParameter,
  type Parameter,
  type TaggedNode,
} from './parameters.js'
import {
  applyValidatingParameterType,
  contextForCallFromWithinStdlib,
  contextForTailCallFromWithinStdlib,
  preludeFunction,
  rigidTypeParametersWhereApplied,
} from './stdlib-utilities.js'

const identityValue = parameterTypeParameter('value')

const applyArgument = parameterTypeParameter('argument')
const applyResult = makeTypeParameter('result', {
  assignableTo: types.something,
})

const assumeType = parameterTypeParameter('type')
const assumeValue = parameterTypeParameter('value')

const flowValue = parameterTypeParameter('value')
const flowIntermediate = makeTypeParameter('intermediate', {
  assignableTo: types.something,
})
const flowResult = makeTypeParameter('result', {
  assignableTo: types.something,
})

/**
 * Computes the upper bound of `match`'s return type, which is the union of each
 * reachable case's return type.
 */
const computeMatchReturnType = (parameterTypes: readonly Type[]): Type => {
  const [casesType, matcheeType] = parameterTypes
  if (casesType === undefined || matcheeType === undefined) {
    throw new Error(
      '`match` function did not receive two arguments. This is a bug!',
    )
  } else {
    // For every statically-known tag of the matchee, look up the case for that
    // tag and apply its type to the matchee's `value` type.
    return option.match(
      option.flatMap(
        enumerateTaggedVariants(matcheeUpperBound(matcheeType)),
        variants =>
          option.sequence(
            variants.map(({ tag, value }) =>
              option.flatMap(applyKeyPathToType(casesType, [tag]), caseType =>
                applyTypeToArgumentType(caseType, value),
              ),
            ),
          ),
      ),
      {
        none: _ =>
          // TODO: Ideally this would be impossible, but `match` needs a fancier
          // signature to make that happen.
          types.something,
        some: unionOfTypes,
      },
    )
  }
}

const anyTaggedValue = typeOfParameter(taggedParameter, [])

// TODO: As an upper bound this is too lenient where a function is checked
// against `match`'s type: with `B` as `{ [:Atom]: :Nothing ~> :Something }`,
// `(cases: B) => (x: :Nothing) => :x` passes as `match`. To fix this, argument
// checks would have to read the lower bound instead.
const computeMatcheeUpperBound: IntrinsicApplicationBound = (
  [casesType],
  rigidTypeParameters,
) =>
  casesType === undefined ? anyTaggedValue : (
    matcheeTypeForCases(
      concreteUpperBound(casesType),
      rigidTypeParameters,
      'handleAnything',
    )
  )

const computeMatcheeLowerBound: IntrinsicApplicationBound = (
  [casesType],
  rigidTypeParameters,
) =>
  casesType === undefined ?
    types.nothing
  : matcheeTypeForCases(
      concreteUpperBound(casesType),
      rigidTypeParameters,
      'handleNothing',
    )

const matcheeParameter: Parameter<TaggedNode> = {
  ...taggedParameter,
  // The `matchee`'s type is constrained by the cases object supplied to `match`
  // parameter.
  type: ([casesType]) =>
    casesType === undefined ? anyTaggedValue : (
      makeIntrinsicApplicationType(
        [casesType],
        ([cases]) =>
          cases === undefined ?
            either.makeLeft({
              kind: 'bug',
              message:
                "`match`'s matchee type was computed without cases being known",
            })
          : either.map(
              typeFromSemanticGraph(cases, { objectsAreExact: true }),
              casesType =>
                matcheeTypeForCases(
                  casesType,
                  noRigidTypeParameters,
                  'handleAnything',
                ),
            ),
        computeMatcheeUpperBound,
        option.makeSome(computeMatcheeLowerBound),
        option.none,
      )
    ),
}

export const globalFunctions = {
  identity: preludeFunction(
    ['identity'],
    [named('value', anyValue(identityValue))],
    identityValue,
    either.makeRight,
  ),

  // ?argument ~> (:argument ~> ?result) ~> :result
  apply: preludeFunction(
    ['apply'],
    [
      named('argument', anyValue(applyArgument)),
      named(
        'function',
        functionParameter(
          makeFunctionType({ parameter: applyArgument, return: applyResult }),
        ),
      ),
    ],
    applyResult,
    argument =>
      either.makeRight((functionToApply, contextOfApplication) =>
        functionToApply(
          argument,
          contextForTailCallFromWithinStdlib(contextOfApplication),
        ),
      ),
  ),

  // ?type ~> ?value ~> :type
  // terminates with a `typeMismatch` error the value doesn't typecheck
  assume: preludeFunction(
    ['assume'],
    [
      named('type', anyValue(assumeType)),
      named('value', anyValue(assumeValue)),
    ],
    assumeType,
    type =>
      either.makeRight((value, contextOfApplication) =>
        either.flatMap(
          typeFromSemanticGraph(value, { objectsAreExact: true }),
          valueAsType =>
            either.flatMap(
              typeFromSemanticGraph(type, { objectsAreExact: false }),
              typeAsType => {
                const rigidTypeParameters =
                  rigidTypeParametersWhereApplied(contextOfApplication)
                return (
                    isAssignable({
                      source: valueAsType,
                      target: typeAsType,
                      rigidTypeParameters,
                    })
                  ) ?
                    either.makeRight(value)
                  : either.makeLeft({
                      kind: 'typeMismatch',
                      message: `the value \`${stringifySemanticGraphForEndUser(
                        value,
                      )}\` is not assignable to the type \`${stringifyTargetTypeForEndUser(typeAsType, rigidTypeParameters)}\``,
                    })
              },
            ),
        ),
      ),
  ),

  // (?intermediate ~> ?result) ~> (?value ~> :intermediate) ~> :value ~> :result
  flow: preludeFunction(
    ['flow'],
    [
      named(
        'second',
        functionParameter(
          makeFunctionType({ parameter: flowIntermediate, return: flowResult }),
        ),
      ),
      named(
        'first',
        functionParameter(
          makeFunctionType({ parameter: flowValue, return: flowIntermediate }),
        ),
      ),
      named('value', anyValue(flowValue)),
    ],
    flowResult,
    secondFunction =>
      either.makeRight(firstFunction =>
        either.makeRight((firstArgument, contextOfApplication) =>
          either.flatMap(
            firstFunction(
              firstArgument,
              // The first function's result is passed to the second, which
              // may return it, so it's written as the first function's call.
              // TODO: That call is written with the functions' definitions,
              // whose names can mean something else where the result ends up.
              contextForCallFromWithinStdlib(
                contextOfApplication,
                destination => ({
                  ...destination,
                  writtenAs: makeApplyExpression({
                    function: firstFunction,
                    argument: firstArgument,
                  }),
                }),
              ),
            ),
            secondArgument =>
              secondFunction(
                secondArgument,
                contextForTailCallFromWithinStdlib(contextOfApplication),
              ),
          ),
        ),
      ),
  ),

  match: preludeFunction(
    ['match'],
    [
      named('cases', objectOfFunctionsParameter),
      named('matchee', matcheeParameter),
    ],
    types.something,
    cases =>
      either.makeRight((argument, contextOfApplication) => {
        const relevantCase = cases[argument.tag]
        return relevantCase === undefined ?
            either.makeLeft({
              kind: 'panic',
              message: `case for tag '${argument.tag}' was not defined`,
            })
          : applyValidatingParameterType(
              relevantCase,
              argument.value ?? unitValue,
              contextOfApplication,
            )
      }),
    computeMatchReturnType,
  ),
} as const

/**
 * Handed to a `match` case whose variant carries no `value` (e.g. `option`'s
 * `none`). This is the inhabitant of `types._`.
 */
const unitValue: Atom = '_'

type UnknownCases = 'handleAnything' | 'handleNothing'

const matcheeTypeForUnknownCases = (unknownCases: UnknownCases): Type =>
  unknownCases === 'handleAnything' ? anyTaggedValue : types.nothing

/**
 * The matchees which every cases object of the given type handles.
 */
const matcheeTypeForCases = (
  casesType: Type,
  rigidTypeParameters: ReadonlySet<symbol>,
  unknownCases: UnknownCases,
): Type =>
  casesType.kind === 'union' && casesType.members.size > 1 ?
    option.match(
      narrowestType(
        [...casesType.members].map(member =>
          matcheeTypeForCases(
            typeof member === 'string' ? makeUnionType([member]) : member,
            rigidTypeParameters,
            unknownCases,
          ),
        ),
        rigidTypeParameters,
      ),
      {
        none: _ => matcheeTypeForUnknownCases(unknownCases),
        some: matcheeType => matcheeType,
      },
    )
  : casesType.kind !== 'object' ? matcheeTypeForUnknownCases(unknownCases)
  : unionOfTypes(
      Object.entries(casesType.children).map(([tag, caseType]) => {
        const acceptedPayloadType = option.match(
          payloadTypeAcceptedByCase(caseType, rigidTypeParameters),
          {
            none: _ =>
              unknownCases === 'handleAnything' ?
                // `match` still validates the payload when applying the case.
                types.something
              : types.nothing,
            some: payloadType => payloadType,
          },
        )
        // A variant with no `value` passes the unit value, so `value` is only
        // required when unit wouldn't satisfy the case.
        return (
            isAssignable({
              source: types._,
              target: acceptedPayloadType,
              rigidTypeParameters,
            })
          ) ?
            makeObjectType({ tag: makeUnionType([tag]) }, [
              { keys: makeUnionType(['value']), values: acceptedPayloadType },
            ])
          : makeObjectType({
              tag: makeUnionType([tag]),
              value: acceptedPayloadType,
            })
      }),
    )

const payloadTypeAcceptedByCase = (
  caseType: Type,
  rigidTypeParameters: ReadonlySet<symbol>,
): Option<Type> =>
  option.flatMap(applicableFunctionSignatures(caseType), signatures =>
    narrowestType(
      signatures.map(signature =>
        replaceFlexibleTypeParametersWithTheirConstraints(
          signature.parameter,
          rigidTypeParameters,
        ),
      ),
      rigidTypeParameters,
    ),
  )

// TODO: This could be an intersection type.
const narrowestType = (
  candidates: readonly Type[],
  rigidTypeParameters: ReadonlySet<symbol>,
): Option<Type> => {
  const narrowest = candidates.find(source =>
    candidates.every(target =>
      isAssignable({ source, target, rigidTypeParameters }),
    ),
  )
  return narrowest === undefined ? option.none : option.makeSome(narrowest)
}

type TaggedVariant = {
  readonly tag: Atom
  readonly value: Type
}

const matcheeUpperBound = (matcheeType: Type): Type =>
  concreteUpperBound(replaceAllTypeParametersWithTheirConstraints(matcheeType))

const enumerateTaggedVariants = (
  type: Type,
): Option<readonly TaggedVariant[]> =>
  matchTypeFormat(type, {
    union: type =>
      option.map(
        option.sequence([
          ...type.members
            .values()
            .map(member =>
              typeof member === 'string' ?
                option.none
              : enumerateTaggedVariants(member),
            ),
        ]),
        variantsPerMember => variantsPerMember.flat(),
      ),
    object: type => {
      const tagType = type.children['tag']
      // An unlisted `value` may be absent (making the variant's payload
      // `unitValue`) or present within whatever bound the excess clauses allow.
      const valueType =
        type.children['value'] ??
        unionOfTypes([types._, excessBoundForKey('value', type.excess)])
      return tagType?.kind !== 'union' ?
          option.none
        : option.map(asUnionWithLiteralAtomMembers(tagType), tags => [
            ...tags.members.values().map(tag => ({ tag, value: valueType })),
          ])
    },
    application: _ => option.none,
    function: _ => option.none,
    indexedAccess: _ => option.none,
    intrinsicApplication: _ => option.none,
    opaque: _ => option.none,
    parameter: _ => option.none,
  })
