/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sovrium's own update, as this window knows it: what the native side says,
 * read once and then replaced whole each time it says something new. Every
 * window hears the same, so Later in one puts the message off in all of them.
 *
 * Nothing is decided here: no version is compared, no notice is read, and no
 * check is made on opening a window. The native side checks once a day, for
 * the whole application (ADR-036 A6).
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  onUpdateChanged,
  quietly,
  updateCancel,
  updateCheck,
  updateInstall,
  updateLater,
  updateRead,
} from './ipc'
import type { UpdateAnswer, UpdateView } from './model'
import type { UpdateActions } from './panel/update-message'

export interface SovriumUpdate {
  readonly view: UpdateView | undefined
  readonly actions: UpdateActions
  /** The check asked for in Settings: under way, or what the last one came to. */
  readonly check: { readonly running: boolean; readonly answer: UpdateAnswer | undefined }
  readonly onCheck: () => void
  /** Settings opens on no answer: the last one may have aged. */
  readonly forgetAnswer: () => void
}

const NOT_ASKED = { running: false, answer: undefined } as const

export const useUpdate = (): SovriumUpdate => {
  const [view, setView] = useState<UpdateView | undefined>(undefined)
  const [check, setCheck] = useState<SovriumUpdate['check']>(NOT_ASKED)

  useEffect(() => {
    // What is heard wins over the first read, which may land after it.
    let heard = false
    const stop = onUpdateChanged((next) => {
      heard = true
      setView(next)
    })
    void updateRead().then(
      (read) => {
        if (!heard) setView(read)
      },
      () => undefined
    )
    return stop
  }, [])

  const onCheck = useCallback(() => {
    setCheck({ running: true, answer: undefined })
    void updateCheck().then(
      (answer) => setCheck({ running: false, answer }),
      () => setCheck({ running: false, answer: 'not-checked' })
    )
  }, [])
  const forgetAnswer = useCallback(() => setCheck((last) => (last.running ? last : NOT_ASKED)), [])

  const actions = useMemo<UpdateActions>(
    () => ({
      onInstall: () => quietly(updateInstall()),
      onLater: (security) => quietly(updateLater(security)),
      onCancel: () => quietly(updateCancel()),
    }),
    []
  )
  return { view, actions, check, onCheck, forgetAnswer }
}
