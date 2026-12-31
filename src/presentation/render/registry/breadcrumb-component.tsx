/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Fragment, type ReactElement, type ReactNode } from 'react'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  BREADCRUMB_CLASSES,
  BREADCRUMB_CURRENT_ITEM_CLASSES,
  BREADCRUMB_ITEM_CLASSES,
  BREADCRUMB_LINK_CLASSES,
  BREADCRUMB_LIST_CLASSES,
  BREADCRUMB_PAGE_CLASSES,
  BREADCRUMB_PHONE_HIDDEN_CLASSES,
  BREADCRUMB_PHONE_ONLY_CLASSES,
  BREADCRUMB_SEPARATOR_CLASSES,
} from '../../design/breadcrumb-default-classes'
import { resolveClasses } from '../../design/resolve-classes'
import { renderIcon } from '../elements/icon-renderer'
import { readerZoneSegmentsText } from '../elements/reader-zone-time'
import { resolveChildTranslation } from '../i18n/translation-handler'
import { omitInternalMarkers } from '../props/internal-marker-props'
import {
  collapseTrail,
  renderCollapsedCrumbs,
  type CollapsedCrumbs,
  type CollapsedTrail,
  type CollapsibleCrumb,
} from './breadcrumb-collapse'
import type { Languages } from '@/domain/models/app/languages'
import type { Component } from '@/domain/models/app/pages/components'

interface BreadcrumbItem {
  readonly label: string
  readonly href?: string
  readonly icon?: string
}

/**
 * Renders the label content for a single crumb — either bare text or an
 * icon-prefixed inline-flex group when the schema supplied an icon name.
 *
 * `label` goes through the `$t:` resolver, so both trail forms are
 * translatable: an authored `breadcrumbItems[].label` and a derived trail's
 * `labels` map, which `breadcrumb.ts` documents as accepting a `$t:` key. A
 * string carrying no `$t:` prefix passes through untouched.
 */
function renderBreadcrumbLabel(
  item: BreadcrumbItem,
  currentLang: string | undefined,
  languages: Languages | undefined,
  readerZone?: unknown
): ReactNode {
  // A current label writing a local moment draws it in the reader-zone element.
  const label = readerZoneSegmentsText(
    resolveChildTranslation(item.label, currentLang, languages),
    readerZone
  )
  if (!item.icon) return label
  const iconEl = renderIcon({ name: item.icon, size: 16, 'aria-hidden': 'true' }, [])
  return (
    <span className="inline-flex items-center gap-1">
      {iconEl}
      <span>{label}</span>
    </span>
  )
}

/**
 * Renders one crumb entry: the current page (`breadcrumb-page`, carrying
 * `aria-current="page"`), a prior segment's link (`breadcrumb-link`), or a
 * prior segment with no address, which is plain text in the muted ink.
 */
function renderBreadcrumbEntry(
  item: BreadcrumbItem,
  current: { readonly isCurrent: boolean; readonly readerZone?: unknown },
  currentLang: string | undefined,
  languages: Languages | undefined
): ReactElement {
  const { isCurrent } = current
  const labelContent = renderBreadcrumbLabel(
    item,
    currentLang,
    languages,
    isCurrent ? current.readerZone : undefined
  )
  if (isCurrent) {
    // Its full name stays in reach when a phone's one line ends it in an ellipsis.
    const name = resolveChildTranslation(item.label, currentLang, languages)
    return (
      <span
        data-slot="breadcrumb-page"
        aria-current="page"
        className={BREADCRUMB_PAGE_CLASSES}
        {...(typeof name === 'string' && { title: name })}
      >
        {labelContent}
      </span>
    )
  }
  if (!item.href) return <span>{labelContent}</span>
  return (
    <a
      data-slot="breadcrumb-link"
      href={item.href}
      className={BREADCRUMB_LINK_CLASSES}
    >
      {labelContent}
    </a>
  )
}

