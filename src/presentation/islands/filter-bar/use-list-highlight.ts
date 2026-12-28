/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState, type KeyboardEvent } from 'react'

/** The option a key moves the highlight to, or `undefined` for a key that moves none. */
const movedHighlight = (key: string, at: number, count: number): number | undefined => {
  if (count === 0) return undefined
  if (key === 'ArrowDown') return Math.min(at + 1, count - 1)
  if (key === 'ArrowUp') return Math.max(at - 1, 0)
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return undefined
}

/**
 * The option the keyboard reached in a list under a search that keeps the
 * focus: the arrow, Home and End keys move it, Enter picks it.
 */
export function useListHighlight(
  candidates: readonly { readonly value: string }[],
  take: (id: string) => void
) {
  const [highlight, setHighlight] = useState(-1)
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const moved = movedHighlight(event.key, highlight, candidates.length)
    if (moved !== undefined) {
      event.preventDefault()
      setHighlight(moved)
      return
    }
    if (event.key !== 'Enter') return
    // Enter picks; it never sends the form around the sheet.
    event.preventDefault()
    const chosen = candidates[highlight]
    if (chosen !== undefined) take(chosen.value)
  }
  const reset = useCallback(() => setHighlight(-1), [])
  return { highlight, reset, onKeyDown }
}
