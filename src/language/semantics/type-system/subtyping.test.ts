import either from '@matt.kantor/either'
import option from '@matt.kantor/option'
import { testCases } from '../../../test-utilities.test.js'
import { stringifyTypeForEndUser } from '../semantic-graph.js'
import {
  makeApplicationType,
  makeFunctionType,
  makeIndexedAccessType,
  makeIntrinsicApplicationType,
  makeObjectType,
  makeTypeParameter,
  makeUnionType,
  type Type,
  type UnionType,
} from '../type-system.js'
import {
  _,
  atom,
  boolean,
  functionType,
  integer,
  naturalNumber,
  nothing,
  object,
  pending,
  something,
} from './prelude-types.js'
import {
  isAssignable,
  noRigidTypeParameters,
  simplifyUnionType,
} from './subtyping.js'

const typeAssignabilitySuite = testCases(
  ([source, target]: [source: Type, target: Type]) =>
    isAssignable({
      source,
      target,
      rigidTypeParameters: noRigidTypeParameters,
    }),
  ([source, target]) =>
    `assignability of \`${stringifyTypeForEndUser(source)}\` to \`${stringifyTypeForEndUser(target)}\``,
)

const exactEmptyObject = makeObjectType({}, [{ keys: atom, values: nothing }])

const A = makeTypeParameter('a', { assignableTo: something })
const B = makeTypeParameter('b', { assignableTo: something })
const C = makeTypeParameter('c', { assignableTo: something })
const D = makeTypeParameter('d', { assignableTo: something })

const extendsAnyAtom = makeTypeParameter('z', {
  assignableTo: atom,
})
const extendsSpecificAtom = makeTypeParameter('y', {
  assignableTo: makeUnionType(['a']),
})
const extendsUnionOfAtoms = makeTypeParameter('x', {
  assignableTo: makeUnionType(['a', 'b']),
})
const extendsA = makeTypeParameter('w', {
  assignableTo: A,
})
const extendsFunctionFromAtomToValue = makeTypeParameter('i', {
  assignableTo: makeFunctionType({ parameter: atom, return: something }),
})
const extendsFunctionFromValueToAtom = makeTypeParameter('v', {
  assignableTo: makeFunctionType({ parameter: something, return: atom }),
})
const extendsExtendsAnyAtom = makeTypeParameter('u', {
  assignableTo: extendsAnyAtom,
})

const indexedAccessBoolean = makeIndexedAccessType(
  makeObjectType({
    a: makeUnionType(['true']),
    b: makeUnionType(['false']),
  }),
  makeTypeParameter('key', {
    assignableTo: makeUnionType(['a', 'b']),
  }),
)

const applicationFunctionParameter = makeTypeParameter('a', {
  assignableTo: something,
})
const applicationReturnParameter = makeTypeParameter('b', {
  assignableTo: boolean,
})
const applicationBoolean = makeApplicationType(
  makeFunctionType({
    parameter: applicationFunctionParameter,
    return: applicationReturnParameter,
  }),
  makeUnionType(['true']),
  new Set([
    applicationFunctionParameter.identity,
    applicationReturnParameter.identity,
  ]),
)
const applicationBoolean2 = makeApplicationType(
  makeFunctionType({
    parameter: applicationFunctionParameter,
    return: applicationReturnParameter,
  }),
  makeUnionType(['true']),
  new Set([
    applicationFunctionParameter.identity,
    applicationReturnParameter.identity,
  ]),
)

const parameterFreeStuckApplication = makeApplicationType(
  something,
  something,
  new Set(),
)
const parameterFreeStuckIntrinsicApplication = makeIntrinsicApplicationType(
  [makeUnionType(['0']), object],
  _argumentValues => either.makeRight(something),
  _parameterTypes =>
    makeUnionType([
      makeObjectType({ value: integer }),
      makeObjectType({ value: exactEmptyObject }),
    ]),
  option.none,
  option.none,
)
const parameterFreeStuckIndexedAccess = makeIndexedAccessType(
  parameterFreeStuckIntrinsicApplication,
  makeUnionType(['value']),
)
const integerBoundStuckIndexedAccess = makeIndexedAccessType(
  makeIntrinsicApplicationType(
    [makeUnionType(['0']), object],
    _argumentValues => either.makeRight(something),
    _parameterTypes => makeObjectType({ value: integer }),
    option.none,
    option.none,
  ),
  makeUnionType(['value']),
)
const parameterFreeStuckApplicationOfFunctionUnion = makeApplicationType(
  makeUnionType([
    makeFunctionType({ parameter: something, return: makeUnionType(['a']) }),
    makeFunctionType({ parameter: something, return: makeUnionType(['b']) }),
  ]),
  something,
  new Set(),
)

testCases(
  (type: UnionType) => stringifyTypeForEndUser(simplifyUnionType(type)),
  type => `simplifying type \`${stringifyTypeForEndUser(type)}\``,
)('simplifying union types', [
  [
    makeUnionType([
      'a',
      atom,
      makeObjectType({
        a: makeUnionType(['a', 'b']),
      }),
      makeObjectType({
        a: makeUnionType(['b']),
      }),
      makeObjectType({
        a: makeUnionType(['c']),
      }),
    ]),
    ':Atom | { a: a | b | c }',
  ],
  [
    // Members whose excess bounds disagree must not merge with each other.
    makeUnionType([
      makeObjectType({ a: makeUnionType(['a']) }, [
        { keys: atom, values: nothing },
      ]),
      makeObjectType({ a: makeUnionType(['b']) }, [
        { keys: atom, values: nothing },
      ]),
      makeObjectType({ a: makeUnionType(['c']) }),
    ]),
    '{| a: a | b |} | { a: c }',
  ],
  [
    // `pending` doesn't eat other union members even though everything is
    // assignable to it.
    makeUnionType([pending, 'true']),
    ':Unresolved | true',
  ],
  [makeUnionType(['true', pending]), 'true | :Unresolved'],
])
typeAssignabilitySuite('prelude types (assignable)', [
  [
    [
      makeFunctionType({ parameter: something, return: something }),
      makeFunctionType({ parameter: something, return: something }),
    ],
    true,
  ],
])

