/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only parts of the
   documents the engine draws on their own, beside the readers they share; never hydrated. */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { displayNameOf, monogramOf } from '@/domain/models/app/display-name-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { CARD_SLOT_ATTRIBUTES, CARD_SURFACE } from '@/presentation/design/card-default-classes'
import * as classes from '@/presentation/design/engine-page-default-classes'
import { resolveComponentClasses } from '@/presentation/design/resolve-component-classes'
import { pageLocaleOf } from '@/presentation/render/i18n/page-locale'
import type { App } from '@/domain/models/app'
import type { ReactElement, ReactNode } from 'react'

/** The engine's word for a key, in the app's language, its `{parts}` filled in as plain text. */
export type EngineDocumentWords = (
  key: string,
  parts?: Readonly<Record<string, string | number>>
) => string

/** What every part of a page the engine draws on its own is drawn from. */
export interface EnginePageContext {
  readonly app: App
  /** The app's own language, as in its messages. */
  readonly lang: string
  /** The locale its dates, its lists and its times gone by are written in. */
  readonly locale: string
  readonly words: EngineDocumentWords
}

export const enginePageContext = (app: App): EnginePageContext => {
  const lang = app.languages?.default ?? 'en'
  const declared = pageLocaleOf(lang, app.languages) ?? lang
  return {
    app,
    lang,
    // Plain English puts the day first, as a booking's dates do.
    locale: declared === 'en' ? 'en-GB' : declared,
    words: (key, parts = {}) =>
      fillPlaceholders(resolveInterpreterString(key, lang, app.languages), parts),
  }
}

/**
 * The app's logo when it is a file of this site; `undefined` otherwise. The
 * page asks nothing of another site, whose log would then hold its visit.
 */
export const ownLogoOf = ({ design }: Pick<App, 'design'>) => {
  const src = toSafeRedirectPath(design?.logo?.src)
  if (design?.logo === undefined || src === undefined) return undefined
  return { src, srcDark: toSafeRedirectPath(design.logo.srcDark), alt: design.logo.alt }
}

/** The app's mark over the card: its logo or its monogram, then its name. */
export function AppBrand({ app }: { readonly app: App }): ReactElement {
  const logo = ownLogoOf(app)
  const name = displayNameOf(app)
  return (
    <div className={classes.ENGINE_PAGE_BRAND}>
      {logo === undefined ? (
        <div
          className={classes.ENGINE_PAGE_BRAND_TILE}
          data-app-mark="monogram"
          aria-hidden="true"
        >
          {monogramOf(name)}
        </div>
      ) : (
        <div
          className={classes.ENGINE_PAGE_BRAND_TILE}
          data-app-mark="logo"
        >
          <img
            src={logo.src}
            alt={logo.alt}
            className={`block size-full object-contain${logo.srcDark === undefined ? '' : ' dark:hidden'}`}
          />
          {logo.srcDark !== undefined && (
            <img
              src={logo.srcDark}
              alt={logo.alt}
              className="hidden size-full object-contain dark:block"
            />
          )}
        </div>
      )}
      <span className={classes.ENGINE_PAGE_BRAND_NAME}>{name}</span>
    </div>
  )
}

/** The card alone, for what lays itself out in it. */
export function EnginePageCardSurface({
  design,
  id,
  children,
}: {
  readonly design: App['design']
  readonly id?: string
  readonly children: ReactNode
}): ReactElement {
  return (
    <div
      {...CARD_SLOT_ATTRIBUTES}
      id={id}
      className={resolveComponentClasses({
        design,
        type: 'card',
        defaults: CARD_SURFACE,
        author: classes.ENGINE_PAGE_CARD,
      })}
    >
      {children}
    </div>
  )
}

/** The one card of the page: its title, its sentence, then what stands in it. */
export function EnginePageCard({
  design,
  id,
  title,
  sentence,
  children,
}: {
  readonly design: App['design']
  readonly id?: string
  readonly title: string
  readonly sentence: ReactNode
  readonly children: ReactNode
}): ReactElement {
  return (
    <EnginePageCardSurface
      design={design}
      id={id}
    >
      <div className={classes.ENGINE_PAGE_HEADER}>
        <h1 className={classes.ENGINE_PAGE_TITLE_LARGE}>{title}</h1>
        {sentence}
      </div>
      <div className={classes.ENGINE_PAGE_CONTENT}>{children}</div>
    </EnginePageCardSurface>
  )
}

/** The text of a word, the one name it holds standing out, wherever the word has it. */
export function NamedText({
  text,
  slot,
  name,
}: {
  readonly text: string
  /** The part of the word the name takes: `email` for `{email}`. */
  readonly slot: string
  readonly name: string
}): ReactElement {
  const [before = '', ...after] = text.split(`{${slot}}`)
  return (
    <>
      {before}
      {after.length > 0 && <span className={classes.ENGINE_PAGE_NAMED}>{name}</span>}
      {after.join('')}
    </>
  )
}