/** The separator between two crumbs: presentation only, hidden from assistive technology. */
const breadcrumbSeparator = (separator: string, phone = ''): ReactElement => (
  <li
    data-slot="breadcrumb-separator"
    role="presentation"
    aria-hidden="true"
    className={
      phone === '' ? BREADCRUMB_SEPARATOR_CLASSES : `${BREADCRUMB_SEPARATOR_CLASSES} ${phone}`
    }
  >
    {separator}
  </li>
)

/** One drawn crumb and the separator after it; the last one is the current page. */
const crumbRenderer =
  (
    lastIndex: number,
    separator: string,
    context: {
      readonly currentLang: string | undefined
      readonly languages: Languages | undefined
      readonly readerZone?: unknown
      /** Below 768px, a trail of more than three crumbs keeps its first and its last. */
      readonly phoneCollapses?: boolean
    }
  ) =>
  (item: BreadcrumbItem, index: number): ReactElement => {
    const { currentLang, languages, readerZone } = context
    const isCurrent = index === lastIndex
    const phone = context.phoneCollapses === true && index > 0 && !isCurrent
    const itemClasses = isCurrent ? BREADCRUMB_CURRENT_ITEM_CLASSES : BREADCRUMB_ITEM_CLASSES
    return (
      <Fragment key={`${index}-${item.label}`}>
        <li
          data-slot="breadcrumb-item"
          className={phone ? `${itemClasses} ${BREADCRUMB_PHONE_HIDDEN_CLASSES}` : itemClasses}
        >
          {renderBreadcrumbEntry(item, { isCurrent, readerZone }, currentLang, languages)}
        </li>
        {!isCurrent && breadcrumbSeparator(separator, phone ? BREADCRUMB_PHONE_HIDDEN_CLASSES : '')}
      </Fragment>
    )
  }

/** The crumb standing for the collapsed ones, and the separator after it. */
const collapsedCrumb = (content: ReactElement, separator: string, phone = ''): ReactElement => (
  <Fragment key="collapsed">
    <li
      data-slot="breadcrumb-item"
      className={phone === '' ? BREADCRUMB_ITEM_CLASSES : `${BREADCRUMB_ITEM_CLASSES} ${phone}`}
    >
      {content}
    </li>
    {breadcrumbSeparator(separator, phone)}
  </Fragment>
)

/** Below 768px a trail of more than this many crumbs keeps its first, one ellipsis and its last. */
const PHONE_CRUMBS = 3

/**
 * What stands for the collapsed crumbs: the `maxItems` ellipsis, at every
 * width, which on a phone also stands for the drawn crumbs a phone hides;
 * else, on a trail a phone collapses, an ellipsis drawn below 768px only, for
 * the crumbs between the first and the current page.
 */
function collapsedEntry(
  trail: CollapsedTrail,
  phone: { readonly drawn: readonly CollapsibleCrumb[]; readonly collapses: boolean },
  render: (crumbs: CollapsedCrumbs) => ReactElement,
  separator: string
): ReactElement | undefined {
  const phoneHidden = phone.collapses ? phone.drawn.slice(1, -1) : []
  if (trail.hidden.length > 0) {
    return collapsedCrumb(render({ hidden: trail.hidden, phoneOnly: phoneHidden }), separator)
  }
  if (!phone.collapses) return undefined
  const crumbs = { hidden: phoneHidden, phoneOnly: [] }
  return collapsedCrumb(render(crumbs), separator, BREADCRUMB_PHONE_ONLY_CLASSES)
}

/**
 * An enumerated trail's crumbs, ended by its `currentLabel` as the current
 * crumb (a derived trail has already folded its own into `breadcrumbItems`).
 * A label still holding an unresolved `$record.` token — no record bound — is
 * not a name, and draws nothing.
 */