typeAssignabilitySuite('prelude types (assignable)', [
  [[nothing, nothing], true],
  [[_, _], true],
  [[boolean, boolean], true],
  [[naturalNumber, naturalNumber], true],
  [[integer, integer], true],
  [[atom, atom], true],
  [[object, object], true],
  [[functionType, functionType], true],
  [[something, something], true],
  [[nothing, _], true],
  [[nothing, naturalNumber], true],
  [[nothing, atom], true],
  [[nothing, object], true],
  [[nothing, functionType], true],
  [[nothing, something], true],
  [[_, atom], true],
  [[_, something], true],
  [[boolean, atom], true],
  [[boolean, something], true],
  [[naturalNumber, integer], true],
  [[naturalNumber, atom], true],
  [[naturalNumber, something], true],
  [[integer, atom], true],
  [[integer, something], true],
  [[atom, something], true],
  [[object, something], true],
  [[functionType, something], true],
])

typeAssignabilitySuite('indexed-access types (assignable)', [
  [[indexedAccessBoolean, boolean], true],
  [[indexedAccessBoolean, atom], true],
  [[indexedAccessBoolean, something], true],
])

typeAssignabilitySuite('indexed-access types (not assignable)', [
  [[indexedAccessBoolean, makeUnionType(['true'])], false],
  [[makeUnionType(['true']), indexedAccessBoolean], false],

  // Despite being `true` or `false` at runtime, `indexedAccessBoolean` can't
  // have `boolean` assigned to it as it's *specifically* either `true` or
  // `false` depending on how its type parameter is instantiated.
  [[boolean, indexedAccessBoolean], false],
])

typeAssignabilitySuite('application types (assignable)', [
  [[applicationBoolean, boolean], true],
  [[applicationBoolean, atom], true],
  [[applicationBoolean, something], true],
  // A stuck application is assignable to an identical one.
  [[applicationBoolean, applicationBoolean2], true],
])

typeAssignabilitySuite('application types (not assignable)', [
  [[applicationBoolean, makeUnionType(['true'])], false],
  [[makeUnionType(['true']), applicationBoolean], false],

  // As with stuck indexed accesses, `boolean` can't be assigned to a stuck
  // application even though the application's upper bound is `boolean`.
  [[boolean, applicationBoolean], false],
])

typeAssignabilitySuite('parameter-free stuck types', [
  [[parameterFreeStuckIndexedAccess, parameterFreeStuckIndexedAccess], true],
  [[parameterFreeStuckIndexedAccess, something], true],
  [
    [
      parameterFreeStuckIndexedAccess,
      makeUnionType([integer, exactEmptyObject]),
    ],
    true,
  ],
  [
    [
      parameterFreeStuckIntrinsicApplication,
      makeUnionType([
        makeObjectType({ value: integer }),
        makeObjectType({ value: exactEmptyObject }),
      ]),
    ],
    true,
  ],
  [[makeUnionType([integerBoundStuckIndexedAccess]), integer], true],
  [[parameterFreeStuckApplicationOfFunctionUnion, atom], true],
  [[makeUnionType([parameterFreeStuckApplicationOfFunctionUnion]), atom], true],
  [[parameterFreeStuckIndexedAccess, integer], false],
  [[makeUnionType([parameterFreeStuckIndexedAccess]), integer], false],
  [[makeUnionType([parameterFreeStuckApplication]), atom], false],
  [[parameterFreeStuckApplicationOfFunctionUnion, makeUnionType(['a'])], false],
])

typeAssignabilitySuite('stuck application in a contravariant position', [
  // A function which can handle arbitrary booleans satisfies a consumer of an
  // unknown specific boolean.
  [
    [
      makeFunctionType({ parameter: boolean, return: something }),
      makeFunctionType({ parameter: applicationBoolean, return: something }),
    ],
    true,
  ],

  [
    [
      makeFunctionType({
        parameter: makeUnionType(['true']),
        return: something,
      }),
      makeFunctionType({ parameter: applicationBoolean, return: something }),
    ],
    false,
  ],
])

typeAssignabilitySuite('opaque type from stuck type (assignable)', [
  [[makeUnionType([applicationBoolean]), atom], true],
  [[makeUnionType([indexedAccessBoolean]), atom], true],
])

typeAssignabilitySuite('opaque type from stuck type (not assignable)', [
  [[makeUnionType([applicationBoolean]), integer], false],
  [[makeUnionType([indexedAccessBoolean]), integer], false],
])

typeAssignabilitySuite('prelude types (not assignable)', [
  [[_, nothing], false],
  [[_, boolean], false],
  [[_, naturalNumber], false],
  [[_, integer], false],
  [[_, object], false],
  [[_, functionType], false],
  [[boolean, nothing], false],
  [[boolean, _], false],
  [[boolean, naturalNumber], false],
  [[boolean, integer], false],
  [[boolean, object], false],
  [[boolean, functionType], false],
  [[naturalNumber, nothing], false],
  [[naturalNumber, _], false],
  [[naturalNumber, boolean], false],
  [[naturalNumber, object], false],
  [[naturalNumber, functionType], false],
  [[integer, nothing], false],
  [[integer, _], false],
  [[integer, boolean], false],
  [[integer, naturalNumber], false],
  [[integer, object], false],
  [[integer, functionType], false],
  [[atom, nothing], false],
  [[atom, _], false],
  [[atom, boolean], false],
  [[atom, naturalNumber], false],
  [[atom, integer], false],
  [[atom, object], false],
  [[atom, functionType], false],
  [[object, nothing], false],
  [[object, _], false],
  [[object, boolean], false],
  [[object, naturalNumber], false],
  [[object, integer], false],
  [[object, atom], false],
  [[object, functionType], false],
  [[functionType, nothing], false],
  [[functionType, _], false],
  [[functionType, boolean], false],
  [[functionType, naturalNumber], false],
  [[functionType, integer], false],
  [[functionType, atom], false],
  [[functionType, object], false],
  [[something, nothing], false],
  [[something, _], false],
  [[something, boolean], false],
  [[something, naturalNumber], false],
  [[something, integer], false],
  [[something, atom], false],
  [[something, object], false],
  [[something, functionType], false],
])

