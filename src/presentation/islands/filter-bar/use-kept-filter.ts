/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { drawnForHeaders, drawnSessionMark } from './drawn-session-mark'

/**
 * Keep a signed-in reader's applied conditions in her view state, the way a
 * grid keeps its arrangement: the whole applied set, `PUT` to
 * `/api/view-state/{key}` as soon as it changes, and a `DELETE` on Reset filters.
 *
 * The bar changes its applied set only by discrete acts (a row completed, a
 * value committed, a chip removed, « and / or » picked), so each is saved at
 * once: nothing waits for a burst to end, and nothing is left to send when she
 * leaves. A save already sent outlives the page (`keepalive`), so a reload opens
 * on it once it is answered. Each names the session the page was drawn for, and
 * the server keeps nothing when that is not the caller's: a page left open from
 * a previous reader writes nothing into the next one's account.
 *
 * The page opened on what the server read, so nothing is sent at mount: only a
 * change from what was last stored is. A failed save is not announced: the set
 * stays for the visit, and her next change sends it whole again. A visitor's
 * bar has no key and sends nothing, and nothing is ever written to the
 * browser's storage. Per-reader state, like a grid's arrangement: not a record
 * write, so nothing is announced to the change feed.
 */

/** The address of one key's kept state: the key is one URL-encoded segment. */
const addressOf = (key: string): string => `/api/view-state/${encodeURIComponent(key)}`

/**
 * Send one request to the view-state route, never awaited by the bar; whether it
 * was kept. Its answer is read to its end, so the request is over for the
 * browser too.
 */
const send = (key: string, init: RequestInit): Promise<boolean> =>
  fetch(addressOf(key), { ...init, credentials: 'same-origin', keepalive: true }).then(
    (response) =>
      response.text().then(
        () => response.ok,
        () => response.ok
      ),
    () => false
  )

/**
 * Keep `set` (the applied set, as `setKey` writes it) under `key`; the answer
 * is `forget`, which counts `opening` as what is stored now and forgets the key
 * (Reset filters).
 */
export function useKeptFilter(key: string | undefined, set: string): (opening: string) => void {
  // What is stored now: the set the bar opened on, then each one sent.
  const stored = useRef<string | undefined>(set)
  // The session the page was drawn for, read once as the bar starts.
  const [mark] = useState(drawnSessionMark)

  useEffect(() => {
    if (key === undefined || set === stored.current) return
    stored.current = set
    const body = JSON.stringify({ state: { filter: JSON.parse(set) as unknown } })
    const headers = { 'Content-Type': 'application/json', ...drawnForHeaders(mark) }
    void send(key, { method: 'PUT', headers, body }).then((kept) => {
      // Not kept: the next change sends the whole set again.
      if (!kept && stored.current === set) stored.current = undefined
    })
  }, [key, set, mark])

  return useCallback(
    (opening: string) => {
      stored.current = opening
      if (key !== undefined) void send(key, { method: 'DELETE', headers: drawnForHeaders(mark) })
    },
    [key, mark]
  )
}