const withCurrentCrumb = (
  items: readonly BreadcrumbItem[],
  currentLabel: string | undefined
): readonly BreadcrumbItem[] =>
  currentLabel === undefined || currentLabel.trim() === '' || currentLabel.includes('$record.')
    ? items
    : [...items, { label: currentLabel }]

/** The segments a `currentLabel` writing a local moment carries (`reader-zone-substitution.ts`). */
const currentLabelReaderZoneOf = (component: Component | undefined): unknown =>
  (component as { readonly _readerZoneCurrentLabel?: unknown } | undefined)?._readerZoneCurrentLabel

/**
 * Renders the breadcrumb trail described by the page schema.
 *
 * Schema fields consumed:
 * - `breadcrumbItems[]` — ordered list of segments (label/href/icon)
 * - `separator` — character rendered between items (default '/')
 * - `currentLabel` — on an enumerated trail, drawn after the items as the current crumb
 *
 * The last item in the list is treated as the current page and rendered as
 * plain text (no link), matching the WAI-ARIA breadcrumb pattern.
 *
 * A `derive: 'path'` trail never reaches here as such: `resolveDerivedBreadcrumbs`
 * (`presentation/render/resolve/derived-breadcrumb-resolver.ts`) has already turned it
 * into `breadcrumbItems` while the request path was in scope. That is deliberate
 * — the two forms then share one set of markup and accessibility semantics and
 * cannot drift apart.
 *
 * THE AUTHOR'S `aria-label` WINS, and `breadcrumb.label` is the default: a SECOND
 * trail in the same document (a specimen of this type, a sub-trail inside a
 * panel) must be able to name itself, since two navigation landmarks sharing
 * one name is a defect for anyone cycling landmarks.
 */
export function renderBreadcrumb({
  elementPropsWithSpacing,
  component,
  currentLang,
  languages,
}: {
  readonly elementPropsWithSpacing: Record<string, unknown>
  readonly component?: Component
  readonly currentLang?: string
  readonly languages?: Languages
}): ReactElement {
  const comp = component as
    | {
        breadcrumbItems?: readonly BreadcrumbItem[]
        separator?: string
        maxItems?: number
        collapse?: 'ellipsis' | 'menu'
        currentLabel?: string
      }
    | undefined
  const items = withCurrentCrumb(comp?.breadcrumbItems ?? [], comp?.currentLabel)
  const separator = comp?.separator ?? '/'
  const { 'data-testid': dataTestId, ...rest } = omitInternalMarkers(elementPropsWithSpacing)
  const className = rest.className as string | undefined
  const ariaLabel =
    (rest['aria-label'] as string | undefined) ??
    resolveInterpreterString('breadcrumb.label', currentLang, languages)
  const trail = collapseTrail(items, comp?.maxItems)
  const drawn = [...trail.head, ...trail.tail]
  const phoneCollapses = items.length > PHONE_CRUMBS
  const zone = currentLabelReaderZoneOf(component)
  const context = { currentLang, languages, readerZone: zone, phoneCollapses }
  const crumb = crumbRenderer(drawn.length - 1, separator, context)
  const label = resolveInterpreterString('breadcrumb.more', currentLang, languages)
  const collapsed = collapsedEntry(
    trail,
    { drawn, collapses: phoneCollapses },
    (crumbs) => renderCollapsedCrumbs(crumbs, comp?.collapse, { currentLang, languages, label }),
    separator
  )
  return (
    <nav
      {...rest}
      data-slot="breadcrumb"
      aria-label={ariaLabel}
      className={resolveClasses(BREADCRUMB_CLASSES, undefined, className)}
      data-testid={dataTestId as string | undefined}
    >
      <ol
        data-slot="breadcrumb-list"
        className={BREADCRUMB_LIST_CLASSES}
      >
        {drawn.slice(0, 1).map(crumb)}
        {collapsed}
        {drawn.slice(1).map((item, index) => crumb(item, index + 1))}
      </ol>
    </nav>
  )
}
