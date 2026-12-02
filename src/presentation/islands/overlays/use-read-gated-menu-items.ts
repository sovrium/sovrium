/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useMemo, useState } from 'react'
import type { MenuItem, MenuReadGate as Gate } from './menu-item-types'

/** One data component's latest read, as `runtime/read-state.ts` announces it. */
interface Announced {
  readonly id?: string
  readonly channel?: string
  readonly state: string
}

// The names `runtime/read-state.ts` dispatches under, repeated rather than
// imported so a menu never pulls the data islands' runtime into its closure.
const READ_STATES_EVENT = 'sovrium:read-states'
const READ_STATES_REQUEST = 'sovrium:read-states-request'

/** The state a gate follows, combined as `combineReadStates` does: `loading` before any. */
function sourceState(gate: Gate, announced: readonly Announced[]): string {
  const states = announced
    .filter((entry) =>
      gate.component === undefined ? entry.channel === gate.channel : entry.id === gate.component
    )
    .map((entry) => entry.state)
  if (states.includes('failed')) return 'failed'
  if (states.length === 0 || states.includes('loading')) return 'loading'
  return states.includes('nonEmpty') ? 'nonEmpty' : 'empty'
}

const holds = (gate: Gate | undefined, announced: readonly Announced[]): boolean =>
  gate !== undefined &&
  (typeof gate.state === 'string' ? [gate.state] : gate.state).includes(
    sourceState(gate, announced)
  )

/** The states announced so far, followed live while the menu carries a gated row. */
function useAnnouncedReads(gated: boolean): readonly Announced[] {
  const [announced, setAnnounced] = useState<readonly Announced[]>([])
  useEffect(() => {
    if (!gated) return undefined
    const listen = (event: Event) =>
      setAnnounced((event as CustomEvent<readonly Announced[]>).detail)
    document.addEventListener(READ_STATES_EVENT, listen)
    document.dispatchEvent(new Event(READ_STATES_REQUEST))
    return () => document.removeEventListener(READ_STATES_EVENT, listen)
  }, [gated])
  return announced
}

/**
 * A menu's rows as the page's reads leave them (`hiddenWhenRead`,
 * `disabledWhenRead` on a `dropdown-menu` row, as on a button): a row whose
 * hidden gate holds is left out, one whose disabled gate holds stays in place
 * and cannot be chosen.
 *
 * `undefined` when the gates leave nothing to choose — every row that could be
 * chosen hidden — so the menu draws no trigger that would open on nothing. A
 * menu whose rows carry no gate is returned as it came.
 */
export function useReadGatedMenuItems(items: readonly MenuItem[]): readonly MenuItem[] | undefined {
  const gated = items.some(
    (item) => item.hiddenWhenRead !== undefined || item.disabledWhenRead !== undefined
  )
  const announced = useAnnouncedReads(gated)
  return useMemo(() => {
    if (!gated) return items
    const shown = items
      .filter((item) => !holds(item.hiddenWhenRead, announced))
      .map((item) => (holds(item.disabledWhenRead, announced) ? { ...item, disabled: true } : item))
    return shown.some((item) => item.separator !== true && item.heading !== true)
      ? shown
      : undefined
  }, [gated, items, announced])
}
