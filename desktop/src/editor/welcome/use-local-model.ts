/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A local model on its way, for the whole window: the model step shows it
 * first, then the line above the message box once the panel takes over
 * (DEC-1933 points 3 and 5).
 *
 * The native side does the work: `local_model_pull` resolves once the model is
 * ready (and kept as the AI of every app), or rejects with one sentence in the
 * interface language; its steps arrive as `local-model:progress`, in every
 * window, whichever window started it. This holds only what the last step
 * said, to draw it.
 *
 * Stop asks the native side to stop (`local_model_cancel`): what arrived is
 * kept, the step says how far it got, and choosing the model again picks the
 * download up from there. A download Sovrium carried on at launch
 * (`downloadingModel` in the native settings) says so too.
 *
 * Sovrium's own model runtime (ADR-166) is the same download by another door:
 * `own_model_install` and `own_model_cancel` in place of Ollama's commands,
 * the same progress events, the same Stop and Try again. A download remembers
 * its door, so Stop and Try again take the one it started by.
 */

import { useCallback, useEffect, useState } from 'react'
import { errorText, settingsRead } from '../../bridge'
import {
  localModelCancel,
  localModelPull,
  onLocalModelProgress,
  openExternal,
  ownModelCancel,
  ownModelInstall,
  ownRuntimeStatus,
  quietly,
} from '../ipc'
import { OLLAMA_DOWNLOAD_URL } from '../links'
import type { LocalModelPhase, OwnRuntimeStatus } from '../model'

/** The door a local model comes by: Ollama, or Sovrium's own runtime. */
export type LocalModelDoor = 'ollama' | 'own'

/** Where the download stands, as the window draws it. */
export interface LocalModelState {
  readonly model: string
  /**
   * `starting` until the native side's first step; `stopped` once the person
   * stopped it; `runtime-starting` while the own runtime starts its kept model.
   */
  readonly phase: LocalModelPhase | 'starting' | 'stopped' | 'runtime-starting'
  /** How far, from 0 to 100. */
  readonly percent: number
  /** The native side's sentence, when the download failed. */
  readonly problem?: string
  /** It picks up where an earlier download left off. */
  readonly resumed?: boolean
  /** The door it came by; Ollama's when this window did not start it. */
  readonly door?: LocalModelDoor
}

const percentOf = (completedBytes: number, totalBytes: number, phase: LocalModelPhase): number => {
  if (phase === 'verifying' || phase === 'ready') return 100
  if (totalBytes <= 0) return 0
  return Math.min(100, Math.round((completedBytes / totalBytes) * 100))
}

/** A download running, which Stop can stop. */
export const isRunning = (state: LocalModelState | undefined): state is LocalModelState =>
  state?.phase === 'starting' ||
  state?.phase === 'waiting-for-ollama' ||
  state?.phase === 'downloading'

/** A download that is not finished: the chat waits for it. */
export const isPending = (state: LocalModelState | undefined): state is LocalModelState =>
  state !== undefined && state.phase !== 'ready'

/**
 * What Sovrium's own runtime offers here, read once: undefined when it is not
 * offered, or when the read fails or is absent, and the window is Ollama's.
 */
export const readOwnOffer = (): Promise<OwnRuntimeStatus | undefined> =>
  ownRuntimeStatus().then(
    (status) => (status.offered ? status : undefined),
    () => undefined
  )

/** "Get Ollama": its download page, in the person's browser. */
export const getOllama = (): void => quietly(openExternal(OLLAMA_DOWNLOAD_URL))

export interface LocalModel {
  readonly state: LocalModelState | undefined
  /** Download a model by a door, Ollama's by default (a model already here answers ready at once); again to resume. */
  readonly pull: (model: string, door?: LocalModelDoor) => void
  /** Resume the download shown, where it stopped; nothing when none is shown. */
  readonly retry: () => void
  /** Stop the download running; what arrived is kept. */
  readonly stop: () => void
}

export const useLocalModel = (): LocalModel => {
  const [state, setState] = useState<LocalModelState | undefined>(undefined)
  // The download Sovrium carried on at launch, if any: read once.
  const [carriedOn, setCarriedOn] = useState<string | undefined>(undefined)

  useEffect(() => {
    void settingsRead().then(
      (settings) => setCarriedOn(settings.downloadingModel ?? undefined),
      () => undefined
    )
  }, [])

  useEffect(
    () =>
      onLocalModelProgress((progress) =>
        setState((current) => {
          if (current !== undefined && current.model !== progress.model) return current
          // A stopped download ends as `failed` on the native side: it stays stopped here.
          if (current?.phase === 'stopped' && progress.phase === 'failed') return current
          return {
            model: progress.model,
            phase: progress.phase,
            percent: percentOf(progress.completedBytes, progress.totalBytes, progress.phase),
            problem: progress.phase === 'failed' ? current?.problem : undefined,
            resumed: current?.resumed,
            door: current?.door,
          }
        })
      ),
    []
  )

  const pull = useCallback((model: string, door: LocalModelDoor = 'ollama') => {
    // Chosen again after a stop or a cut: it goes on from what arrived.
    setState((current) =>
      current?.model === model && current.percent > 0 && current.phase !== 'ready'
        ? { model, phase: 'starting', percent: current.percent, resumed: true, door }
        : { model, phase: 'starting', percent: 0, door }
    )
    void (door === 'own' ? ownModelInstall(model) : localModelPull(model)).then(
      () =>
        setState((current) =>
          current?.phase === 'stopped'
            ? current
            : { ...(current ?? { model }), phase: 'ready', percent: 100 }
        ),
      (error: unknown) =>
        setState((current) =>
          current?.phase === 'stopped'
            ? current
            : {
                model,
                percent: current?.percent ?? 0,
                phase: 'failed',
                problem: errorText(error),
                resumed: current?.resumed,
                door,
              }
        )
    )
  }, [])

  const shown = state?.model
  const shownDoor = state?.door ?? 'ollama'
  const retry = useCallback(() => {
    if (shown !== undefined) pull(shown, shownDoor)
  }, [shown, shownDoor, pull])

  const stop = useCallback(() => {
    if (shown === undefined) return
    quietly(shownDoor === 'own' ? ownModelCancel(shown) : localModelCancel(shown))
    setState((current) =>
      current === undefined ? current : { ...current, phase: 'stopped', resumed: false }
    )
  }, [shown, shownDoor])

  // A download this window never asked for, carried on since Sovrium opened again.
  const shownState =
    state !== undefined && state.resumed === undefined && state.model === carriedOn
      ? { ...state, resumed: true }
      : state

  return { state: shownState, pull, retry, stop }
}