typeAssignabilitySuite('custom types (assignable)', [
  [[makeUnionType(['a']), makeUnionType(['a', 'b'])], true],
  [[makeUnionType(['a']), atom], true],
  [[makeUnionType(['a', 'b']), atom], true],
  [[makeUnionType(['a']), makeUnionType([atom, 'b'])], true],
  [[makeUnionType(['1']), naturalNumber], true],
  [[makeUnionType(['0', '1']), naturalNumber], true],
  [
    [
      makeUnionType(['9876543210']),
      makeUnionType([naturalNumber, 'not a number']),
    ],
    true,
  ],
  [[makeUnionType(['0', '-1']), integer], true],
  [
    [
      makeObjectType({
        a: makeUnionType(['a']),
        b: object,
      }),
      makeObjectType({
        a: atom,
        b: object,
      }),
    ],
    true,
  ],
  [
    [
      makeObjectType({
        a: makeUnionType(['a']),
        b: makeObjectType({ c: boolean }),
        c: _,
      }),
      makeObjectType({
        a: atom,
        b: object,
      }),
    ],
    true,
  ],
  [
    [
      makeObjectType({
        a: makeUnionType(['a']),
      }),
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
        }),
      ]),
    ],
    true,
  ],
  [
    [
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
        }),
      ]),
      makeObjectType({
        a: makeUnionType(['a']),
      }),
    ],
    true,
  ],
  [
    [
      // `{ a: a } | { a: b }` is assignable to `{ a: a | b }`
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
        }),
        makeObjectType({
          a: makeUnionType(['b']),
        }),
      ]),
      makeObjectType({
        a: makeUnionType(['a', 'b']),
      }),
    ],
    true,
  ],
  [
    [
      // `{ a: a } | { a: b }` is assignable to `{ a: a | b | c }`
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
        }),
        makeObjectType({
          a: makeUnionType(['b']),
        }),
      ]),
      makeObjectType({
        a: makeUnionType(['a', 'b', 'c']),
      }),
    ],
    true,
  ],
  [
    [
      // `{ a: a, b: a } | { a: b, b: b }` is assignable to `{ a: a | b, b: a | b }`
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
          b: makeUnionType(['a']),
        }),
        makeObjectType({
          a: makeUnionType(['b']),
          b: makeUnionType(['b']),
        }),
      ]),
      makeObjectType({
        a: makeUnionType(['a', 'b']),
        b: makeUnionType(['a', 'b']),
      }),
    ],
    true,
  ],
  [
    [
      // `{ a: a } | { a: b } | c` is assignable to `{ a: a | b } | c`
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
        }),
        makeObjectType({
          a: makeUnionType(['b']),
        }),
        'c',
      ]),
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a', 'b']),
        }),
        'c',
      ]),
    ],
    true,
  ],
  [
    [
      // `{ a: a | b }` is assignable to `{ a: a } | { a: b }`
      makeObjectType({
        a: makeUnionType(['a', 'b']),
      }),
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
        }),
        makeObjectType({
          a: makeUnionType(['b']),
        }),
      ]),
    ],
    true,
  ],
  [
    [
      // `{ a: a | b }` is assignable to `{ a: a } | { a: b } | { a: c }`
      makeObjectType({
        a: makeUnionType(['a', 'b']),
      }),
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
        }),
        makeObjectType({
          a: makeUnionType(['b']),
        }),
        makeObjectType({
          a: makeUnionType(['c']),
        }),
      ]),
    ],
    true,
  ],
  [
    [
      // `{ a: { a: a | b } }` is assignable to `{ a: { a: a } | { a: b } }`
      makeObjectType({
        a: makeObjectType({
          a: makeUnionType(['a', 'b']),
        }),
      }),
      makeObjectType({
        a: makeUnionType([
          makeObjectType({
            a: makeUnionType(['a']),
          }),
          makeObjectType({
            a: makeUnionType(['b']),
          }),
        ]),
      }),
    ],
    true,
  ],
  [
    [
      // `{ a: a } | { a: b, b: c }` is assignable to `{ a: a | b }`
      makeUnionType([
        makeObjectType({ a: makeUnionType(['a']) }),
        makeObjectType({
          a: makeUnionType(['b']),
          b: makeUnionType(['c']),
        }),
      ]),
      makeObjectType({
        a: makeUnionType(['a', 'b']),
      }),
    ],
    true,
  ],
  [
    [
      // `{ a: a | b } | c` is assignable to `{ a: a } | { a: b } | c`
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a', 'b']),
        }),
        'c',
      ]),
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
        }),
        makeObjectType({
          a: makeUnionType(['b']),
        }),
        'c',
      ]),
    ],
    true,
  ],
  [
    [
      // `{ a: a | b } | { b: a | b }` is assignable to `{ a: a } | { a: b } | { b: a } | { b: b }`
      makeObjectType({
        a: makeUnionType(['a', 'b']),
        b: makeUnionType(['a', 'b']),
      }),
      makeUnionType([
        makeObjectType({ a: makeUnionType(['a']) }),
        makeObjectType({ a: makeUnionType(['b']) }),
        makeObjectType({ b: makeUnionType(['a']) }),
        makeObjectType({ b: makeUnionType(['b']) }),
      ]),
    ],
    true,
  ],
  [
    [
      // `{ a: a } | { a: b } | { b: a } | { b: b }` is assignable to `{ a: a | b } | { b: a | b }`
      makeUnionType([
        makeObjectType({ a: makeUnionType(['a']) }),
        makeObjectType({ a: makeUnionType(['b']) }),
        makeObjectType({ b: makeUnionType(['a']) }),
        makeObjectType({ b: makeUnionType(['b']) }),
      ]),
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a', 'b']),
        }),
        makeObjectType({
          b: makeUnionType(['a', 'b']),
        }),
      ]),
    ],
    true,
  ],
  [
    [
      makeFunctionType({ parameter: something, return: something }),
      makeFunctionType({ parameter: something, return: something }),
    ],
    true,
  ],
  [
    [
      makeFunctionType({
        parameter: makeUnionType(['a']),
        return: makeUnionType(['a']),
      }),
      makeFunctionType({
        parameter: makeUnionType(['a']),
        return: makeUnionType(['a']),
      }),
    ],
    true,
  ],
  [
    [
      makeFunctionType({
        parameter: makeUnionType(['a', 'b', 'c']),
        return: makeUnionType(['d', 'e']),
      }),
      makeFunctionType({
        parameter: makeUnionType(['a', 'b']),
        return: makeUnionType(['d', 'e', 'f']),
      }),
    ],
    true,
  ],
  [
    [
      makeFunctionType({
        parameter: makeUnionType(['a']),
        return: makeUnionType(['a']),
      }),
      makeFunctionType({ parameter: nothing, return: something }),
    ],
    true,
  ],
  [
    [
      makeFunctionType({ parameter: something, return: nothing }),
      makeFunctionType({ parameter: nothing, return: something }),
    ],
    true,
  ],
  [
    [
      // `:Atom ~> a | :Atom ~> b` is assignable to `a ~> a | b`
      makeUnionType([
        makeFunctionType({
          parameter: atom,
          return: makeUnionType(['a']),
        }),
        makeFunctionType({
          parameter: atom,
          return: makeUnionType(['b']),
        }),
      ]),
      makeFunctionType({
        parameter: makeUnionType(['a']),
        return: makeUnionType(['a', 'b']),
      }),
    ],
    true,
  ],
  [
    [
      makeFunctionType({
        parameter: makeUnionType(['a']),
        return: makeUnionType(['a']),
      }),
      makeUnionType([
        makeFunctionType({
          parameter: makeUnionType(['a']),
          return: makeUnionType(['a']),
        }),
        makeFunctionType({
          parameter: makeUnionType(['b']),
          return: makeUnionType(['b']),
        }),
      ]),
    ],
    true,
  ],
  [[exactEmptyObject, exactEmptyObject], true],
  [
    [
      // Closed object types are assignable to open ones.
      makeObjectType({ a: makeUnionType(['a']) }, [
        { keys: atom, values: nothing },
      ]),
      makeObjectType({}),
    ],
    true,
  ],
  // TODO: Improve assignability checks for unions of objects to make this test
  // case pass:
  // [
  //   [
  //     // `{ a: a | b, b: c }` is assignable to `{ a: a } | { a: b, b: c }`
  //     makeObjectType({
  //       a: makeUnionType(['a', 'b']),
  //       b: makeUnionType(['c']),
  //     }, []),
  //     makeUnionType([
  //       makeObjectType({ a: makeUnionType(['a']) }),
  //       makeObjectType({
  //         a: makeUnionType(['b']),
  //         b: makeUnionType(['c']),
  //       }, []),
  //     ]),
  //   ],
  //   true,
  // ],
])

