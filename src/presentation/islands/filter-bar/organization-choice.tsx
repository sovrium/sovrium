/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  FILTER_BAR_ORGANIZATION_ANCHOR_CLASSES,
  FILTER_BAR_ORGANIZATION_CLASSES,
  FILTER_BAR_ORGANIZATION_LIST_CLASSES,
  FILTER_BAR_ORGANIZATION_PANEL_CLASSES,
} from '@/presentation/design/filter-bar-organization-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { useSharedFilterPublisher } from '../hooks/use-shared-filter-publisher'
import { placementAttributes, useInViewPlacement } from '../parts/in-view-placement'
import type { barPopoverClasses } from './bar-popover'
import type OrganizationListOf from './organization-list'
import type { OrganizationListProps } from './organization-list'
import type { FocusEvent, KeyboardEvent, MouseEvent, ReactElement, RefObject } from 'react'

/**
 * The first control of the bar over a table whose records belong to customers,
 * for staff reading those of every one: which organisation the records are kept
 * to, named on the control. It publishes `organization` on the bar's channel
 * and mirrors it in the page address, whose name the server draws again.
 */

/** The organisation kept: none (`''`), one by its id, or every erased one. */
export interface KeptOrganization {
  readonly id: string
  readonly name: string
}

export type OrganizationWords = Readonly<
  Record<
    'organization' | 'all' | 'nameErased' | 'find' | 'searching' | 'noMatch' | 'failed',
    string
  >
>

/** What the server stamps on the bar, in the page language. */
export interface OrganizationFilter {
  readonly kept?: KeptOrganization
  readonly words: OrganizationWords
}

let listChunk: Promise<typeof OrganizationListOf> | undefined
const loadList = (): Promise<typeof OrganizationListOf> => {
  listChunk ??= import('./organization-list').then((chunk) => chunk.default)
  return listChunk
}

/**
 * The list once its chunk has loaded, and `warm`, which asks for it: on
 * pointing at or focusing the control, and on opening it, never at mount.
 */
function useList(): {
  readonly List: typeof OrganizationListOf | undefined
  readonly warm: () => void
} {
  const [List, setList] = useState<typeof OrganizationListOf | undefined>(undefined)
  const warm = useCallback(() => void loadList().then((loaded) => setList(() => loaded)), [])
  return { List, warm }
}

/** A press on an option keeps the focus in the search. */
const keepFocus = (event: MouseEvent<HTMLDivElement>): void => {
  if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
}

/** The search box and, once its chunk has loaded, the list it searches. */
function OrganizationPanel({
  List,
  base,
  kept,
  words,
  className,
  onPick,
}: Pick<OrganizationListProps, 'kept' | 'words' | 'onPick'> & {
  readonly List: typeof OrganizationListOf | undefined
  readonly base: string
  readonly className: string
}): ReactElement {
  const panel = useRef<HTMLDivElement>(null)
  const listId = `${base}-list`
  const listens = useRef<Parameters<OrganizationListProps['listen']>[0]>(undefined)
  const listen = useCallback<OrganizationListProps['listen']>((onKeyDown) => {
    listens.current = onKeyDown
  }, [])
  const [term, setTerm] = useState('')
  const [reached, onReached] = useState<string | undefined>(undefined)
  const [drawn, setDrawn] = useState(0)
  const onDrawn = useCallback(() => setDrawn((count) => count + 1), [])
  const placement = useInViewPlacement(panel, drawn)
  return (
    <div
      ref={panel}
      {...placementAttributes(placement)}
      id={`${base}-popup`}
      role="dialog"
      aria-label={words.organization}
      data-slot="popover-content"
      data-open=""
      className={className}
      onMouseDown={keepFocus}
    >
      <input
        type="text"
        role="combobox"
        aria-label={words.find}
        aria-expanded={true}
        aria-autocomplete="list"
        aria-controls={listId}
        aria-activedescendant={reached}
        autoComplete="off"
        placeholder={words.find}
        // The panel opens to be searched at once.
        autoFocus
        value={term}
        onChange={(event) => setTerm(event.target.value)}
        onKeyDown={(event) => listens.current?.(event)}
        className={computeInputDefaultClasses()}
      />
      <div className={FILTER_BAR_ORGANIZATION_LIST_CLASSES}>
        {List !== undefined && (
          <List {...{ term, kept, words, listId, onPick, listen, onDrawn, onReached }} />
        )}
      </div>
    </div>
  )
}

