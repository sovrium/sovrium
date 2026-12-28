/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parts of a page the engine draws on its own, as the component nodes an
 * author would write: the page pipeline draws them, so the app's `design`,
 * its language and its class names reach them as they reach any page of hers.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { displayNameOf } from '@/domain/models/app/display-name-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { asLiteralValue } from '@/domain/models/app/pages/literal-token-service'
import * as classes from '@/presentation/design/engine-page-default-classes'
import type { App } from '@/domain/models/app'

/** A component node, as a page's configuration writes one. */
export interface EnginePageNode {
  readonly type: string
  readonly element?: string
  readonly variant?: string
  readonly content?: string
  readonly props?: Readonly<Record<string, unknown>>
  readonly action?: Readonly<Record<string, unknown>>
  readonly children?: ReadonlyArray<EnginePageNode | string>
  readonly [option: string]: unknown
}

/** The engine's word for a key, in the page's language, its `{parts}` filled in. */
export type EnginePageWords = (key: string, parts?: Readonly<Record<string, string>>) => string

/** The {@link EnginePageWords} of `app` in `lang`. What a part holds is printed as it is. */
export const enginePageWords =
  (app: App, lang: string): EnginePageWords =>
  (key, parts = {}) =>
    fillPlaceholders(
      resolveInterpreterString(key, lang, app.languages),
      Object.fromEntries(
        Object.entries(parts).map(([name, value]) => [name, asLiteralValue(value)])
      )
    )

const box = (
  className: string,
  children: ReadonlyArray<EnginePageNode>,
  props: Readonly<Record<string, unknown>> = {}
): EnginePageNode => ({ type: 'container', props: { ...props, className }, children })

/** A block of the page: `children` one under the other, or in the way `className` says. */
export const pagePart = box

/** The app's mark over the card: its logo or its monogram, then its name. */
const brand = (app: App): EnginePageNode =>
  box(classes.ENGINE_PAGE_BRAND, [
    box(classes.ENGINE_PAGE_BRAND_TILE, [], { 'data-app-mark': 'tile' }),
    {
      type: 'text',
      element: 'span',
      content: asLiteralValue(displayNameOf(app)),
      props: { className: classes.ENGINE_PAGE_BRAND_NAME },
    },
  ])

/** A sentence, in which `named` (an address, a name) stands out where the word has it. */
export const sentence = (
  words: EnginePageWords,
  key: string,
  named?: { readonly part: string; readonly value: string },
  className: string = classes.ENGINE_PAGE_SENTENCE
): EnginePageNode => {
  if (named === undefined) {
    return { type: 'text', element: 'p', content: words(key), props: { className } }
  }
  const [before = '', after = ''] = words(key).split(`{${named.part}}`)
  return {
    type: 'text',
    element: 'p',
    props: { className },
    children: [
      before,
      {
        type: 'text',
        element: 'span',
        content: asLiteralValue(named.value),
        props: { className: classes.ENGINE_PAGE_NAMED },
      },
      after,
    ].filter((child) => child !== ''),
  }
}

/** The whole screen: the mark, then one card with its title, its sentences and its content. */
export const enginePageScreen = (
  app: App,
  card: {
    readonly width: keyof typeof classes.ENGINE_PAGE_COLUMN
    readonly title: string
    readonly sentences: ReadonlyArray<EnginePageNode>
    readonly content: ReadonlyArray<EnginePageNode>
  }
): readonly EnginePageNode[] => [
  box(classes.ENGINE_PAGE_GROUND, [
    box(classes.ENGINE_PAGE_COLUMN[card.width], [
      brand(app),
      {
        type: 'card',
        props: { className: classes.ENGINE_PAGE_CARD },
        children: [
          box(classes.ENGINE_PAGE_HEADER, [
            {
              type: 'text',
              element: 'h1',
              content: card.title,
              props: { className: classes.ENGINE_PAGE_TITLE },
            },
            ...card.sentences,
          ]),
          box(classes.ENGINE_PAGE_CONTENT, card.content),
        ],
      },
    ]),
  ]),
]