typeAssignabilitySuite('custom types (not assignable)', [
  [[makeUnionType(['a', 'b', 'c']), makeUnionType(['b', 'c', 'd'])], false],
  [[makeUnionType(['-1']), naturalNumber], false],
  [[makeUnionType(['-0']), integer], false],
  [
    [
      makeObjectType({
        a: atom,
        b: object,
      }),
      makeObjectType(
        {
          a: atom,
          b: object,
          c: boolean, // required property in target not present in source
        },
        [],
      ),
    ],
    false,
  ],
  [
    [
      // `{ a: a | b, b: a | b }` is not assignable to `{ a: a, b: a } | { a: b, b: b }`
      makeObjectType({
        a: makeUnionType(['a', 'b']),
        b: makeUnionType(['a', 'b']),
      }),
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
          b: makeUnionType(['a']),
        }),
        makeObjectType({
          a: makeUnionType(['b']),
          b: makeUnionType(['b']),
        }),
      ]),
    ],
    false,
  ],
  [
    [
      // `{ a: a, b: b }` is not assignable to `{ a: a, b: z } | { b: b, a: z }`
      makeObjectType({
        a: makeUnionType(['a']),
        b: makeUnionType(['b']),
      }),
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
          b: makeUnionType(['z']),
        }),
        makeObjectType({
          a: makeUnionType(['z']),
          b: makeUnionType(['b']),
        }),
      ]),
    ],
    false,
  ],
  [
    [
      // `{ a: a } | { a: b, b: c }` is not assignable to `{ a: a | b, b: c }`
      makeUnionType([
        makeObjectType({
          a: makeUnionType(['a']),
        }),
        makeObjectType({
          a: makeUnionType(['b']),
          b: makeUnionType(['c']),
        }),
      ]),
      makeObjectType({
        a: makeUnionType(['a', 'b']),
        b: makeUnionType(['c']),
      }),
    ],
    false,
  ],
  [
    [
      makeFunctionType({ parameter: atom, return: atom }),
      makeFunctionType({ parameter: object, return: object }),
    ],
    false,
  ],
  [
    [
      makeFunctionType({ parameter: atom, return: object }),
      makeFunctionType({ parameter: object, return: object }),
    ],
    false,
  ],
  [
    [
      makeFunctionType({ parameter: object, return: atom }),
      makeFunctionType({ parameter: object, return: object }),
    ],
    false,
  ],
  [
    [
      makeFunctionType({ parameter: atom, return: atom }),
      makeFunctionType({ parameter: something, return: something }),
    ],
    false,
  ],
  [
    [
      makeFunctionType({ parameter: something, return: something }),
      makeFunctionType({ parameter: atom, return: atom }),
    ],
    false,
  ],
  [
    [
      makeFunctionType({ parameter: nothing, return: something }),
      makeFunctionType({ parameter: something, return: nothing }),
    ],
    false,
  ],
  [
    [
      // `(a ~> a) | (b ~> b)` is not assignable to `(a | b) ~> (a | b)`
      // (a value of the former may only be able to handle `a` as an argument)
      makeUnionType([
        makeFunctionType({
          parameter: makeUnionType(['a']),
          return: makeUnionType(['a']),
        }),
        makeFunctionType({
          parameter: makeUnionType(['b']),
          return: makeUnionType(['b']),
        }),
      ]),
      makeFunctionType({
        parameter: makeUnionType(['a', 'b']),
        return: makeUnionType(['a', 'b']),
      }),
    ],
    false,
  ],
  [
    [
      // Open object types aren't assignable to closed ones.
      makeObjectType({}),
      exactEmptyObject,
    ],
    false,
  ],
  [
    [
      // Closed objects with extra properties aren't assignable to closed
      // objects lacking them.
      makeObjectType(
        {
          a: makeUnionType(['a']),
          b: makeUnionType(['b']),
        },
        [{ keys: atom, values: nothing }],
      ),
      makeObjectType({ a: makeUnionType(['a']) }, [
        { keys: atom, values: nothing },
      ]),
    ],
    false,
  ],
  [
    [
      // Similar to above, but with unions in the mix.
      makeObjectType(
        {
          a: makeUnionType(['a']),
          b: makeUnionType(['b']),
        },
        [{ keys: atom, values: nothing }],
      ),
      makeUnionType([
        makeObjectType({ a: makeUnionType(['a']) }, [
          { keys: atom, values: nothing },
        ]),
        makeObjectType({ b: makeUnionType(['b']) }, [
          { keys: atom, values: nothing },
        ]),
      ]),
    ],
    false,
  ],
])

