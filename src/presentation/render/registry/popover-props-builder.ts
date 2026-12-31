/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { renderToStaticMarkup } from 'react-dom/server'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveExportStamps } from '@/domain/models/app/pages/export-node-stamp-service'
import { exportNodeIdOf } from '@/domain/models/app/pages/node-identity'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { localizeChildLabel } from './island-child-label'
import type { ComponentDispatchConfig } from './component-dispatch-config'
import type { Languages } from '@/domain/models/app/languages'
import type { ReactElement } from 'react'

/** The five characters React escapes in an attribute value, and what each stands for. */
const ATTRIBUTE_ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&quot;': '"',
  '&#x27;': "'",
  '&lt;': '<',
  '&gt;': '>',
}

/**
 * The class list of the first tag of `html`: a rendered button's own recipe,
 * unescaped — it is handed on as a value and escaped again where it is drawn,
 * so a class such as `[&>svg]:size-4` must not arrive as `[&amp;>svg]:size-4`.
 */
const firstTagClass = (html: string): string | undefined =>
  /^<[a-z]+[^>]*?\sclass="([^"]*)"/
    .exec(html)?.[1]
    ?.replace(/&(?:amp|quot|#x27|lt|gt);/g, (entity) => ATTRIBUTE_ENTITIES[entity] ?? entity)

/**
 * The size a rendered button names on its first tag, when that tag is a button
 * (`data-slot="button"`); a first child that is no button names none.
 */
const firstButtonSize = (html: string): string | undefined => {
  const tag = /^<[a-z]+[^>]*>/.exec(html)?.[0]
  if (tag === undefined || !tag.includes(' data-slot="button"')) return undefined
  return / data-size="([^"]*)"/.exec(tag)?.[1]
}

/** A child as the popover reads it: its type, and the words a button would show alone. */
interface PopoverChild {
  readonly type?: string
  readonly label?: unknown
  readonly content?: unknown
  readonly props?: Record<string, unknown>
}

type PopoverComponent =
  | {
      readonly children?: readonly PopoverChild[]
      readonly floatingSide?: string
      readonly floatingAlign?: string
    }
  | undefined

/** The words a button shows on its own: its `label`, its `content`, then `props.label` or `props.text`. */
const buttonWords = (child: PopoverChild): string | undefined =>
  [child.label, child.content, child.props?.['label'], child.props?.['text']].find(
    (words): words is string => typeof words === 'string' && words !== ''
  )

/** The trigger button: the first child, when it is a `button`; none otherwise. */
const triggerChild = (comp: PopoverComponent): PopoverChild | undefined => {
  const first = comp?.children?.[0]
  return first?.type === 'button' ? first : undefined
}

/** The page's language, which a `$t:` key in the trigger's label is read in. */
interface PopoverLanguage {
  readonly currentLang?: string | undefined
  readonly languages?: Languages | undefined
}

/**
 * The popover's trigger. A first child that is a `button` is it: its words
 * (its `$t:` key read in the page's language, as every label is), id, test id
 * and own button recipe. Otherwise the trigger reads the built-in word, in the
 * page's language, and wears the default button recipe.
 */
function popoverTrigger(
  button: PopoverChild | undefined,
  rendered: ReactElement | undefined,
  language: PopoverLanguage
) {
  const props: Record<string, unknown> = button?.props ?? {}
  const words = button === undefined ? undefined : buttonWords(button)
  const label =
    words === undefined
      ? resolveInterpreterString('popover.open', language.currentLang, language.languages)
      : localizeChildLabel(words, language.currentLang, language.languages)
  const html = rendered === undefined ? '' : renderToStaticMarkup(rendered)
  return {
    label,
    id: props['id'] as string | undefined,
    testId: props['data-testid'] as string | undefined,
    recipe: firstTagClass(html) ?? computeButtonDefaultClasses(),
    size: firstButtonSize(html),
  }
}

/**
 * Builds the props payload for the `popover` island. A first child that is a
 * `button` is the trigger: its words and id drive the trigger, and its own
 * button recipe (its variant, the default one when unset), under the popover's
 * own `className`, is what the trigger wears — so it looks like the button it
 * was declared as, before the island mounts and after. The other children form
 * the panel; with no button first, every child does.
 */
export function buildPopoverProps({
  rawProps,
  elementProps,
  component,
  renderedChildren,
  currentLang,
  languages,
}: Pick<
  ComponentDispatchConfig,
  'rawProps' | 'elementProps' | 'component' | 'renderedChildren' | 'currentLang' | 'languages'
>) {
  const comp = component as PopoverComponent
  const button = triggerChild(comp)
  const trigger = popoverTrigger(button, button && renderedChildren[0], { currentLang, languages })
  const panel = button === undefined ? renderedChildren : renderedChildren.slice(1)
  return {
    title: rawProps?.['title'],
    description: rawProps?.['description'],
    // `floatingSide`/`floatingAlign` are top-level component fields, not props.
    floatingSide: comp?.floatingSide,
    floatingAlign: comp?.floatingAlign,
    triggerLabel: trigger.label,
    triggerId: trigger.id,
    // The declared button's test id, drawn on the server's trigger beside it
    triggerTestId: trigger.testId,
    // The declared button's size, so scaled controls size the trigger as it
    triggerSize: trigger.size,
    // In a page export each panel node keeps its id in the markup the island
    // carries, the panel's only drawing; a served page holds no marker to resolve.
    childrenHtml: resolveExportStamps(panel.map((c) => renderToStaticMarkup(c)).join('')),
    // In a page export, the id of the button the server-drawn trigger stands for.
    triggerExportId: exportNodeIdOf(button),
    className: resolveClasses(
      trigger.recipe,
      undefined,
      elementProps['className'] as string | undefined
    ),
    id: elementProps['id'],
    // The trigger the island draws carries the button's own test id when it declared one
    'data-testid': trigger.testId ?? elementProps['data-testid'],
  }
}

/**
 * The attributes the server-drawn trigger shares with the mounted one: its id,
 * its anatomy slot and the declared button's size, so the trigger does not
 * change size as the island mounts.
 */
export const popoverTriggerAttributes = (props: {
  readonly triggerId?: string | undefined
  readonly triggerTestId?: string | undefined
  readonly triggerSize?: string | undefined
  readonly triggerExportId?: string | undefined
}) => ({
  id: props.triggerId,
  'data-sovrium-id': props.triggerExportId,
  'data-testid': props.triggerTestId,
  'data-slot': 'popover-trigger',
  'data-size': props.triggerSize,
})
