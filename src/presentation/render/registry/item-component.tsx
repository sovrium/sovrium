/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveTranslationTokensDeep } from '@/domain/models/app/languages/translation-resolver'
import { holdsControls } from '@/domain/models/app/pages/linked-box-controls-validation'
import {
  computeItemActionsClasses,
  computeItemContentClasses,
  computeItemDescriptionClasses,
  computeItemEdgeClasses,
  computeItemMediaClasses,
  computeItemTitleClasses,
  computeItemVariantClasses,
  computeListItemClasses,
} from '../../design/display-default-classes'
import * as Renderers from '../elements'
import { splitSlots } from '../elements/slot-children'
import { clickAttributes, clickLinkOf, linkAttributes, type ClickLink } from './click-link-href'
import { mergePrestyle } from './interactive-prestyle-builders'
import { LinkedItemRow, PlacedItemRow } from './list-row-context'
import type { ComponentRenderer } from './component-dispatch-config'
import type { ComponentOfType } from '@/domain/models/app/pages/components'
import type { ReactElement, ReactNode } from 'react'

type ItemVariant = 'default' | 'outline' | 'muted'

/** One slot of the row, drawn only when it holds something. */
const slot = (name: string, className: string, content: ReactNode): ReactElement | undefined =>
  content === undefined || (Array.isArray(content) && content.length === 0) ? undefined : (
    <div
      key={name}
      data-slot={name}
      className={className}
    >
      {content}
    </div>
  )

/** The title and the description, in the content column. */
const renderContent = (title: ReactNode, description: string | undefined) =>
  title === undefined && description === undefined ? undefined : (
    <div
      key="item-content"
      data-slot="item-content"
      className={computeItemContentClasses()}
    >
      {title === undefined ? undefined : (
        <div
          data-slot="item-title"
          className={computeItemTitleClasses()}
        >
          {title}
        </div>
      )}
      {description === undefined ? undefined : (
        <p
          data-slot="item-description"
          className={computeItemDescriptionClasses()}
        >
          {description}
        </p>
      )}
    </div>
  )

/** The row's state, `disabled` winning over `selected`. */
const rowStateOf = (
  elementProps: Readonly<Record<string, unknown>>
): 'disabled' | 'selected' | 'default' =>
  elementProps['disabled'] === true
    ? 'disabled'
    : elementProps['selected'] === true
      ? 'selected'
      : 'default'

/** The title, as the link of a row linked by its title. */
const titleLink = (link: ClickLink, title: string): ReactElement => (
  <a {...linkAttributes(link)}>{title}</a>
)

/**
 * How a row whose click or `action` leads somewhere is linked: as one link (the
 * row is the `<a>`, a list item holding it inside a list), or, when it holds
 * controls of its own, by its title (the `<a>`) and by the page's click
 * enhancer on a click outside its controls (`clickAttributes`), which is all an
 * untitled one has. A row leading nowhere is a list item inside a list, a
 * `<div>` elsewhere.
 */
const linkingOf = (
  link: ClickLink | undefined,
  component: unknown,
  title: string | undefined
): {
  readonly whole?: ClickLink
  readonly title: ReactNode
  readonly attributes: Readonly<Record<string, string>>
} => {
  if (link === undefined) return { title, attributes: {} }
  if (!holdsControls(component)) return { whole: link, title, attributes: {} }
  if (title === undefined) return { title, attributes: clickAttributes(link) }
  return { title: titleLink(link, title), attributes: clickAttributes(link) }
}

/**
 * The row: the `<a>` itself when the whole row is one link; otherwise a list
 * item inside a list and a `<div>` anywhere else.
 */
const renderRow = (
  whole: ClickLink | undefined,
  {
    row,
    content,
    children,
  }: {
    readonly row: Record<string, unknown>
    readonly content: string | undefined
    readonly children: readonly ReactElement[]
  }
): ReactElement =>
  whole === undefined ? (
    <PlacedItemRow
      listItem={Renderers.renderListItem(row, content, children)}
      standalone={Renderers.renderHTMLElement({ type: 'div', props: row, content, children })}
    />
  ) : (
    <LinkedItemRow
      link={Renderers.renderHTMLElement({
        type: 'a',
        props: { ...row, ...linkAttributes(whole) },
        content,
        children,
      })}
    />
  )

/**
 * `item` — one row of a list, on shadcn/ui's Item anatomy: `header` above,
 * then the `media`, the content (`title`, `description`, and any children),
 * the `actions`, and `footer` below. A row bound to an action takes the
 * pointer; `selected` and `disabled` drive its state. `itemVariant` and
 * `itemSize` are named on the row (`data-variant`, `data-size`). A row whose
 * click or `action` navigates is a link to that page: the row is the `<a href>`,
 * as shadcn/ui's linked Item is, and takes the hover and focus of a link.
 */
export const itemComponent: ComponentRenderer<'item'> = (config) => {
  const {
    elementProps,
    content,
    renderedChildren,
    component,
    currentLang,
    languages,
    designStyles,
    interactions,
    action,
  } = config
  const declared: Partial<ComponentOfType<'item'>> = component ?? {}
  const text = (value: unknown): string | undefined =>
    typeof value === 'string'
      ? String(resolveTranslationTokensDeep(value, currentLang, languages))
      : undefined
  const link = clickLinkOf({ interactions, action })
  const linking = linkingOf(link, component, text(declared.title))
  const declaredVariant = declared.itemVariant
  const variant: ItemVariant =
    declaredVariant === 'outline' || declaredVariant === 'muted' ? declaredVariant : 'default'
  const size = declared.itemSize === 'sm' ? 'sm' : 'default'
  const interactive =
    Boolean(elementProps['onClick']) || link !== undefined || elementProps['interactive'] === true
  const state = rowStateOf(elementProps)
  const rowClasses = mergePrestyle(
    computeListItemClasses({ state, interactive }),
    computeItemVariantClasses(variant, size)
  )
  const slots = splitSlots('item', component, renderedChildren)
  const children = [
    slot('item-header', computeItemEdgeClasses(), slots['header']),
    slot('item-media', computeItemMediaClasses(), slots['media']),
    renderContent(linking.title, text(declared.description)),
    ...(slots['$children'] ?? []),
    slot('item-actions', computeItemActionsClasses(), slots['actions']),
    slot('item-footer', computeItemEdgeClasses(), slots['footer']),
  ].filter((child): child is ReactElement => child !== undefined)
  const row = {
    ...elementProps,
    ...linking.attributes,
    className: mergePrestyle(
      rowClasses,
      elementProps['className'] as string | undefined,
      designStyles?.replace
    ),
    'data-slot': 'item',
    'data-variant': variant,
    'data-size': size,
  }
  return renderRow(linking.whole, { row, content, children })
}
