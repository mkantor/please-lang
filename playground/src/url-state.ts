import type { PlaygroundState, StateStore } from './state.js'
import { debounce } from './utilities.js'

export const stateFromUrl = (defaultState: PlaygroundState): PlaygroundState =>
  decodeState(location.hash.slice(1), defaultState)

/**
 * Saves edits in the URL, and updates the page when the URL changes (because a
 * link was followed, for example).
 */
export const syncWithUrl = (
  state: StateStore,
  defaultState: PlaygroundState,
): void => {
  state.onChange(
    debounce(() => {
      // Unlike `pushState`, this doesn't clutter the browser history.
      history.replaceState(null, '', `#${encodeState(state.current())}`)
    }, urlUpdateDelayInMilliseconds),
  )

  // Following a link to the playground from the playground doesn't reload the
  // page, so this updates it instead.
  addEventListener('popstate', _ => {
    state.replace(stateFromUrl(defaultState))
  })
}

/**
 * Shows the given state. The replaced state stays in the browser's history, so
 * going back restores it.
 */
export const navigateTo = (
  state: StateStore,
  newState: PlaygroundState,
): void => {
  history.replaceState(null, '', `#${encodeState(state.current())}`)
  location.hash = encodeState(newState)
}

export const encodeState = (state: PlaygroundState): string =>
  new URLSearchParams(state).toString()

export const decodeState = (
  encoded: string,
  defaultState: PlaygroundState,
): PlaygroundState => ({
  ...defaultState,
  ...Object.fromEntries(new URLSearchParams(encoded)),
})

/**
 * How long to wait for typing to settle before updating the URL.
 */
const urlUpdateDelayInMilliseconds = 500
