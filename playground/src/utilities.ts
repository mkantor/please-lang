export const debounce = (
  action: () => void,
  delayInMilliseconds: number,
): (() => void) => {
  // Mutable so each call can postpone the last one's action.
  let scheduledAction: ReturnType<typeof setTimeout> | undefined
  return () => {
    clearTimeout(scheduledAction)
    scheduledAction = setTimeout(action, delayInMilliseconds)
  }
}

export const elementById = <SpecificElement extends HTMLElement>(
  id: string,
  type: new () => SpecificElement,
): SpecificElement => {
  const element = document.getElementById(id)
  if (element instanceof type) {
    return element
  } else {
    throw new Error(`The page has no #${id} ${type.name}.`)
  }
}
