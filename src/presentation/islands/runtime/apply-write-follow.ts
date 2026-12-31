/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run that answered before it ended is heard by
 * (`apply-write-refresh.ts`): the change feeds of the tables it names.
 */

/** The frames a run's window reads on: the feed's start, and a change of the table. */
const HEARD = new Set(['subscribed', 'change', 'resync'])

/**
 * The most feeds the page holds open to follow runs, all runs together. A
 * person holds a bounded number of feeds across her tabs: following a run
 * never takes them all.
 */
export const MAX_FOLLOWED_TABLES = 3

/** The feeds open now to follow runs. */
let following = 0

/**
 * Hear what a run that answered before it ended writes after its answer, on
 * `tables` in order of importance, for `ms`: `heard` is called with a table
 * each time a change of it arrives, and once as its feed starts (the server
 * keeps nothing, so a change the run made before that is read then). Past {@link MAX_FOLLOWED_TABLES} feeds a
 * table is not followed; those are returned, for the caller to read once at
 * the end.
 */
export function followRun(
  mutationId: string,
  tables: readonly string[],
  heard: (table: string) => void,
  ms: number
): readonly string[] {
  if (typeof EventSource === 'undefined') return []
  const unheard = [...new Set(tables)]
  const followed = unheard.slice(0, Math.max(0, MAX_FOLLOWED_TABLES - following))
  following += followed.length
  followed.forEach((table) => {
    const source = new EventSource(`/api/tables/${encodeURIComponent(table)}/subscribe`)
    source.onmessage = (event: MessageEvent) => {
      try {
        const frame = JSON.parse(String(event.data)) as {
          readonly type?: unknown
          readonly mutationId?: unknown
        }
        // `subscribed`: the feed now hears every change, so what came before it is
        // read. A change the run's id does not mark (a run may write after its
        // request's context closed) is read too, for the window only.
        if (frame.mutationId === mutationId || HEARD.has(String(frame.type))) heard(table)
      } catch {
        // A frame that is not JSON carries no change of the run.
      }
    }
    setTimeout(() => {
      source.close()
      following -= 1
    }, ms)
  })
  return unheard.slice(followed.length)
}
