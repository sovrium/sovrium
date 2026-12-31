/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { askChecks, type CheckAnswer, type CheckRequest } from './import-check'

/** What the check step shows: the server working, or its answers. */
export type ShownCheck = 'checking' | readonly CheckAnswer[]

interface CurrentCheck {
  readonly request: CheckRequest
  readonly controller: AbortController
  readonly answers: Promise<readonly CheckAnswer[]>
}

const sameRequest = (a: CheckRequest, b: CheckRequest): boolean =>
  a.rows === b.rows && a.strategy === b.strategy && a.uniqueField === b.uniqueField

/**
 * The check of the file the dialog holds. Asking twice for the same thing
 * answers once: pressing Import waits for the check the step already asked
 * for. Asking for something else stops the check before it, as closing does.
 */
export function useImportCheck() {
  const [shown, setShown] = useState<ShownCheck>('checking')
  const current = useRef<CurrentCheck | undefined>(undefined)

  const stop = useCallback(() => {
    current.current?.controller.abort()
    current.current = undefined
  }, [])

  const ask = useCallback(
    (request: CheckRequest): Promise<readonly CheckAnswer[]> => {
      if (current.current !== undefined && sameRequest(current.current.request, request)) {
        return current.current.answers
      }
      stop()
      const controller = new AbortController()
      const answers = askChecks(request, controller.signal)
      const asked: CurrentCheck = { request, controller, answers }
      current.current = asked
      setShown('checking')
      void answers.then((all) => {
        if (current.current !== asked) return
        setShown(all)
        // A server that did not answer is asked again when Import is pressed.
        if (all.includes(undefined)) current.current = undefined
      })
      return answers
    },
    [stop]
  )

  useEffect(() => stop, [stop])

  return { shown, ask, stop }
}
