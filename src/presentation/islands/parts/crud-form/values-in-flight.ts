/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values a form or a record sheet is still waiting for. A file chosen in a
 * drop zone is sent to its bucket first, and a related record typed in a link's
 * picker is created first: only the key that comes back is the field's value,
 * and a Save pressed before it would send the field without it. So Save waits:
 * it is held while any such value is in flight ({@link useValuesInFlight}), and
 * the field reports each one ({@link trackValue}).
 */

import { useSyncExternalStore } from 'react'

let inFlight = 0
const listeners = new Set<() => void>()

const notify = (): void => listeners.forEach((listener) => listener())

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Count `work` as a value in flight until it settles. */
export async function trackValue<T>(work: Promise<T>): Promise<T> {
  inFlight += 1
  notify()
  try {
    return await work
  } finally {
    inFlight -= 1
    notify()
  }
}

/** Whether a field's value is still on its way. */
export const useValuesInFlight = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => inFlight > 0,
    () => false
  )
