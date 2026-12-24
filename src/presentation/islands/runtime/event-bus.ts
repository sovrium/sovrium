/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Typed cross-island event bus.
 *
 * Sovrium's client-side islands are independent React.lazy() bundles that
 * never share a state-management library (no Redux, no Zustand). When one
 * island needs to notify another that a runtime event happened — a CRUD
 * mutation succeeded, a drawer should open with a specific record — the
 * messenger of last resort is a browser-native `CustomEvent` dispatched on
 * `document`.
 *
 * Until now, those events were created and listened to inline:
 *
 *   document.dispatchEvent(new CustomEvent('sovrium:crud-success', { detail: {...} }))
 *   document.addEventListener('sovrium:crud-success', (e) => ...)
 *
 * That works but loses type safety: nothing prevents two call-sites from
 * shipping payloads with different shapes under the same event name, and
 * the listener side has to cast `event.detail` by hand. After the first two
 * events landed organically in Phase 5 (`sovrium:crud-success`,
 * `sovrium:open-drawer`), this module introduces a typed wrapper before more
 * events accumulate.
 *
 *.
 */

/**
 * The closed enum of all cross-island event names. Adding a new event is a
 * one-line addition here plus a matching entry in {@link SovriumEventPayloads}.
 */
export type SovriumEventName =
  | 'sovrium:crud-success'
  | 'sovrium:fill'
  | 'sovrium:navigated'
  | 'sovrium:open-drawer'
  | 'sovrium:opening-list'
  | 'sovrium:opening-list-change'
  | 'sovrium:opening-list-request'
  | 'sovrium:page-connection'
  | 'sovrium:refetch'
  | 'sovrium:row-event'
  | 'sovrium:seek'
  | 'sovrium:session-ended'

/**
 * Payload shape for `sovrium:crud-success`. Fired by `crud-form-island` after
 * a successful create / update / delete against a bound table.
 *
 * It is an ALIAS of the page's write entry point, `applyWrite`
 * (`apply-write.ts`, installed by `planned-query.ts`): every element that
 * declared it reads `table` is refreshed from it, once. New writes do not
 * dispatch it; they end in `beginWrite` / `applyWrite` themselves. Drawer
 * islands still listen to close themselves.
 */
export interface CrudSuccessDetail {
  /** The table written; none when the receipt says what was written. */
  readonly table?: string
  readonly operation?: 'create' | 'update' | 'delete'
  readonly recordId?: string
  /**
   * `false` when the form asked to stay open (`onSuccess.close: false`): a
   * drawer that closes itself on a write keeps open for this one.
   */
  readonly close?: boolean
  /**
   * A write whose answer the element read itself (a page action, a
   * questionnaire): the receipt its answer carried (`X-Sovrium-Wrote`) and the
   * mutation id it was sent with, if any, so the page applies it as its own
   * write, a run still going included.
   */
  readonly mutationId?: string
  readonly receipt?: string
}

/**
 * Payload shape for `sovrium:navigated`. Fired by a content swapper AFTER it
 * has updated `window.location`, to tell the mounted chrome — a persistent
 * sidebar above all — that the reader is now somewhere else.
 *
 * The `path` is informational: a listener re-deriving "where am I" reads
 * `window.location` itself, since the contract's own precondition is that the
 * location is already correct when this fires, and a second source of truth
 * could only ever disagree with the address bar.
 */
export interface NavigatedDetail {
  readonly path: string
}

/**
 * Payload shape for `sovrium:open-drawer`. Fired by `table` body when a
 * row click resolves to an `action: 'openSheet'` action (PG-04 quick-edit
 * pattern). The drawer island whose `id` matches `detail.id` opens and
 * populates its form fields from `detail.record`.
 */
export interface OpenDrawerDetail {
  readonly id: string
  readonly record: Record<string, unknown>
  /**
   * The table the record belongs to, when the dispatcher knows it. A drawer
   * binds the record only to the update forms of THIS table: two tables number
   * their rows independently, so a contact's id handed to a form editing notes
   * names an unrelated note. Absent, every update form is bound, as before.
   */
  readonly table?: string
  /**
   * The ids of the list the record was opened from, in its order and filter —
   * what a drawer's Previous / Next steps through (`drawer.navigation`).
   */
  readonly siblings?: readonly string[]
  /** How many rows of the whole list come before `siblings` — the page's start. */
  readonly offset?: number
  /** How many rows the whole list holds, when the dispatcher knows it. */
  readonly total?: number
}

/**
 * Payload shape for `sovrium:opening-list`: the list a click on the row of
 * `record` would hand drawer `id`, announced by a grid that opens that drawer
 * and shows the record the address names (`?record=`), so a drawer opened from
 * its address steps through it as if the row had been clicked. `rank` is the
 * grid's place in the page: the first grid showing the record wins.
 */
export interface OpeningListDetail {
  readonly id: string
  readonly record: string
  readonly siblings: readonly string[]
  readonly offset?: number
  readonly total?: number
  readonly rank: number
}