typeAssignabilitySuite('excess clauses (default clause only)', [
  [
    [
      makeObjectType(
        {
          a: makeUnionType(['a']),
          b: makeUnionType(['b']),
        },
        [{ keys: atom, values: nothing }],
      ),
      makeObjectType({ a: makeUnionType(['a']) }, [
        { keys: atom, values: atom },
      ]),
    ],
    true,
  ],
  [
    [
      makeObjectType({ a: makeUnionType(['a']), b: object }, [
        { keys: atom, values: nothing },
      ]),
      makeObjectType({ a: makeUnionType(['a']) }, [
        { keys: atom, values: atom },
      ]),
    ],
    false,
  ],
  [
    [
      makeObjectType({}, [{ keys: atom, values: naturalNumber }]),
      makeObjectType({}, [{ keys: atom, values: integer }]),
    ],
    true,
  ],
  [
    [
      makeObjectType({}, [{ keys: atom, values: atom }]),
      makeObjectType({}, [{ keys: atom, values: naturalNumber }]),
    ],
    false,
  ],
  [[object, makeObjectType({}, [{ keys: atom, values: atom }])], false],
  [[makeObjectType({}, [{ keys: atom, values: atom }]), object], true],
  [
    [exactEmptyObject, makeObjectType({}, [{ keys: atom, values: atom }])],
    true,
  ],
  [
    [
      makeObjectType({}, [{ keys: atom, values: atom }]),
      makeObjectType({ a: atom }),
    ],
    false,
  ],
])

typeAssignabilitySuite('excess clauses', [
  [
    [
      makeObjectType({}, [
        { keys: atom, values: nothing },
        { keys: naturalNumber, values: naturalNumber },
      ]),
      makeObjectType({}, [
        { keys: atom, values: nothing },
        { keys: naturalNumber, values: integer },
      ]),
    ],
    true,
  ],
  [
    [
      makeObjectType({}, [
        { keys: atom, values: nothing },
        { keys: integer, values: integer },
        { keys: naturalNumber, values: integer },
      ]),
      makeObjectType({}, [
        { keys: atom, values: nothing },
        { keys: integer, values: integer },
      ]),
    ],
    true,
  ],
  [
    [
      makeObjectType({}, [{ keys: naturalNumber, values: naturalNumber }]),
      makeObjectType({}),
    ],
    true,
  ],
  [
    [
      makeObjectType({}, [
        { keys: atom, values: nothing },
        { keys: naturalNumber, values: naturalNumber },
      ]),
      makeObjectType({}, [{ keys: atom, values: atom }]),
    ],
    true,
  ],
  [
    [
      makeObjectType({}),
      makeObjectType({}, [{ keys: naturalNumber, values: atom }]),
    ],
    false,
  ],
  [
    [
      makeObjectType({}, [{ keys: atom, values: atom }]),
      makeObjectType({}, [
        { keys: atom, values: atom },
        { keys: naturalNumber, values: integer },
      ]),
    ],
    false,
  ],
  [
    [
      exactEmptyObject,
      makeObjectType({}, [
        { keys: atom, values: nothing },
        { keys: naturalNumber, values: atom },
      ]),
    ],
    true,
  ],
  [
    [
      makeObjectType({ 5: integer }, [{ keys: atom, values: nothing }]),
      makeObjectType({}, [
        { keys: atom, values: nothing },
        { keys: naturalNumber, values: integer },
      ]),
    ],
    true,
  ],
  [
    [
      makeObjectType({ 5: atom }, [{ keys: atom, values: nothing }]),
      makeObjectType({}, [{ keys: naturalNumber, values: integer }]),
    ],
    false,
  ],
  [
    [
      makeObjectType({}),
      makeObjectType({}, [{ keys: atom, values: something }]),
    ],
    true,
  ],
  [
    [
      makeObjectType({}, [{ keys: atom, values: something }]),
      makeObjectType({}),
    ],
    true,
  ],
  [
    [makeObjectType({}), makeObjectType({}, [{ keys: atom, values: atom }])],
    false,
  ],
  [
    [
      makeObjectType({ c: atom }, [{ keys: atom, values: nothing }]),
      makeObjectType({}, [
        { keys: makeUnionType(['a', 'b']), values: nothing },
      ]),
    ],
    true,
  ],
  [
    [
      makeObjectType({ a: atom }, [{ keys: atom, values: nothing }]),
      makeObjectType({}, [
        { keys: makeUnionType(['a', 'b']), values: nothing },
      ]),
    ],
    false,
  ],
  [
    [
      makeObjectType({}, [
        { keys: makeUnionType(['a', 'b']), values: nothing },
      ]),
      exactEmptyObject,
    ],
    false,
  ],
  // Overlapping clauses: a key inhabiting several domains is bounded by the
  // last matching clause, not an earlier more-permissive one.
  [
    [
      makeObjectType({ a: makeUnionType(['hello']) }, [
        { keys: atom, values: nothing },
      ]),
      makeObjectType({}, [
        { keys: atom, values: atom },
        { keys: makeUnionType(['a', 'b']), values: integer },
      ]),
    ],
    false,
  ],
  [
    [
      makeObjectType({ c: makeUnionType(['hello']) }, [
        { keys: atom, values: nothing },
      ]),
      makeObjectType({}, [
        { keys: atom, values: atom },
        { keys: makeUnionType(['a', 'b']), values: integer },
      ]),
    ],
    true,
  ],
  [
    [
      makeObjectType({ a: makeUnionType(['hello']) }, [
        { keys: atom, values: nothing },
      ]),
      makeObjectType({ a: atom }, [
        { keys: makeUnionType(['a', 'b']), values: nothing },
      ]),
    ],
    true,
  ],
  [
    [
      makeObjectType(
        {
          a: makeUnionType(['hello']),
          b: makeUnionType(['x']),
        },
        [{ keys: atom, values: nothing }],
      ),
      makeObjectType({ a: atom }, [
        { keys: makeUnionType(['a', 'b']), values: nothing },
      ]),
    ],
    false,
  ],
  [
    [
      makeObjectType({ a: makeUnionType(['hello']) }, [
        { keys: atom, values: nothing },
      ]),
      makeObjectType({ a: integer }, [
        { keys: makeUnionType(['a']), values: atom },
      ]),
    ],
    false,
  ],
  [
    [
      makeObjectType({ a: atom }),
      makeObjectType({}, [{ keys: makeUnionType(['a']), values: atom }]),
    ],
    true,
  ],
  [
    [
      makeObjectType({ a: atom }),
      makeObjectType({}, [{ keys: makeUnionType(['a', 'b']), values: atom }]),
    ],
    false,
  ],
  [
    [
      makeObjectType({ a: something }),
      makeObjectType({}, [{ keys: makeUnionType(['a']), values: atom }]),
    ],
    false,
  ],
])

