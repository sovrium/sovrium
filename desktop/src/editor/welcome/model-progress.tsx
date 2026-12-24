/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A local model on its way, in plain words: Ollama to get first, how far the
 * download has gone (with Stop while it runs), the check, ready, how far a
 * stopped download got, or the native side's sentence with a way to try again.
 * A download that goes on from an earlier one says so. Never a size in bytes,
 * a model tag or a command to type.
 *
 * The line also says Sovrium's own runtime starting its kept model, that it
 * did not start, or that it stopped on its own, each with Try again; and that
 * an AI on this computer is not available on this system (no button: the
 * sentence says where to choose another).
 *
 * Two looks over the same state: a card on the model step, and a quiet line
 * above the message box once the panel holds the window (ready stays said
 * there until the person sends their first message).
 */

import { computeCardClasses } from '@/presentation/design/card-default-classes'
import {
  computeProgressBarClasses,
  computeProgressTrackClasses,
} from '@/presentation/design/feedback-default-classes'
import { buttonClasses } from '../ui'
import { isRunning, type LocalModelState } from './use-local-model'
import type { EditorCopy } from '../copy'
import type { ReactElement } from 'react'

type LocalModelCopy = EditorCopy['localModel']

/** shadcn's Progress: the track and its indicator, named for assistive technology. */
function ProgressBar({
  percent,
  label,
}: {
  readonly percent: number
  readonly label: string
}): ReactElement {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={`${computeProgressTrackClasses()} h-1.5`}
    >
      <div
        className={computeProgressBarClasses()}
        style={{ width: `${percent}%` }}
      />
    </div>
  )
}

/** The sentence for where the download stands. */
const wordsFor = (state: LocalModelState, copy: LocalModelCopy): string => {
  switch (state.phase) {
    case 'starting':
      return copy.starting
    case 'waiting-for-ollama':
      return copy.waitingTitle
    case 'downloading':
      return copy.downloading(copy.percent(state.percent))
    case 'verifying':
      return copy.verifying
    case 'ready':
      return copy.ready
    case 'failed':
      return state.problem ?? copy.failed
    case 'stopped':
      return copy.stopped(copy.percent(state.percent))
    case 'runtime-starting':
      return copy.runtimeStarting
  }
}

export interface ModelProgressProps {
  readonly state: LocalModelState
  readonly copy: LocalModelCopy
  readonly look: 'card' | 'line'
  readonly onGetOllama: () => void
  /** Try again; absent where the sentence says what to do instead. */
  readonly onRetry?: () => void
  /** Stop the download while it runs; absent where it cannot be stopped. */
  readonly onStop?: () => void
}

export function ModelProgress({
  state,
  copy,
  look,
  onGetOllama,
  onRetry,
  onStop,
}: ModelProgressProps): ReactElement {
  const words = wordsFor(state, copy)
  const failed = state.phase === 'failed'
  const measured =
    state.phase === 'downloading' ||
    state.phase === 'verifying' ||
    (state.phase === 'stopped' && state.percent > 0)
  return (
    <div
      data-testid="model-progress"
      data-phase={state.phase}
      role={failed ? 'alert' : 'status'}
      className={
        look === 'card'
          ? `${computeCardClasses()} gap-3`
          : 'bg-muted text-muted-foreground flex flex-col gap-2 rounded-md px-3 py-2 text-xs'
      }
    >
      <p className={look === 'card' ? 'text-base font-medium' : ''}>{words}</p>
      {state.resumed === true && isRunning(state) && (
        <p className={look === 'card' ? 'text-muted-foreground text-sm' : ''}>{copy.resuming}</p>
      )}
      {state.phase === 'waiting-for-ollama' && (
        <p className={look === 'card' ? 'text-muted-foreground text-sm' : ''}>{copy.waitingBody}</p>
      )}
      {(measured || (look === 'card' && state.phase === 'ready')) && (
        <ProgressBar
          percent={state.percent}
          label={words}
        />
      )}
      {state.phase === 'waiting-for-ollama' && (
        <button
          type="button"
          data-testid="model-get-ollama"
          onClick={onGetOllama}
          className={`${buttonClasses({ size: look === 'card' ? 'default' : 'sm' })} w-fit`}
        >
          {copy.getOllama}
        </button>
      )}
      {onStop !== undefined && isRunning(state) && (
        <button
          type="button"
          data-testid="model-cancel"
          onClick={onStop}
          className={`${buttonClasses({ variant: 'outline', size: 'sm' })} w-fit`}
        >
          {copy.stop}
        </button>
      )}
      {onRetry !== undefined && (failed || (look === 'line' && state.phase === 'stopped')) && (
        <button
          type="button"
          onClick={onRetry}
          className={`${buttonClasses({ variant: 'outline', size: 'sm' })} w-fit`}
        >
          {copy.retry}
        </button>
      )}
    </div>
  )
}
