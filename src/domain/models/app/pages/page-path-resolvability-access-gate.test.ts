/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A SIBLING of `page-path-resolvability.test.ts`: that file pins whether a path
 * is declared, this one whether an anonymous visitor may read the page it
 * names.
 */

import { describe, expect, test } from 'bun:test'
import { resolvesToDeclaredPage, resolvesToPublicDeclaredPage } from './page-path-resolvability'
import type { App, Page } from '@/domain/models/app'

const makePage = (path: string, overrides: Partial<Page> = {}): Page =>
  ({ name: path, path, components: [], ...overrides }) as Page

const makeApp = (pages: readonly Page[], languageCodes?: readonly string[]): App =>
  ({
    name: 'test-app',
    pages,
    ...(languageCodes
      ? {
          languages: {
            default: languageCodes[0],
            supported: languageCodes.map((code) => ({ code })),
          },
        }
      : {}),
  }) as App

const BILINGUAL = ['en', 'fr'] as const

/**
 * The access gate every canonicalizing redirect target must ALSO pass (the
 * slash-free URL normalisation rule).
 *
 * `resolvesToDeclaredPage` answers "is this path declared". A redirect asks
 * more: a page no anonymous visitor may read answers like an undeclared path,
 * 404 (standing rule S1). `resolvesToPublicDeclaredPage` is the same two-pass
 * resolution with `isPublicPage` applied to whichever page matched.
 *
 * The E2E specs pin the wire behaviour. These pin the predicate's boundaries,
 * which a live request probes clumsily: every `access` SHAPE, the gate
 * surviving the language-stripping pass, the gate reaching the
 * `contentDir.index` base-path fallback, and that the gate is ADDITIVE.
 * `resolvesToDeclaredPage` must keep its ungated meaning, because the
 * normalizer's "a path that resolves WITH its slash is served, never stripped"
 * guard needs it: gating that one would strip an author's own gated `/docs/`
 * page toward a path it never declared.
 */
describe('resolvesToPublicDeclaredPage — the access gate on a redirect target', () => {
  test('should accept a page with no access declared', () => {
    // GIVEN: the default — `access` omitted means public
    const app = makeApp([makePage('/'), makePage('/manifesto')])

    // WHEN/THEN: an ordinary marketing page keeps its canonicalization
    expect(resolvesToPublicDeclaredPage(app, '/manifesto')).toBe(true)
  })

  test.each([
    ['role array', ['admin'] as const],
    ['authenticated', 'authenticated' as const],
    ['extended require + redirectTo', { require: 'authenticated', redirectTo: '/login' } as const],
  ])('should REJECT a page gated by %s', (_label, access) => {
    // GIVEN: a page that is not anonymously readable, in each of the three
    //        `access` shapes the schema accepts
    const app = makeApp([makePage('/'), makePage('/vault', { access } as Partial<Page>)])

    // WHEN/THEN: no redirect may be emitted toward it. The `redirectTo` shape is
    // rejected too, deliberately: its declaredness is already disclosed by the
    // shipped login bounce, but special-casing it would put access-policy
    // reasoning back into the routing layer, which is exactly what gating on the
    // pure `isPublicPage` predicate avoids.
    expect(resolvesToPublicDeclaredPage(app, '/vault')).toBe(false)
  })

  test.each([
    ['all', 'all' as const],
    ['extended require all', { require: 'all' } as const],
  ])('should accept a page explicitly opened to everyone via %s', (_label, access) => {
    // GIVEN: a page that spells out its public access rather than omitting it
    const app = makeApp([makePage('/'), makePage('/pricing', { access } as Partial<Page>)])

    // WHEN/THEN: spelling it out must not cost the page its canonicalization
    expect(resolvesToPublicDeclaredPage(app, '/pricing')).toBe(true)
  })

  test('should apply the gate through the language-stripping pass', () => {
    // GIVEN: a bilingual app declaring ONE locale-agnostic gated page
    const app = makeApp(
      [makePage('/'), makePage('/secret', { access: ['admin'] } as Partial<Page>)],
      BILINGUAL
    )

    // WHEN/THEN: the second pass strips `/fr` and finds the same gated page, so
    // the gate travels with it.
    expect(resolvesToDeclaredPage(app, '/fr/secret')).toBe(true)
    expect(resolvesToPublicDeclaredPage(app, '/fr/secret')).toBe(false)
  })

  test('should apply the gate through the contentDir.index base-path fallback', () => {
    // GIVEN: a gated collection whose BASE PATH resolves only via the `contentDir.index` convention
    //        index fallback, not via the page pattern
    const app = makeApp(
      [
        makePage('/'),
        makePage('/en/handbook/:slug', {
          access: ['admin'],
          contentDir: { directory: 'content/handbook', slugFrom: 'filename', index: 'welcome' },
        } as Partial<Page>),
      ],
      BILINGUAL
    )

    // WHEN/THEN: the base path resolves, and it is gated too. This is the
    // resolution path with no direct pattern match, so the gate has to reach
    // the index fallback as well as `findMatchingRoute`.
    expect(resolvesToDeclaredPage(app, '/en/handbook')).toBe(true)
    expect(resolvesToPublicDeclaredPage(app, '/en/handbook')).toBe(false)
  })

  test('should reject a path that is declared nowhere', () => {
    // GIVEN: any app
    const app = makeApp([makePage('/'), makePage('/manifesto')])

    // WHEN/THEN: undeclared stays false — the gate narrows the predicate, it
    // never widens it
    expect(resolvesToPublicDeclaredPage(app, '/nope')).toBe(false)
  })

  test('should leave resolvesToDeclaredPage UNGATED', () => {
    // GIVEN: a gated page
    const app = makeApp([makePage('/'), makePage('/vault', { access: ['admin'] } as Partial<Page>)])

    // WHEN/THEN: the original predicate keeps answering "is it declared". The
    // normalizer's guard for a path authored WITH its trailing slash calls this
    // one, and it must stay ungated: a gated page authored at `/docs/` has to
    // pass straight through to the renderer's own 404, never be stripped toward
    // a path its author never declared.
    expect(resolvesToDeclaredPage(app, '/vault')).toBe(true)
  })
})
