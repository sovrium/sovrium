/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveTranslationTokensDeep } from '@/domain/models/app/languages/translation-resolver'
import { holdsControls } from '@/domain/models/app/pages/linked-box-controls-validation'
import {
  CARD_SLOT_ATTRIBUTES,
  computeCardActionClasses,
  computeCardClasses,
  computeCardContentClasses,
  computeCardDescriptionClasses,
  computeCardFooterClasses,
  computeCardHeaderClasses,
  computeCardTitleClasses,
} from '../../design/card-default-classes'
import * as Renderers from '../elements'
import { splitSlots } from '../elements/slot-children'
import { clickAttributes, clickLinkOf, linkAttributes, type ClickLink } from './click-link-href'
import { mergeCardSurface } from './interactive-prestyle-builders'
import type { ComponentDispatchConfig } from './component-dispatch-config'
import type { ComponentOfType } from '@/domain/models/app/pages/components'
import type { ReactElement } from 'react'

/** One part of the card, drawn only when it holds something. */
const part = (slot: string, className: string, content: unknown): ReactElement | undefined =>
  content === undefined || (Array.isArray(content) && content.length === 0) ? undefined : (
    <div
      key={slot}
      data-slot={slot}
      className={className}
    >
      {content as ReactElement}
    </div>
  )

/** A string field of the card, with its `$t:` tokens resolved. */
const textReader =
  (source: Partial<ComponentOfType<'card'>>, context: ComponentDispatchConfig<'card'>) =>
  (key: 'title' | 'description'): string | undefined =>
    typeof source[key] === 'string'
      ? String(resolveTranslationTokensDeep(source[key], context.currentLang, context.languages))
      : undefined

/**
 * How a card whose click leads somewhere is linked: as one link (its root is
 * the `<a>`), or, when it holds controls of its own, by its title (the `<a>`)
 * and by the page's click enhancer on a click outside its controls
 * (`clickAttributes`), which is all an untitled one has.
 */
const linkingOf = (
  link: ClickLink | undefined,
  component: unknown,
  title: string | undefined
): {
  readonly type: 'a' | 'div'
  readonly attributes: Readonly<Record<string, string>>
  readonly title: ReactElement | string | undefined
} => {
  if (link === undefined) return { type: 'div', attributes: {}, title }
  if (!holdsControls(component)) return { type: 'a', attributes: linkAttributes(link), title }
  if (title === undefined) return { type: 'div', attributes: clickAttributes(link), title }
  const titleLink = <a {...linkAttributes(link)}>{title}</a>
  return { type: 'div', attributes: clickAttributes(link), title: titleLink }
}

/**
 * The ordinary card: shadcn/ui's Card. A card declaring a `title`, a
 * `description`, an `action` or a `footer` is laid out on shadcn's anatomy —
 * a header (title, description, and the action on the title row), the body in
 * `card-content`, then the footer. A card declaring none keeps its children
 * directly inside it, inset by the root. A card whose click leads somewhere is
 * a link there ({@link linkingOf}).
 */
export function renderCardAnatomy(context: ComponentDispatchConfig<'card'>): ReactElement {
  const { elementPropsWithSpacing, content, renderedChildren, interactions, component } = context
  const source: Partial<ComponentOfType<'card'>> = component ?? {}
  const text = textReader(source, context)
  const authorClassName = elementPropsWithSpacing['className'] as string | undefined
  const size = source.size === 'sm' ? 'sm' : 'default'
  const description = text('description')
  const slots = splitSlots('card', component, renderedChildren)
  const linking = linkingOf(clickLinkOf({ interactions }), component, text('title'))
  const { type, title } = linking
  const sliced = [title, description, slots['action']?.[0], slots['footer']?.[0]].some(
    (filled) => filled !== undefined
  )
  const attributes = { ...CARD_SLOT_ATTRIBUTES, 'data-size': size, ...linking.attributes }
  if (!sliced) {
    return Renderers.renderHTMLElement({
      type,
      props: {
        ...elementPropsWithSpacing,
        ...attributes,
        className: mergeCardSurface(computeCardClasses(), authorClassName),
      },
      content: content,
      children: renderedChildren,
      interactions: interactions,
    })
  }
  const header = part(
    'card-header',
    computeCardHeaderClasses(),
    [
      part('card-title', computeCardTitleClasses(), title),
      part('card-description', computeCardDescriptionClasses(), description),
      part('card-action', computeCardActionClasses(), slots['action']),
    ].filter((child) => child !== undefined)
  )
  const body = content ?? slots['$children']
  return Renderers.renderHTMLElement({
    type,
    props: {
      ...elementPropsWithSpacing,
      ...attributes,
      className: mergeCardSurface(computeCardClasses({ sliced: true }), authorClassName),
    },
    content: undefined,
    children: [
      header,
      part('card-content', computeCardContentClasses(), body),
      part('card-footer', computeCardFooterClasses(), slots['footer']),
    ].filter((child): child is ReactElement => child !== undefined),
    interactions: interactions,
  })
}
