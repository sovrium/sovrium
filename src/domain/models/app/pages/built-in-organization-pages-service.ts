/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { findPageRoute } from '@/domain/kernel/matching/localized-path'
import { loginPageOf } from '@/domain/models/app/auth/login-page-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { asEngineBuiltPage, type EngineBuiltPageKind } from './engine-built-page-service'
import { CHOOSE_ORGANIZATION_PATH, OPEN_ORGANIZATION_PATH } from './organization-page-need-service'
import type { Page } from './page'
import type { App } from '@/domain/models/app'

/**
 * The two pages the engine adds to an app serving customer organisations
 * (`auth.organizations`): the one where a person who works in none chooses one
 * of hers, and the one where she opens her own. Without them the pages of such
 * an app would answer her nothing at all, and the app would have no way to say
 * why. No key turns them off; a page the app declares at either address takes
 * its place.
 *
 * What they show depends on who reads them, so it is drawn when they are asked
 * for. Declared here are their address, their head and the component types they
 * may draw, which is what the app's stylesheet and scripts are built from.
 */

/** The `organizations.*` word for a key, in the app's default language. */
export type OrganizationPageWords = (key: string) => string

/** Every component type either page draws for some reader. */
const DRAWN_TYPES = [
  'container',
  'card',
  'text',
  'icon',
  'avatar',
  'image',
  'button',
  'form',
] as const

const ENGINE_PAGES = [
  {
    kind: 'choose-organization',
    path: CHOOSE_ORGANIZATION_PATH,
    title: 'organizations.choose.title',
  },
  { kind: 'open-organization', path: OPEN_ORGANIZATION_PATH, title: 'organizations.open.title' },
] as const satisfies ReadonlyArray<{
  readonly kind: EngineBuiltPageKind
  readonly path: string
  readonly title: string
}>

/** The pages the engine adds to `app`: none without organisations, nor where the app has its own. */
export const builtInOrganizationPages = (
  app: App,
  words: OrganizationPageWords
): readonly Page[] =>
  servesOrganizations(app)
    ? ENGINE_PAGES.filter(({ path }) => findPageRoute(app.pages ?? [], path) === undefined).map(
        ({ kind, path, title }) =>
          asEngineBuiltPage(
            {
              name: `sovrium-${kind}`,
              path,
              access: { require: 'authenticated', redirectTo: loginPageOf(app.auth) },
              sitemap: false,
              meta: {
                ...(app.languages?.default === undefined ? {} : { lang: app.languages.default }),
                title: words(title),
                robots: 'noindex',
              },
              components: DRAWN_TYPES.map((type) => ({ type })),
            } as Page,
            kind
          )
      )
    : []

/** `app` with the pages of {@link builtInOrganizationPages}; the same object when there are none. */
export const withBuiltInOrganizationPages = <A extends App>(
  app: A,
  words: OrganizationPageWords
): A => {
  const added = builtInOrganizationPages(app, words)
  return added.length === 0 ? app : { ...app, pages: [...(app.pages ?? []), ...added] }
}