typeAssignabilitySuite('generic function types (assignable)', [
  [
    [
      // `?a ~> :a` is assignable to itself
      makeFunctionType({
        parameter: A,
        return: A,
      }),
      makeFunctionType({
        parameter: B,
        return: B,
      }),
    ],
    true,
  ],
  [
    [
      // `?a ~> :a` is assignable to `(?a: :Atom) ~> a`
      makeFunctionType({
        parameter: A,
        return: A,
      }),
      makeFunctionType({
        parameter: extendsAnyAtom,
        return: extendsAnyAtom,
      }),
    ],
    true,
  ],
  [
    [
      // `?a ~> :a` is assignable to `:Atom ~> :Atom`
      makeFunctionType({
        parameter: A,
        return: A,
      }),
      makeFunctionType({
        parameter: atom,
        return: atom,
      }),
    ],
    true,
  ],
  [
    [
      // `(?a: :Atom) ~> :a` is assignable to `:Atom ~> :Something`
      makeFunctionType({
        parameter: extendsAnyAtom,
        return: extendsAnyAtom,
      }),
      makeFunctionType({
        parameter: atom,
        return: something,
      }),
    ],
    true,
  ],
  [
    [
      // `(?a: :Atom) ~> { a: :a }` is assignable to `:Atom ~> :Something`
      makeFunctionType({
        parameter: extendsAnyAtom,
        return: makeObjectType({ a: extendsAnyAtom }),
      }),
      makeFunctionType({
        parameter: atom,
        return: something,
      }),
    ],
    true,
  ],
  [
    [
      // `?a ~> { a: :a, b: :Atom }` is assignable to `(?a: :Atom) ~> { a: a }`
      makeFunctionType({
        parameter: A,
        return: makeObjectType({
          a: A,
          b: atom,
        }),
      }),
      makeFunctionType({
        parameter: extendsAnyAtom,
        return: makeObjectType({ a: extendsAnyAtom }),
      }),
    ],
    true,
  ],
  [
    [
      // `(?a: :Atom) ~> { a: :a }` is assignable to `:Atom ~> { a: :Atom }`
      makeFunctionType({
        parameter: extendsAnyAtom,
        return: makeObjectType({ a: extendsAnyAtom }),
      }),
      makeFunctionType({
        parameter: atom,
        return: makeObjectType({ a: atom }),
      }),
    ],
    true,
  ],
  [
    [
      // `{ a: ?a } ~> :a` is assignable to `{ a: (?a: :Atom) } ~> :a`
      makeFunctionType({
        parameter: makeObjectType({
          a: A,
        }),
        return: A,
      }),
      makeFunctionType({
        parameter: makeObjectType({
          a: extendsAnyAtom,
        }),
        return: extendsAnyAtom,
      }),
    ],
    true,
  ],
  [
    [
      // `{ a: a } ~> { b: a }` is assignable to `{ a: (?a: :Atom) } ~> { b: a }`
      makeFunctionType({
        parameter: makeObjectType({
          a: A,
        }),
        return: makeObjectType({
          b: A,
        }),
      }),
      makeFunctionType({
        parameter: makeObjectType({
          a: extendsAnyAtom,
        }),
        return: makeObjectType({
          b: extendsAnyAtom,
        }),
      }),
    ],
    true,
  ],
  [
    [
      // `((?a: :Atom) | {}) ~> (:a | z)` is assignable to `(?a: (a | b)) ~> (:a | y | z)`
      makeFunctionType({
        parameter: makeUnionType([extendsAnyAtom, object]),
        return: makeUnionType([extendsAnyAtom, 'z']),
      }),
      makeFunctionType({
        parameter: extendsUnionOfAtoms,
        return: makeUnionType([extendsUnionOfAtoms, 'y', 'z']),
      }),
    ],
    true,
  ],
  [
    [
      // `(?a: (:Atom ~> :Something)) ~> :a` is assignable to `(?b: (:Something ~> :Atom)) ~> :b`
      makeFunctionType({
        parameter: extendsFunctionFromAtomToValue,
        return: extendsFunctionFromAtomToValue,
      }),
      makeFunctionType({
        parameter: extendsFunctionFromValueToAtom,
        return: extendsFunctionFromValueToAtom,
      }),
    ],
    true,
  ],

  [
    [
      // `(?a: (:Atom ~> :Something)) ~> :a` is assignable to `(:Something ~> :Something) ~> (:Something ~> :Something)`
      makeFunctionType({
        parameter: extendsFunctionFromAtomToValue,
        return: extendsFunctionFromAtomToValue,
      }),
      makeFunctionType({
        parameter: makeFunctionType({
          parameter: something,
          return: something,
        }),
        return: makeFunctionType({
          parameter: something,
          return: something,
        }),
      }),
    ],
    true,
  ],
  [
    [
      // `?a ~> { 0: :a, 1: :a }` is assignable to `(?a: :Atom) ~> { 0: :a, 1: :Atom }`
      makeFunctionType({
        parameter: A,
        return: makeObjectType({
          0: A,
          1: A,
        }),
      }),
      makeFunctionType({
        parameter: extendsAnyAtom,
        return: makeObjectType({
          0: extendsAnyAtom,
          1: atom,
        }),
      }),
    ],
    true,
  ],
  [
    [
      // `{ 0: ?a, 1: ?b } ~> { 0: :b, 1: :a }` is assignable to `{ 0: ?a, 1: ?b } ~> { 0: :b, 1: :a }`
      makeFunctionType({
        parameter: makeObjectType({
          0: A,
          1: B,
        }),
        return: makeObjectType({
          0: B,
          1: A,
        }),
      }),
      makeFunctionType({
        parameter: makeObjectType({
          0: C,
          1: D,
        }),
        return: makeObjectType({
          0: D,
          1: C,
        }),
      }),
    ],
    true,
  ],
  [
    [
      // `{ 0: ?a, 1: ?b } ~> { 0: :b, 1: :a }` is assignable to `{ 0: (?a: :Atom), 1: (?b: a) } ~> { 0: :b, 1: ?a }`
      makeFunctionType({
        parameter: makeObjectType({
          0: A,
          1: B,
        }),
        return: makeObjectType({
          0: B,
          1: A,
        }),
      }),
      makeFunctionType({
        parameter: makeObjectType({
          0: extendsAnyAtom,
          1: extendsSpecificAtom,
        }),
        return: makeObjectType({
          0: extendsSpecificAtom,
          1: extendsAnyAtom,
        }),
      }),
    ],
    true,
  ],
  [
    [
      // `{ 0: ?a, 1: ?b } ~> { 0: ?b, 1: ?a }` is assignable to `{ 0: ?a, 1: (?b: :a) } ~> { 0: :b, 1: :a }`
      makeFunctionType({
        parameter: makeObjectType({
          0: B,
          1: C,
        }),
        return: makeObjectType({
          0: C,
          1: B,
        }),
      }),
      makeFunctionType({
        parameter: makeObjectType({
          0: A,
          1: extendsA,
        }),
        return: makeObjectType({
          0: extendsA,
          1: A,
        }),
      }),
    ],
    true,
  ],
  [
    [
      // `{ a: ?a, b: ?b, c: :Atom | :b } ~> { b: :a, a: :b, c: :a }` is assignable to `{ a: (?a: :Atom), b: (?b: :a), c: :b } ~> { b: :a, a: :b | :a, c: :Atom }`
      makeFunctionType({
        parameter: makeObjectType({
          a: A,
          b: B,
          c: makeUnionType([atom, B]),
        }),
        return: makeObjectType({
          b: A,
          a: B,
          c: A,
        }),
      }),
      makeFunctionType({
        parameter: makeObjectType({
          a: extendsAnyAtom,
          b: extendsExtendsAnyAtom,
          c: extendsExtendsAnyAtom,
        }),
        return: makeObjectType({
          b: extendsAnyAtom,
          a: makeUnionType([extendsAnyAtom, extendsExtendsAnyAtom]),
          c: atom,
        }),
      }),
    ],
    true,
  ],
])

