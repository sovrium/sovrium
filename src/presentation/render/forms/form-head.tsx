/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FaviconLink } from '@/presentation/render/page/head-elements'
import { SansFontPreload } from '@/presentation/render/page/page-head-fonts'
import { ThemeColorSchemeScript } from '@/presentation/render/page/theme-color-scheme-script'
import { FormSharingCardTags, type FormSharingCard } from './form-sharing-card'
import type { App } from '@/domain/models/app'

/**
 * The icon the app declares: its home page's favicon, else the first page's
 * that declares one. A favicon names a file of the app's `public/` folder, so
 * it is linked from the site's root: the form page answers below `/forms/`,
 * where a `./favicon.svg` would name a file the app does not serve.
 */
const appFaviconOf = (pages: App['pages']): string | undefined => {
  const declared =
    pages?.find((page) => page.path === '/' && page.meta?.favicon !== undefined)?.meta?.favicon ??
    pages?.find((page) => page.meta?.favicon !== undefined)?.meta?.favicon
  if (declared === undefined || /^([a-z][a-z0-9+.-]*:|\/)/i.test(declared)) return declared
  return `/${declared.replace(/^\.\//, '')}`
}

/**
 * Pure HTML head fragment — title and description are resolved upstream
 * so this stays a focused renderer. It carries the app pages' colour-scheme
 * script, so a form's own page follows the app's dark or light scheme.
 */
export const FormHead = ({
  title,
  description,
  cssHref,
  app,
  favicon,
  sharing,
  robots,
}: {
  readonly title: string
  readonly description: string
  readonly cssHref?: string
  /** The card a shared link previews with, and the robots tag (`forms[].meta`). */
  readonly sharing?: FormSharingCard
  /** The app: its design's fonts, and the icon its pages declare. */
  readonly app: Pick<App, 'design' | 'pages'>
  /** The form's own tab icon (`display.favicon`), in place of the app's. */
  readonly favicon?: string
  /** A page with no sharing card still keeps its robots tag (the closed page). */
  readonly robots?: React.ReactNode
}) => (
  <head>
    <meta charSet="UTF-8" />
    <meta
      name="viewport"
      content="width=device-width, initial-scale=1.0"
    />
    {/* The app's colour scheme, as on its pages, before the first paint. */}
    <ThemeColorSchemeScript design={app.design} />
    <title>{title}</title>
    <meta
      name="description"
      content={sharing?.description ?? (description || title)}
    />
    {sharing !== undefined && <FormSharingCardTags card={sharing} />}
    {robots}
    {/* Link the globally-compiled theme stylesheet (also
        serves the standalone form page so the embed shell inherits the
        same theme tokens — including CSS variables like --color-primary
        and --color-text — without a separate per-form bundle). */}
    <FaviconLink favicon={favicon ?? appFaviconOf(app.pages)} />
    <SansFontPreload design={app.design} />
    <link
      rel="stylesheet"
      href={cssHref ?? '/assets/output.css'}
    />
  </head>
)
