/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from 'react'
import { warnInBrowser } from '../runtime/client-log'

/**
 * An address question's search box: a combobox that suggests addresses as the
 * respondent types, from the operator's geocoder, asked by THIS server
 * (`GET /api/forms/{name}/address-suggestions`), never by the browser.
 *
 * The server draws it only on a page whose form asks for suggestions and whose
 * operator named a geocoder, so this island reads no setting of its own. From
 * the third character, a 300 ms pause asks for at most five addresses, listed
 * under the box; the arrow keys move through them and Enter or a click picks
 * one. A pick fills the question's boxes, which stay editable and are the
 * answer, and keeps the suggestion's coordinates in two hidden parts. A failed
 * lookup says so in a polite status and leaves the boxes to be typed.
 */
export interface AddressSearchIslandProps {
  /** The question's name: its boxes post as `name[street]`, `name[city]`, … */
  readonly name: string
  /** The box's name: « Search for an address ». */
  readonly label: string
  /** Said when the geocoder cannot answer. */
  readonly unavailable: string
}

interface Suggestion {
  readonly label: string
  readonly street?: string
  readonly city?: string
  readonly region?: string
  readonly postalCode?: string
  readonly country?: string
  readonly latitude: number
  readonly longitude: number
}

/** The parts a pick writes: every part but the second line, which no geocoder gives. */
const FILLED_PARTS = ['street', 'city', 'region', 'postalCode', 'country'] as const

const PAUSE_MS = 300

/** Write one part of the question and tell the form's runtime, as typing would. */
const writePart = (form: HTMLFormElement | null, name: string, part: string, value: string) => {
  const input = form?.querySelector<HTMLInputElement>(`[name="${name}[${part}]"]`)
  if (input === null || input === undefined) return
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

/** The suggestions the server answers for `query`, or `undefined` when it could not. */
const lookUp = async (
  formName: string,
  query: string,
  signal: AbortSignal
): Promise<readonly Suggestion[] | undefined> => {
  const lang = document.documentElement.lang.split('-')[0] ?? ''
  const address = `/api/forms/${encodeURIComponent(formName)}/address-suggestions?q=${encodeURIComponent(query)}&lang=${encodeURIComponent(lang)}`
  const response = await fetch(address, { signal, headers: { Accept: 'application/json' } })
  if (response.status === 400) return []
  if (!response.ok) return undefined
  const body = (await response.json()) as { readonly suggestions?: readonly Suggestion[] }
  return body.suggestions ?? []
}

/** The suggestions for what is typed, asked after a pause, and the status a failed lookup says. */
function useAddressLookup(
  root: React.RefObject<HTMLDivElement | null>,
  query: string,
  unavailable: string
) {
  const [suggestions, setSuggestions] = useState<readonly Suggestion[]>([])
  const [status, setStatus] = useState('')
  useEffect(() => {
    const formName = root.current?.closest('form')?.getAttribute('data-form-name') ?? ''
    if (query.trim().length < 3 || formName === '') {
      setSuggestions([])
      return undefined
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      lookUp(formName, query, controller.signal)
        .then((found) => {
          setStatus(found === undefined ? unavailable : '')
          setSuggestions(found ?? [])
        })
        .catch((error: unknown) => {
          // A lookup replaced by the next keystroke is no failure.
          if (controller.signal.aborted) return
          warnInBrowser('address-search', 'lookup failed', error)
          setStatus(unavailable)
        })
    }, PAUSE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [root, query, unavailable])
  return { suggestions, setSuggestions, status }
}

/** The listbox of suggestions under the box, the active one marked. */
function SuggestionList({
  id,
  label,
  suggestions,
  active,
  onPick,
}: {
  readonly id: string
  readonly label: string
  readonly suggestions: readonly Suggestion[]
  readonly active: number
  readonly onPick: (suggestion: Suggestion) => void
}): ReactElement {
  return (
    <ul
      id={`${id}-list`}
      role="listbox"
      aria-label={label}
      className="bg-popover text-popover-foreground absolute top-full z-50 mt-1 w-full rounded-lg border p-1 shadow-md"
    >
      {suggestions.map((suggestion, index) => (
        <li
          key={`${suggestion.label}-${String(index)}`}
          id={`${id}-${index}`}
          role="option"
          aria-selected={index === active}
          className="aria-selected:bg-muted cursor-pointer rounded-md px-2 py-1.5 text-sm"
          onMouseDown={(event) => {
            event.preventDefault()
            onPick(suggestion)
          }}
        >
          {suggestion.label}
        </li>
      ))}
    </ul>
  )
}

/** The combobox itself, its list and its active suggestion named for assistive technology. */
function SearchBox({
  id,
  open,
  active,
  query,
  setQuery,
  onKeyDown,
}: {
  readonly id: string
  readonly open: boolean
  readonly active: number
  readonly query: string
  readonly setQuery: (query: string) => void
  readonly onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void
}): ReactElement {
  return (
    <input
      id={`${id}-box`}
      type="search"
      role="combobox"
      autoComplete="off"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={`${id}-list`}
      {...(open && active >= 0 ? { 'aria-activedescendant': `${id}-${active}` } : {})}
      value={query}
      onChange={(event) => setQuery(event.target.value)}
      onKeyDown={onKeyDown}
    />
  )
}

/** The next active suggestion for an arrow key, wrapping at both ends. */
const stepped = (current: number, key: string, count: number): number =>
  (current + (key === 'ArrowDown' ? 1 : -1) + count) % count

export default function AddressSearchIsland({
  name,
  label,
  unavailable,
}: AddressSearchIslandProps): ReactElement {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(-1)
  const { suggestions, setSuggestions, status } = useAddressLookup(root, query, unavailable)
  useEffect(() => setActive(-1), [suggestions])

  const pick = useCallback(
    (suggestion: Suggestion) => {
      const form = root.current?.closest('form') ?? null
      FILLED_PARTS.forEach((part) => writePart(form, name, part, suggestion[part] ?? ''))
      writePart(form, name, 'latitude', String(suggestion.latitude))
      writePart(form, name, 'longitude', String(suggestion.longitude))
      setSuggestions([])
    },
    [name, setSuggestions]
  )

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length === 0) return
    const chosen = suggestions[active]
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((current) => stepped(current, event.key, suggestions.length))
    } else if (event.key === 'Enter' && chosen !== undefined) {
      event.preventDefault()
      pick(chosen)
    } else if (event.key === 'Escape') setSuggestions([])
  }

  const open = suggestions.length > 0
  return (
    <div
      ref={root}
      className="relative flex flex-col gap-1.5"
    >
      <label
        htmlFor={`${id}-box`}
        className="text-sm"
      >
        {label}
      </label>
      <SearchBox {...{ id, open, active, query, setQuery, onKeyDown }} />
      {open && <SuggestionList {...{ id, label, suggestions, active, onPick: pick }} />}
      <p
        role="status"
        className="text-muted-foreground text-sm empty:hidden"
      >
        {status}
      </p>
    </div>
  )
}
