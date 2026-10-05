export { canonicalSpellingOf } from './type-system/canonical-type-spellings.js'
export { typeFromSemanticGraph } from './type-system/literal-type.js'
export * as types from './type-system/prelude-types.js'
export { isAssignable, noRigidTypeParameters } from './type-system/subtyping.js'
export * from './type-system/type-formats/application-type.js'
export * from './type-system/type-formats/function-type.js'
export * from './type-system/type-formats/indexed-access-type.js'
export * from './type-system/type-formats/intrinsic-application-type.js'
export * from './type-system/type-formats/match-type-format.js'
export * from './type-system/type-formats/object-type.js'
export * from './type-system/type-formats/opaque-type.js'
export * from './type-system/type-formats/type-parameter-type.js'
export * from './type-system/type-formats/type.js'
export * from './type-system/type-formats/union-type.js'
export {
  inferType,
  inferTypeOfTypeAnnotation,
  resolveParameterTypes,
  rigidTypeParameterIdentities,
  rigidTypeParameterIdentitiesOrAllWithin,
  typeKeyPathFromObjectNode,
} from './type-system/type-inference.js'
export {
  functionParameterKey,
  functionReturnKey,
  stringifyTypeKeyPathForEndUser,
  stringifyTypeKeyPathForInternalUse,
  typeParameterAssignableToConstraintKey,
  type TypeKeyPath,
  type TypeKeyPathStringifiedForInternalUse,
} from './type-system/type-key-path.js'
export {
  containedTypeParameters,
  typeParameterIdentitiesWithinFunctionParameters,
  typeParameterIdentitiesWithinType,
} from './type-system/type-parameter-analysis.js'
export { simplifyType } from './type-system/type-simplification.js'
export {
  alternativesOf,
  applicableFunctionSignatures,
  applyKeyPathToType,
  argumentWithOwnTypeParametersInstantiated,
  getTypesForFlexibleTypeParameters,
  getTypesForTypeParameters,
  isSingleAtom,
  replaceAllTypeParametersWithTheirConstraints,
  replaceFlexibleTypeParametersWithTheirConstraints,
  supplyTypeArgument,
  supplyTypeArguments,
  typeParametersChosenByAppliedFunction,
  withStuckApplicationsResolved,
} from './type-system/type-substitution.js'
