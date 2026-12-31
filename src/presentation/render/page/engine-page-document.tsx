/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only document
   co-located with its serialisation helper; never participates in client-side HMR.
   Mirrors password-prompt-page.tsx. */

import { renderToString } from 'react-dom/server'
import { resolveDensityStep } from '@/domain/models/app/design/density-service'
import { findDeclaredDirection } from '@/domain/models/app/languages/language-detection'
import { getVersionedCssPath } from '@/infrastructure/css/versioned-css-path'
import * as classes from '@/presentation/design/engine-page-default-classes'
import { buildColorSchemeScript } from '@/presentation/render/page/theme-color-scheme'
import { AppBrand, type EnginePageContext } from './engine-page-document-parts'
import { SansFontPreload } from './page-head-fonts'
import type { App } from '@/domain/models/app'
import type { ReactElement, ReactNode } from 'react'

/** The head: the app's colour scheme before the first paint, its font and its stylesheet. */
function EnginePageHead({
  app,
  nonce,
  title,
}: {
  readonly app: App
  readonly nonce: string
  readonly title: string
}): ReactElement {
  return (
    <head>
      <meta charSet="UTF-8" />
      <meta
        name="viewport"
        content="width=device-width, initial-scale=1.0"
      />
      <meta
        name="robots"
        content="noindex, nofollow"
      />
      <script
        nonce={nonce}
        // eslint-disable-next-line sovrium/require-sanitized-html -- engine script; its only config value is narrowed to dark, light or system
        dangerouslySetInnerHTML={{ __html: buildColorSchemeScript(app.design?.colorScheme) }}
      />
      <title>{title}</title>
      <SansFontPreload design={app.design} />
      <link
        rel="stylesheet"
        href={getVersionedCssPath(app)}
      />
    </head>
  )
}

/** What a page the engine draws on its own is made of. */
interface EnginePageDocumentProps {
  readonly context: EnginePageContext
  /** The address it is served at, which the app's density may be told by. */
  readonly path: string
  /** Its heading, which names the browser's tab too. */
  readonly title: string
  /** The nonce its scripts run under. */
  readonly nonce: string
  /** Its own script, when it has one. */
  readonly script?: ReactElement | undefined
  /** Its one card. */
  readonly children: ReactNode
}

function EnginePageDocument({
  context: { app, lang },
  path,
  title,
  nonce,
  script,
  children,
}: EnginePageDocumentProps): ReactElement {
  return (
    <html
      lang={lang}
      dir={findDeclaredDirection(app.languages, lang)}
      data-density={resolveDensityStep(app.design, path)}
    >
      <EnginePageHead
        app={app}
        nonce={nonce}
        title={title}
      />
      <body>
        <main className={classes.ENGINE_PAGE_GROUND}>
          <div className={classes.ENGINE_PAGE_COLUMN.decision}>
            <AppBrand app={app} />
            {children}
          </div>
        </main>
        {script}
      </body>
    </html>
  )
}

/**
 * One page of the engine, as a complete HTML document: a muted ground, the
 * app's mark and one card.
 *
 * A document of its own and not a page of the pipeline: its address holds what
 * opens an account, or lets a program in, so no analytics, no script of the app
 * and nothing of another site is ever on it. It wears the app's design all the
 * same: its stylesheet, its fonts, its mark, its colour scheme and its language.
 */
export const renderEnginePage = (props: EnginePageDocumentProps): string =>
  `<!DOCTYPE html>\n${renderToString(<EnginePageDocument {...props} />)}`