typeAssignabilitySuite('generic function types (not assignable)', [
  [
    [
      // `(?a: :Atom) ~> :a` is not assignable to `:Object ~> :Object`
      makeFunctionType({
        parameter: extendsAnyAtom,
        return: extendsAnyAtom,
      }),
      makeFunctionType({
        parameter: object,
        return: object,
      }),
    ],
    false,
  ],
  [
    [
      // `(?a: a) ~> :a` is not assignable to `:Atom ~> :Atom`
      makeFunctionType({
        parameter: extendsSpecificAtom,
        return: extendsSpecificAtom,
      }),
      makeFunctionType({
        parameter: atom,
        return: atom,
      }),
    ],
    false,
  ],
  [
    [
      // `(?a: :Atom) ~> :a` is not assignable to `?a ~> :a`
      makeFunctionType({
        parameter: extendsAnyAtom,
        return: extendsAnyAtom,
      }),
      makeFunctionType({
        parameter: A,
        return: A,
      }),
    ],
    false,
  ],
  [
    [
      // `?a ~> :a` is not assignable to `:Something ~> :Atom`
      makeFunctionType({
        parameter: A,
        return: A,
      }),
      makeFunctionType({
        parameter: something,
        return: atom,
      }),
    ],
    false,
  ],
  [
    [
      // `?a ~> { a: :a }` is not assignable to `?a ~> { b: :a }`
      makeFunctionType({
        parameter: A,
        return: makeObjectType({ a: A }),
      }),
      makeFunctionType({
        parameter: A,
        return: makeObjectType({ b: A }),
      }),
    ],
    false,
  ],
  [
    [
      // `((?a: :Atom) | {}) ~> (:a | z)` is not assignable to `(?a: :Atom) ~> :a`
      makeFunctionType({
        parameter: makeUnionType([extendsAnyAtom, object]),
        return: makeUnionType([extendsAnyAtom, 'z']),
      }),
      makeFunctionType({
        parameter: extendsAnyAtom,
        return: extendsAnyAtom,
      }),
    ],
    false,
  ],
  [
    [
      // `{ 0: ?a, 1: (?b: :a) } ~> { 0: :b, 1: :a }` is not assignable to `{ 0: ?a, 1: ?b } ~> { 0: :b, 1: :a }`
      makeFunctionType({
        parameter: makeObjectType({
          0: A,
          1: extendsA,
        }),
        return: makeObjectType({
          0: extendsA,
          1: A,
        }),
      }),
      makeFunctionType({
        parameter: makeObjectType({
          0: A,
          1: B,
        }),
        return: makeObjectType({
          0: B,
          1: A,
        }),
      }),
    ],
    false,
  ],
  [
    [
      // `(?a: (:Something ~> :Atom)) ~> :a` is not assignable to `((?b: :Atom) ~> :Something) ~> :b`
      makeFunctionType({
        parameter: extendsFunctionFromValueToAtom,
        return: extendsFunctionFromValueToAtom,
      }),
      makeFunctionType({
        parameter: extendsFunctionFromAtomToValue,
        return: extendsFunctionFromAtomToValue,
      }),
    ],
    false,
  ],
  [
    [
      // `?a ~> :a` is not assignable to `(:Something ~> :Something) ~> :Atom
      makeFunctionType({
        parameter: A,
        return: A,
      }),
      makeFunctionType({
        parameter: makeFunctionType({
          parameter: something,
          return: something,
        }),
        return: atom,
      }),
    ],
    false,
  ],
  [
    [
      // `{ a: ?a } ~> :a` is not assignable to `{ b: ?a } ~> :a`
      makeFunctionType({
        parameter: makeObjectType({
          a: A,
        }),
        return: A,
      }),
      makeFunctionType({
        parameter: makeObjectType({
          b: A,
        }),
        return: A,
      }),
    ],
    false,
  ],
  [
    [
      // `?a ~> { a: :a }` is not assignable to `?a ~> { b: :a }`
      makeFunctionType({
        parameter: A,
        return: makeObjectType({
          a: A,
        }),
      }),
      makeFunctionType({
        parameter: A,
        return: makeObjectType({
          b: A,
        }),
      }),
    ],
    false,
  ],
])

const extendsInteger = makeTypeParameter('r', { assignableTo: integer })
const acceptsExtendsInteger = makeFunctionType({
  parameter: extendsInteger,
  return: integer,
})

testCases(
  ([source, target, rigidTypeParameters]: [
    source: Type,
    target: Type,
    rigidTypeParameters: ReadonlySet<symbol>,
  ]) => isAssignable({ source, target, rigidTypeParameters }),
  ([source, target, rigidTypeParameters]) =>
    `assignability of \`${stringifyTypeForEndUser(source)}\` to \`${stringifyTypeForEndUser(target)}\` with ${rigidTypeParameters.size === 0 ? 'nothing' : '`r`'} rigid`,
)('rigid type parameters in a function type', [
  // `(?r: :Integer) ~> :Integer` is assignable to `1 ~> :Integer`
  [
    [
      acceptsExtendsInteger,
      makeFunctionType({ parameter: makeUnionType(['1']), return: integer }),
      noRigidTypeParameters,
    ],
    true,
  ],
  // `(?r: :Integer) ~> :Integer` is not assignable to `1 ~> :Integer` if `r` is rigid
  [
    [
      acceptsExtendsInteger,
      makeFunctionType({ parameter: makeUnionType(['1']), return: integer }),
      new Set([extendsInteger.identity]),
    ],
    false,
  ],
  // `(?r: :Integer) ~> :Integer` is assignable to itself even if `r` is rigid
  [
    [
      acceptsExtendsInteger,
      makeFunctionType({ parameter: extendsInteger, return: integer }),
      new Set([extendsInteger.identity]),
    ],
    true,
  ],
])

