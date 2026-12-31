/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Query-binding helpers for the `search-list` island.
 *
 * Two query sources feed the same applied-query state:
 *
 * 1. **Bound** — `dataSource.bindTo` names the channel a `search-input` publishes on (`publishes: { bindTo, param: q }`).
 *    That input is static SSR markup which publishes its value via DOM `input`
 *    events. The per-publisher query control (`minQueryLength`) is declared on
 *    the `search-input` schema and stamped by its renderer onto the inner
 *    `<input>` as `data-search-min-length`; {@link readSearchInputConfig} reads
 *    it back off the DOM at bind time. Keeping the attribute name behind that
 *    ONE function means a second subscriber can reuse the contract without
 *    re-deriving it.
 *
 * 2. **Unbound** — the island renders its own `SearchBox`.
 *    {@link useUnboundQuery} owns that path.
 *
 * Both paths share {@link useDebouncedDispatch} and the engine's pause
 * ({@link DEFAULT_SEARCH_DEBOUNCE_MS}), so "debounced" means the same thing on
 * either side of the split. A paste or Enter applies at once, synchronously
 * with no timer at all, so a finished term is never deferred by a macrotask
 * tick.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { DEFAULT_SEARCH_DEBOUNCE_MS } from '../runtime/search-input-defaults'
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'

/** Per-publisher query controls, as declared on a `search-input` component. */
export interface SearchInputConfig {
  readonly minQueryLength: number
}

/** An absent attribute means the documented default: no minimum. */
const DEFAULT_CONFIG: SearchInputConfig = { minQueryLength: 0 }

function parseNonNegativeInt(raw: string | null): number {
  if (raw === null) return 0
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/**
 * Reads a publisher `search-input`'s query controls off its DOM attributes.
 *
 * The single place that knows the attribute name. An absent attribute means
 * the author never declared the field, so the reader supplies the default —
 * the renderer deliberately emits nothing rather than a phantom fallback.
 */
export function readSearchInputConfig(input: Element | null | undefined): SearchInputConfig {
  if (!input) return DEFAULT_CONFIG
  return {
    minQueryLength: parseNonNegativeInt(input.getAttribute('data-search-min-length')),
  }
}

/**
 * Gates a raw query against the publisher's minimum length.
 *
 * Below the minimum the applied query collapses to `''` — the subscriber's
 * unfiltered baseline. An already-empty query is never gated: clearing the box
 * must always restore the baseline rather than freeze the last applied filter.
 */
export function applyMinQueryLength(value: string, minQueryLength: number): string {
  return value.length > 0 && value.length < minQueryLength ? '' : value
}

/**
 * Resolves the input of the search box publishing on the `bindTo` channel. The
 * channel is compared in JS rather than interpolated into a selector: it is
 * author-supplied, and a name like `a"]` would build a broken selector.
 */
export function resolveBoundInput(bindTo: string): HTMLInputElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLInputElement>('input[data-publishes-bind-to]')
  ).find((input) => input.getAttribute('data-publishes-bind-to') === bindTo)
}

interface DebouncedDispatch {
  /** Runs `run` after `delayMs`, superseding any pending call. `0` runs now. */
  readonly dispatch: (delayMs: number, run: () => void) => void
  readonly cancel: () => void
}

/**
 * Encapsulates the debounce timer ref so callers never pass refs around.
 * Mirrors `useDebounce` in `use-page-search.ts`, with the delay
 * supplied per call rather than at hook setup: the bound path only learns it
 * once the publisher is resolved, so a setup-time delay would fit neither
 * caller.
 */
function useDebouncedDispatch(): DebouncedDispatch {
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const cancel = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = undefined
  }, [])

  const dispatch = useCallback(
    (delayMs: number, run: () => void) => {
      cancel()
      if (delayMs <= 0) {
        run()
        return
      }
      timerRef.current = setTimeout(run, delayMs)
    },
    [cancel]
  )

  useEffect(() => cancel, [cancel])
  return { dispatch, cancel }
}

/**
 * Subscribes to an external `search-input`'s value when `bindTo` is set,
 * applying the engine's pause and that publisher's minimum-length gate.
 *
 * The config is read once at bind time: the attributes are static SSR markup,
 * so re-reading them per keystroke would buy nothing.
 */
export function useBoundQuery(bindTo: string | undefined, setQuery: (value: string) => void): void {
  const { dispatch, cancel } = useDebouncedDispatch()

  useEffect(() => {
    if (!bindTo) return undefined
    const input = resolveBoundInput(bindTo)
    if (!input) return undefined

    const { minQueryLength } = readSearchInputConfig(input)
    // A paste, a drop and Enter end a term: none of them waits.
    const onEvent = (e: Event) => {
      const finished =
        e instanceof KeyboardEvent
          ? e.key === 'Enter'
          : e instanceof InputEvent && e.inputType.startsWith('insertFrom')
      if (e instanceof KeyboardEvent && !finished) return
      const gated = applyMinQueryLength(input.value, minQueryLength)
      dispatch(finished ? 0 : DEFAULT_SEARCH_DEBOUNCE_MS, () => setQuery(gated))
    }

    input.addEventListener('input', onEvent)
    input.addEventListener('keydown', onEvent)
    return () => {
      cancel()
      input.removeEventListener('input', onEvent)
      input.removeEventListener('keydown', onEvent)
    }
  }, [bindTo, setQuery, dispatch, cancel])
}

/** Wiring for the island's own `SearchBox`: the typed value and its handlers. */
export interface UnboundQuery {
  /** What the user typed. Feeds the controlled `<input>` with no delay. */
  readonly value: string
  readonly onChange: (e: ChangeEvent<HTMLInputElement>) => void
  /** Enter applies what was typed at once. */
  readonly onKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void
  /** Take `typed` as typed and applied at once: what was typed before the box was live. */
  readonly adopt: (typed: string) => void
}

/** A paste or a drop ends a term, as Enter does: none of them waits. */
const endsTerm = (e: ChangeEvent<HTMLInputElement>): boolean => {
  const native = e.nativeEvent
  return native instanceof InputEvent && native.inputType.startsWith('insertFrom')
}

/**
 * Drives the island's own `SearchBox`, delaying only the APPLIED query by the
 * engine's pause ({@link DEFAULT_SEARCH_DEBOUNCE_MS}) after the last keystroke,
 * as a `search-input` publisher does; Enter and a paste
 * apply at once.
 *
 * The typed value and the applied one are separate state on purpose: the box
 * must echo every keystroke immediately, while `filterRecords` should only see
 * the query once typing pauses. `SearchToolbar` in the data-table island makes
 * the same split for the same reason.
 *
 * There is deliberately no `minQueryLength` counterpart: that control is
 * declared on `search-input`, so an unbound box has no minimum to enforce.
 */
export function useUnboundQuery(setQuery: (value: string) => void): UnboundQuery {
  const { dispatch } = useDebouncedDispatch()
  const [value, setValue] = useState('')

  const onChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const typed = e.target.value
      setValue(typed)
      dispatch(endsTerm(e) ? 0 : DEFAULT_SEARCH_DEBOUNCE_MS, () => setQuery(typed))
    },
    [dispatch, setQuery]
  )

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLInputElement>) => {
      if (e.key !== 'Enter') return
      const typed = e.currentTarget.value
      dispatch(0, () => setQuery(typed))
    },
    [dispatch, setQuery]
  )

  const adopt = useCallback(
    (typed: string) => {
      setValue(typed)
      dispatch(0, () => setQuery(typed))
    },
    [dispatch, setQuery]
  )

  return { value, onChange, onKeyDown, adopt }
}
