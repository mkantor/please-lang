import either, { type Either } from '@matt.kantor/either'
import type { RunRequest, RunUpdate } from './protocol.js'
import {
  parseArguments,
  parseEnvironment,
  type InvalidInputError,
} from './run-inputs.js'
import type { PlaygroundState, StateStore } from './state.js'
import { elementById } from './utilities.js'
import { startLanguageWorker } from './workers.js'

export const setUpRunPanel = (state: StateStore): void => {
  const runButton = elementById('run', HTMLButtonElement)
  const output = elementById('output', HTMLOutputElement)
  const status = elementById('status', HTMLDivElement)
  const runTab = elementById('show-run', HTMLInputElement)

  // The worker running the program, if any. Mutable so the run can be stopped.
  // Each run gets a fresh worker because stopping a run means terminating its
  // worker.
  let runningWorker: Worker | undefined

  const finishRunning = (newStatus: string): void => {
    runningWorker?.terminate()
    runningWorker = undefined
    runButton.textContent = 'Run'
    status.textContent = newStatus
  }

  const start = (request: RunRequest): void => {
    const worker = startLanguageWorker()
    runningWorker = worker
    runButton.textContent = 'Stop'
    status.textContent = 'Running…'
    worker.addEventListener('message', (event: MessageEvent<RunUpdate>) => {
      status.before(outputLine(event.data))
      if (event.data.kind !== 'log') {
        finishRunning('')
      }
    })
    worker.postMessage(request)
  }

  const run = (): void => {
    if (!output.checkVisibility()) {
      runTab.checked = true
      runTab.focus() // Otherwise focus would be lost when the editor is hidden.
    }
    finishRunning('')
    output.replaceChildren(status)
    either.match(requestFromState(state.current()), {
      left: error => {
        status.before(
          outputLine({ kind: 'failure', text: `Error: ${error.message}` }),
        )
      },
      right: start,
    })
  }

  runButton.addEventListener('click', _ => {
    if (runningWorker === undefined) {
      run()
    } else {
      finishRunning('Stopped.')
    }
  })

  // This fires when another program is opened in the same tab (by following a
  // link, for example). The old program's output shouldn't be shown next to it.
  addEventListener('popstate', _ => {
    finishRunning('')
    output.replaceChildren(status)
  })

  // This listens during the capture phase so the shortcut works everywhere,
  // including in the editor (where it would otherwise insert a line).
  addEventListener(
    'keydown',
    event => {
      if (
        event.key === 'Enter' &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey
      ) {
        event.preventDefault()
        event.stopPropagation()
        run()
      }
    },
    { capture: true },
  )
}

const requestFromState = (
  state: PlaygroundState,
): Either<InvalidInputError, RunRequest> =>
  either.map(
    either.sequence([
      parseArguments(state.arguments),
      parseEnvironment(state.environment),
    ]),
    ([commandLineArguments, environment]) => ({
      kind: 'run',
      source: state.source,
      arguments: commandLineArguments,
      environment,
    }),
  )

const outputLine = ({ kind, text }: RunUpdate): HTMLElement => {
  const line = document.createElement('div')
  line.className = kind
  line.textContent = text.trimEnd()
  return line
}