/** Open or closed: Escape and a pick give the focus back, a press or a move elsewhere does not. */
function useOpening(frame: RefObject<HTMLDivElement | null>) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  const dismiss = useCallback(() => {
    setOpen(false)
    trigger.current?.focus()
  }, [])
  useEffect(() => {
    if (!open) return undefined
    const onPress = (event: PointerEvent): void => {
      if (!frame.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('pointerdown', onPress)
    return () => document.removeEventListener('pointerdown', onPress)
  }, [frame, open, close])
  return {
    open,
    trigger,
    dismiss,
    toggle: () => setOpen((was) => !was),
    onKeyDown: (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !open) return
      event.preventDefault()
      event.stopPropagation()
      dismiss()
    },
    onBlur: (event: FocusEvent): void => {
      if (event.relatedTarget && !frame.current?.contains(event.relatedTarget)) close()
    },
  }
}

/** lucide's `chevron-down`, the glyph of the choice of an organisation. */
function ChevronGlyph(): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-muted-foreground"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

/** The control: what it chooses, then what it keeps, and the chunk it warms before it opens. */
function OrganizationTrigger({
  trigger,
  base,
  open,
  shown,
  label,
  className,
  onToggle,
  onWarm,
}: {
  readonly trigger: RefObject<HTMLButtonElement | null>
  readonly base: string
  readonly open: boolean
  readonly shown: string
  readonly label: string
  readonly className: string
  readonly onToggle: () => void
  readonly onWarm: () => void
}): ReactElement {
  return (
    <>
      <span
        id={`${base}-name`}
        hidden
      >
        {label}
      </span>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={`${base}-popup`}
        aria-labelledby={`${base}-name ${base}-shown`}
        onClick={onToggle}
        onPointerEnter={onWarm}
        onFocus={onWarm}
        data-slot="button"
        data-variant="outline"
        data-icon="inline-end"
        className={className}
      >
        <span
          id={`${base}-shown`}
          className="mr-auto truncate"
        >
          {shown}
        </span>
        <ChevronGlyph />
      </button>
    </>
  )
}

export default function OrganizationChoice({
  filter,
  bindTo,
  buttonClasses,
  popoverClasses,
}: {
  readonly filter: OrganizationFilter
  readonly bindTo: string
  /** The bar's button classes, resolved by the server. */
  readonly buttonClasses: string
  /** The bar's popover at a width, handed over: importing it here would split it from the bar. */
  readonly popoverClasses: typeof barPopoverClasses
}): ReactElement {
  const { words } = filter
  const [kept, setKept] = useState(filter.kept ?? { id: '', name: words.all })
  const publish = useSharedFilterPublisher({ bindTo, param: 'organization', url: true })
  const { List, warm } = useList()
  const frame = useRef<HTMLDivElement>(null)
  const { open, trigger, dismiss, toggle, onKeyDown, onBlur } = useOpening(frame)
  const base = useId()
  const onPick = useCallback(
    (chosen: KeptOrganization): void => {
      setKept(chosen)
      publish(chosen.id)
      dismiss()
    },
    [publish, dismiss]
  )
  return (
    <div
      ref={frame}
      className={FILTER_BAR_ORGANIZATION_ANCHOR_CLASSES}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      <OrganizationTrigger
        {...{ trigger, base, open }}
        shown={kept.name}
        label={words.organization}
        className={`${buttonClasses} ${FILTER_BAR_ORGANIZATION_CLASSES}`}
        onToggle={toggle}
        onWarm={warm}
      />
      <input
        type="hidden"
        readOnly
        data-publishes-bind-to={bindTo}
        data-publishes-param="organization"
        value={kept.id}
      />
      {open && (
        <OrganizationPanel
          {...{ List, base, words, onPick }}
          kept={kept.id}
          className={popoverClasses(FILTER_BAR_ORGANIZATION_PANEL_CLASSES)}
        />
      )}
    </div>
  )
}