typeAssignabilitySuite('union to type parameter (assignable)', [
  // `?a | :Nothing` is assignable to `?a`
  [[makeUnionType([A]), A], true],
  // `?a | :a` is assignable to `?a`
  [[makeUnionType([A, A]), A], true],
  // `?a | :Nothing` is assignable to `?a | :a`
  [[makeUnionType([A]), makeUnionType([A, A])], true],
  // `?a | :a` is assignable to `?a | :a`
  [[makeUnionType([A, A]), makeUnionType([A, A])], true],
  // `?a | :Nothing` is assignable to `?a | ?b`
  [[makeUnionType([A]), makeUnionType([A, B])], true],
  // `(?a: :Atom) | :Nothing` is assignable to `(?a: :Atom)`
  [[makeUnionType([extendsAnyAtom]), extendsAnyAtom], true],
])

typeAssignabilitySuite(
  'union with a broadly-constrained type-parameter member (assignable)',
  [
    [[makeUnionType([A, object]), something], true],
    [[makeUnionType([A, exactEmptyObject]), something], true],
    [
      [
        makeFunctionType({
          parameter: something,
          return: makeUnionType([A, exactEmptyObject]),
        }),
        something,
      ],
      true,
    ],
  ],
)

typeAssignabilitySuite(
  'union with a broadly-constrained type-parameter member (not assignable)',
  [[[makeUnionType([A, 'x']), atom], false]],
)

typeAssignabilitySuite('union to type parameter (not assignable)', [
  // `1 | :Nothing` is not assignable to `?a`
  [[makeUnionType(['1']), A], false],
  // `1 | :Nothing` is not assignable to `?a: :Atom`
  [[makeUnionType(['1']), extendsAnyAtom], false],
  // `a | :Nothing` is not assignable to `?a: a`
  [[makeUnionType(['a']), extendsSpecificAtom], false],
  // `:Atom | :Nothing` is not assignable to `?a`
  [[makeUnionType([atom]), A], false],
  // `:Object | :Nothing` is not assignable to `?a`
  [[makeUnionType([object]), A], false],
  // `?b | :Nothing` is not assignable to `?a`
  [[makeUnionType([B]), A], false],
  // `?a | hello` is not assignable to `?a`
  [[makeUnionType([A, 'hello']), A], false],
  // `?a | ?b` is not assignable to `?a`
  [[makeUnionType([A, B]), A], false],
])

typeAssignabilitySuite('object source split over a union-valued property', [
  // `{ tag: a | b, value: :Atom }` is assignable to `{ tag: a, value: :Atom } | { tag: b, value: :Atom }`
  [
    [
      makeObjectType({ tag: makeUnionType(['a', 'b']), value: atom }),
      makeUnionType([
        makeObjectType({ tag: makeUnionType(['a']), value: atom }),
        makeObjectType({ tag: makeUnionType(['b']), value: atom }),
      ]),
    ],
    true,
  ],

  // `{ tag: a | b, value: :Atom }` is not assignable to `{ tag: a, value: :Atom } | { tag: b, value: :Integer }`
  [
    [
      makeObjectType({ tag: makeUnionType(['a', 'b']), value: atom }),
      makeUnionType([
        makeObjectType({ tag: makeUnionType(['a']), value: atom }),
        makeObjectType({ tag: makeUnionType(['b']), value: integer }),
      ]),
    ],
    false,
  ],

  // `{ tag: a | b, value: :Atom }` is not assignable to `{ value: :Atom }`
  [
    [
      makeObjectType({ tag: makeUnionType(['a', 'b']) }),
      makeUnionType([makeObjectType({ value: atom })]),
    ],
    false,
  ],

  // `{ tag: (?x: a | b), value: :Atom }` is assignable to `{ tag: a, value: :Atom } | { tag: b, value: :Atom }`
  [
    [
      makeObjectType({ tag: extendsUnionOfAtoms, value: atom }),
      makeUnionType([
        makeObjectType({ tag: makeUnionType(['a']), value: atom }),
        makeObjectType({ tag: makeUnionType(['b']), value: atom }),
      ]),
    ],
    true,
  ],

  // `{ tag: (?x: a | b), value: :Atom }` is not assignable to `{ tag: a, value: :Atom } | { tag: c, value: :Atom }`
  [
    [
      makeObjectType({ tag: extendsUnionOfAtoms, value: atom }),
      makeUnionType([
        makeObjectType({ tag: makeUnionType(['a']), value: atom }),
        makeObjectType({ tag: makeUnionType(['c']), value: atom }),
      ]),
    ],
    false,
  ],

  // `{ tag: (?x: a | b), value: c | d }` is assignable to `{ tag: :x, value: c } | { tag: :x, value: d }`
  [
    [
      makeObjectType({
        tag: extendsUnionOfAtoms,
        value: makeUnionType(['c', 'd']),
      }),
      makeUnionType([
        makeObjectType({
          tag: extendsUnionOfAtoms,
          value: makeUnionType(['c']),
        }),
        makeObjectType({
          tag: extendsUnionOfAtoms,
          value: makeUnionType(['d']),
        }),
      ]),
    ],
    true,
  ],
])

// The upper bound is `atom | object`, which is assignable to `something` but
// not to any of its individual members.
const stuckIntrinsicApplicationSpanningTopTypeMembers =
  makeIntrinsicApplicationType(
    [object],
    _argumentValues => either.makeRight(something),
    _parameterTypes => makeUnionType(['an atom', makeObjectType({})]),
    option.none,
    option.none,
  )

typeAssignabilitySuite('union member standing for an unresolved type', [
  [[stuckIntrinsicApplicationSpanningTopTypeMembers, something], true],

  [
    [
      makeUnionType([stuckIntrinsicApplicationSpanningTopTypeMembers]),
      something,
    ],
    true,
  ],

  [
    [makeUnionType([stuckIntrinsicApplicationSpanningTopTypeMembers]), atom],
    false,
  ],
])