/**
 * Payload shape for `sovrium:opening-list-change`: a grid that opens drawer
 * `id` drew other rows (someone's change reached it through the page's
 * connection, or its own read), so a drawer walking the list it handed
 * (`before`) walks `siblings` now. The rows are the ones the grid already
 * holds: nothing is read for it.
 */
export interface OpeningListChangeDetail {
  readonly id: string
  readonly before: readonly string[]
  readonly siblings: readonly string[]
  readonly offset?: number
  readonly total?: number
}

/**
 * Payload shape for `sovrium:opening-list-request`: drawer `id` opened from
 * its address on `record` and asks the grids that open it for their list.
 */
export interface OpeningListRequestDetail {
  readonly id: string
  readonly record: string
}

/**
 * Payload shape for `sovrium:fill`. Fired by an island whose row click or drop
 * hook resolves to a `fill` action (a list item, a board drop), with `value`
 * already resolved against that record. The always-loaded client runtime
 * (`fill-runtime.ts`) writes it into the control `target` / `field` names.
 */
export interface FillDetail {
  readonly target: string
  readonly field?: string
  readonly value: string
  readonly mode?: 'replace' | 'append'
}

/**
 * Payload shape for `sovrium:refetch`. Fired by an engine write whose answer
 * says nothing of what it changed (an account form, a passkey, a linked
 * account), naming the component to read again by its `props.id` or its
 * endpoint. The grid whose `searchSourceId` or endpoint matches `detail.id`
 * re-queries, and so does a kpi, chart, kanban or list whose island host
 * carries that id (`useLiveRefresh`).
 */
export interface RefetchDetail {
  readonly id: string
}

/**
 * Payload shape for `sovrium:seek`. Fired by an island whose row or card click
 * resolves to a `seek` action (a list item, a table row, a card), with `time`
 * already resolved against that record. The always-loaded client runtime
 * (`seek-runtime.ts`) moves the `video` or `audio` player `target` names.
 */
export interface SeekDetail {
  readonly target: string
  readonly time: number
  readonly play?: boolean
}

/**
 * A read answered 401: the reader's session ended while the page stayed open.
 * `path` is where they were, so whatever answers it (the console shell sends
 * them to sign in) can bring them back there.
 */
export interface SessionEndedDetail {
  readonly path: string
}

/**
 * Type-level map from event name to payload type. Keep alphabetised with
 * {@link SovriumEventName}.
 */
export interface SovriumEventPayloads {
  readonly 'sovrium:crud-success': CrudSuccessDetail
  readonly 'sovrium:fill': FillDetail
  readonly 'sovrium:navigated': NavigatedDetail
  readonly 'sovrium:open-drawer': OpenDrawerDetail
  readonly 'sovrium:opening-list': OpeningListDetail
  readonly 'sovrium:opening-list-change': OpeningListChangeDetail
  readonly 'sovrium:opening-list-request': OpeningListRequestDetail
  /**
   * The page's app connection changed state; the state is on the root
   * element's `data-page-connection`. Raised by the inline connection script
   * (`render/scripts/app-connection-script.ts`).
   */
  readonly 'sovrium:page-connection': { readonly status?: unknown }
  readonly 'sovrium:refetch': RefetchDetail
  /**
   * A frame of the page's app connection someone else's change rode in on
   * (a record change or removal, a table's `resync`, a comment change), or
   * `{ type: 'reconnect' }` once it opened again after a drop. Raised by the
   * inline connection script (`render/scripts/app-connection-script.ts`).
   */
  readonly 'sovrium:row-event': { readonly type?: unknown }
  readonly 'sovrium:seek': SeekDetail
  readonly 'sovrium:session-ended': SessionEndedDetail
}

/**
 * Dispatch a typed cross-island event on `document`.
 *
 * The compiler enforces that `detail` matches the payload shape registered
 * for `name` in {@link SovriumEventPayloads}.
 *
 * @example
 *   dispatch('sovrium:crud-success', {
 *     table: 'projects',
 *     operation: 'update',
 *     recordId: '42',
 *   })
 */
export function dispatch<T extends SovriumEventName>(
  name: T,
  detail: SovriumEventPayloads[T]
): void {
  if (typeof document === 'undefined') return
  document.dispatchEvent(new CustomEvent(name, { detail }))
}

/**
 * Subscribe to a typed cross-island event on `document`. Returns an
 * unsubscribe function — callers MUST call it on unmount to prevent leaks.
 *
 * The handler receives the narrowed payload type for `name`, so no casts are
 * needed at the consumer site.
 *
 * @example
 *   useEffect(() => subscribe('sovrium:crud-success', (detail) => {
 *     if (detail.table !== targetTable) return
 *     handleRefresh()
 *   }), [targetTable, handleRefresh])
 */
export function subscribe<T extends SovriumEventName>(
  name: T,
  handler: (detail: SovriumEventPayloads[T]) => void
): () => void {
  if (typeof document === 'undefined') return () => undefined
  const listener = (event: Event): void => {
    const { detail } = event as CustomEvent<SovriumEventPayloads[T]>
    handler(detail)
  }
  document.addEventListener(name, listener)
  return () => document.removeEventListener(name, listener)
}
