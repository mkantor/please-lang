import assert from 'node:assert'
import { promises as fileSystem } from 'node:fs'
import path from 'node:path'
import test, { suite } from 'node:test'
import { exampleState } from './example-state.js'

const examplesDirectory = path.join(import.meta.dirname, '../../examples')

suite('examples have the inputs they use', async () => {
  const fileNames = (await fileSystem.readdir(examplesDirectory)).filter(
    fileName => fileName.endsWith('.plz'),
  )

  fileNames.forEach(fileName => {
    test(fileName, async () => {
      const source = await fileSystem.readFile(
        path.join(examplesDirectory, fileName),
        'utf8',
      )
      const state = exampleState(source)
      assert.equal(
        state.arguments !== '',
        source.includes(':context.arguments.'),
        `unexpected arguments: \`${state.arguments}\``,
      )
      assert.equal(
        state.environment !== '',
        source.includes(':context.environment.'),
        `unexpected environment: \`${state.environment}\``,
      )
    })
  })
})
