/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement, useContext } from 'react'
import { analyticsConsentHold } from '@/domain/models/app/consent/consent-version-service'
import { APP_ORIGIN_TOKEN } from '@/domain/models/app/pages/app-vars'
import { HeadReferencesContext } from './head-references'
import type { GroupedScripts } from './page-scripts'
import type { Design } from '@/domain/models/app/design'
import type { Page } from '@/domain/models/app/pages'
import type { Analytics } from '@/domain/models/app/pages/meta'

/** An early connection the head opens: an origin, in CORS mode when it serves font files. */
interface Preconnect {
  readonly href: string
  readonly crossOrigin?: 'anonymous'
}

/** A page opens at most this many early connections: each one costs a handshake. */
const MAX_PRECONNECTS = 4

/** The two origins a Google Fonts stylesheet loads from, the font files' one in CORS mode. */
const GOOGLE_FONTS_PRECONNECTS: readonly Preconnect[] = [
  { href: 'https://fonts.googleapis.com' },
  { href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous' },
]

/**
 * The origin of an absolute `http:`/`https:` address, scheme, host and port
 * only. A relative address (the page's own origin) and any other scheme have
 * none.
 */
const originOf = (address: string | undefined): string | undefined => {
  if (address === undefined || !URL.canParse(address)) return undefined
  const url = new URL(address)
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : undefined
}

/** The script addresses of the analytics providers that load now, not after a consent. */
const analyticsScriptSources = (
  analytics: Analytics | { readonly [x: string]: unknown } | undefined,
  heldForConsent: boolean
): readonly string[] => {
  if (heldForConsent || analytics === undefined || !Array.isArray(analytics['providers'])) return []
  return (analytics as Analytics).providers
    .filter((provider) => provider.enabled !== false)
    .flatMap((provider) => (provider.scripts ?? []).map((script) => script.src))
}

/** The page's own scripts, in the order it names them, but those waiting for a consent. */
const pageScriptSources = (page: Page): readonly string[] =>
  [...(page.scripts?.externalScripts ?? []), ...(page.scripts?.external ?? [])]
    .filter((script) => script.consent === undefined)
    .map((script) => script.src)

/** The stylesheets of the faces the design loads from an address. */
const designFaceSources = (design: Design | undefined): readonly string[] =>
  Object.values(design?.typeScale?.families ?? {}).flatMap((face) =>
    face.url === undefined ? [] : [face.url]
  )

/**
 * The early connections a page's head opens: one per distinct outside origin it
 * loads a stylesheet, fonts or a script from, in the order the page names them,
 * at most {@link MAX_PRECONNECTS}. Google Fonts keeps its two. The page's own
 * origin never counts, and neither does an analytics provider held until the
 * visitor accepts, nor a script waiting for a consent: a preconnect is a request
 * to that host too.
 */
const pagePreconnects = (input: {
  readonly page: Page
  readonly design: Design | undefined
  readonly heldForConsent: boolean
  readonly ownOrigin: string | undefined
}): readonly Preconnect[] => {
  const { page, design, heldForConsent, ownOrigin } = input
  const named: readonly Preconnect[] = [
    ...(page.meta?.googleFonts === undefined ? [] : GOOGLE_FONTS_PRECONNECTS),
    ...[
      page.meta?.stylesheet,
      ...designFaceSources(design),
      ...analyticsScriptSources(page.meta?.analytics, heldForConsent),
      ...pageScriptSources(page),
    ].flatMap((address) => {
      const origin = originOf(address)
      return origin === undefined ? [] : [{ href: origin }]
    }),
  ]
  return named
    .filter((hint) => hint.href !== ownOrigin)
    .filter((hint, index) => named.findIndex((other) => other.href === hint.href) === index)
    .slice(0, MAX_PRECONNECTS)
}

/**
 * The `<link rel="preconnect">` hints of {@link pagePreconnects}. The page's own
 * origin, when this request names it, is left out (a relative address never
 * counts anyway).
 */
export function PreconnectLinks({
  page,
  design,
  scripts,
}: {
  readonly page: Page
  readonly design: Design | undefined
  readonly scripts: GroupedScripts
}): ReactElement | undefined {
  const references = useContext(HeadReferencesContext)
  const origin = references(APP_ORIGIN_TOKEN)
  const preconnects = pagePreconnects({
    page,
    design,
    heldForConsent: analyticsConsentHold(scripts.consent?.declaration) !== undefined,
    ownOrigin: origin === APP_ORIGIN_TOKEN ? undefined : origin,
  })
  if (preconnects.length === 0) return undefined
  return (
    <>
      {preconnects.map((hint) => (
        <link
          key={hint.href}
          rel="preconnect"
          href={hint.href}
          {...(hint.crossOrigin === undefined ? {} : { crossOrigin: hint.crossOrigin })}
        />
      ))}
    </>
  )
}
