import assert from 'node:assert'
import test, { suite } from 'node:test'
import { decodeState, encodeState } from './url-state.js'

suite('state in URLs', _ => {
  const defaultState = {
    source: '{}',
    arguments: '--default=yes',
    environment: 'DEFAULT=yes',
  }

  test('decoding undoes encoding', _ => {
    const state = {
      source: '{\n  greeting: "¡Hola & adiós!"\n}',
      arguments: '--name=Alice',
      environment: '',
    }
    assert.deepEqual(decodeState(encodeState(state), defaultState), state)
  })

  test('missing parts come from the default state', _ => {
    assert.deepEqual(decodeState('source=a', defaultState), {
      ...defaultState,
      source: 'a',
    })
  })
})
