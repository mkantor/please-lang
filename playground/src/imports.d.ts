/**
 * `build.js` provides the contents of imported `.plz` files as text.
 */
declare module '*.plz' {
  const source: string
  export default source
}

/**
 * `build.js` provides the contents of imported `.wasm` files as bytes.
 */
declare module '*.wasm' {
  const bytes: Uint8Array
  export default bytes
}
