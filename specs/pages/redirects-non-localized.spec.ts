/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for URL redirects — non-localized targets (`redirects[].localizeTarget`).
 *
 * User Story: US-PAGES-REDIRECTS-NON-LOCALIZED
 * Schema: src/domain/models/app/redirects/index.ts
 *
 * DEC-069. `localizeTarget: false` opts a rule's target out of locale
 * inheritance, so a target outside the language namespace is emitted verbatim.
 *
 * `to` inherits the language matched by `from`, unconditionally. That is right
 * for the common case and wrong for a target that has no locale: `/_admin/*`, a
 * webhook receiver, a health endpoint, an asset path. Without the
 * opt-out, `{ from: '/login', to: '/_admin/login' }` emits `/en/_admin/login`
 * and `/fr/_admin/login`, both 404.
 *
 * They use the JSON-config + CLI path deliberately: `localizeTarget` is
 * exercised exactly as an operator authors it — a config file handed to
 * `sovrium start` and `sovrium validate` — rather than through the typed helper.
 */

/**
 * Give a spawned CLI server its own SQLite file, beside its own config.
 *
 * `startCliWithConfigFile` isolates the LOCK dir per instance "to allow parallel
 * test workers" but not the database, so every server it spawns otherwise lands
 * on the same zero-config `./.sovrium/database.db` (resolved against the CHILD's
 * cwd, not the config). Under `fullyParallel`, the servers in this file boot
 * simultaneously and race each other's schema-init DDL. `createTempConfigFile`
 * already hands back a path inside its own `mkdtemp` dir, so pointing the DB at
 * that same dir isolates it for free — and `cleanupTempConfigFile` removes the
 * whole directory, so the database is cleaned up with the config.
 */
const isolatedDbFor = (configPath: string): string =>
  `file:${configPath.slice(0, configPath.lastIndexOf('/'))}/database.db`

test.describe('US-PAGES-REDIRECTS-NON-LOCALIZED: Retire a localized URL that points at a non-localized surface', () => {
  // ==========================================================================
  // US-PAGES-REDIRECTS-NON-LOCALIZED — DEC-069
  //
  // `to` inherits the language matched by `from`, unconditionally. That is right
  // for the common case and wrong for a target that has no locale: `/_admin/*`,
  // a webhook receiver, a health endpoint, an asset path. Without the
  // opt-out, `{ from: '/login', to: '/_admin/login' }` emits `/en/_admin/login`
  // and `/fr/_admin/login`, both 404.
  //
  // These use the JSON-config + CLI path deliberately: `localizeTarget` is
  // exercised as an operator would author it, through `sovrium start` and
  // `sovrium validate`, rather than through the typed helper.
  // ==========================================================================

  test(
    'APP-PAGES-REDIRECTS-013: localizeTarget false emits the authored target verbatim from every locale',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a bilingual app retiring a localized path that now lives on a
      // NON-localized surface
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-non-localized',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          redirects: [{ from: '/login', to: '/_admin/login', localizeTarget: false }],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Home' }],
            },
          ],
        }),
        'json'
      )

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          databaseUrl: isolatedDbFor(configPath),
        })

        try {
          // WHEN: the retired path is requested from each locale variant —
          // `from` must keep matching all of them, or the French visitor gets no
          // redirect at all, which is the failure the opt-out exists to avoid
          for (const from of ['/login', '/en/login', '/fr/login']) {
            const response = await fetch(`${server.url}${from}`, { redirect: 'manual' })

            // THEN: every one of them lands on the authored target VERBATIM —
            // no language prefix is grafted onto a surface that has no locale
            expect(response.status).toBe(301)
            expect(response.headers.get('location')).toBe('/_admin/login')
          }
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-PAGES-REDIRECTS-014: omitting localizeTarget preserves the locale-inheriting default exactly',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the same rule WITHOUT the opt-out. This is the guard that adding
      // the field changes nothing for every config that never asks for it —
      // the property most likely to be broken by the implementation itself.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-localized-default',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          redirects: [{ from: '/products/platform', to: '/' }],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Home' }],
            },
          ],
        }),
        'json'
      )

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          databaseUrl: isolatedDbFor(configPath),
        })

        try {
          // WHEN: a French visitor hits the retired path
          const response = await fetch(`${server.url}/fr/products/platform`, {
            redirect: 'manual',
          })

          // THEN: the target still inherits the matched locale — a French
          // visitor must not be dropped onto the English home page
          expect(response.status).toBe(301)
          expect(response.headers.get('location')).toBe('/fr/')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-PAGES-REDIRECTS-015: sovrium validate rejects localizeTarget on an absolute target',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: `localizeTarget: false` on an absolute target, where it is
      // meaningless — an absolute `to` already leaves the app and is emitted
      // verbatim, so the flag can only be a misunderstanding of what it does
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-absolute-localize-target',
          redirects: [{ from: '/status', to: 'https://status.example.com', localizeTarget: false }],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Home' }],
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it is rejected before boot, so the author learns the flag does
        // nothing here rather than shipping a config that quietly ignores it
        expect(result.exitCode).not.toBe(0)
        expect(`${result.stdout}${result.stderr}`).toMatch(/localizeTarget/i)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-PAGES-REDIRECTS-017: sovrium validate rejects a localizeTarget false target that equals its own from under a configured language code',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the shape an author reaches for after discovering that
      // `{ from: '/docs', to: '/en/docs' }` double-prefixes. Adding the opt-out
      // fixes THAT and creates something worse: `from` still matches every
      // locale variant, so a request to `/en/docs` matches and the verbatim
      // target sends it back to `/en/docs` — an infinite browser loop.
      const loopingPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-opt-out-self-loop',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          redirects: [{ from: '/docs', to: '/en/docs', localizeTarget: false }],
        }),
        'json'
      )

      // AND: the two opt-out shapes that must KEEP validating. The first is the rule an app with a
      // localized site declares, and the entire reason the flag exists. The second is odd (its
      // target is pinned to one locale) but does NOT loop, and the validator's job is to refuse
      // loops, not taste.
      const shippedPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-opt-out-controls',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          redirects: [
            { from: '/login', to: '/_admin/login', localizeTarget: false },
            { from: '/legacy', to: '/en/docs', localizeTarget: false },
          ],
        }),
        'json'
      )

      try {
        // WHEN: both configs are validated
        const looping = await captureCliCommand('validate', [loopingPath])
        const shipped = await captureCliCommand('validate', [shippedPath])

        // THEN: the self-loop is rejected, naming the offending path
        expect(looping.exitCode).not.toBe(0)
        expect(looping.stderr).toContain('/docs')

        // AND: neither control is caught. This half is the requirement, not a
        // courtesy: the check must be narrow enough to distinguish "target
        // equals from under some locale" from "target merely carries a locale".
        expect(shipped.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(loopingPath)
        await cleanupTempConfigFile(shippedPath)
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // It carries the pairing that matters most: the opt-out and the untouched default in ONE table,
  // so a change that makes a non-localized target work by weakening locale inheritance for
  // everything else fails here rather than shipping.
  // ==========================================================================
  test(
    'APP-PAGES-REDIRECTS-NON-LOCALIZED-REGRESSION: a non-localized target is emitted verbatim while the default still localizes',
    { tag: ['@regression', '@domain:pages'] },
    async () => {
      await test.step('APP-PAGES-REDIRECTS-013 / APP-PAGES-REDIRECTS-014: opt-out emits verbatim, default still inherits the locale', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'redirects-non-localized-regression',
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
            },
            redirects: [
              { from: '/login', to: '/_admin/login', localizeTarget: false },
              { from: '/products/platform', to: '/' },
            ],
            pages: [
              {
                id: '1',
                name: 'home',
                path: '/',
                components: [{ type: 'text', element: 'h1', content: 'Home' }],
              },
            ],
          }),
          'json'
        )

        try {
          const server = await startCliWithConfigFile(configPath, {
            port: 0,
            databaseUrl: isolatedDbFor(configPath),
          })

          try {
            const optedOut = await fetch(`${server.url}/fr/login`, { redirect: 'manual' })
            expect(optedOut.status).toBe(301)
            expect(optedOut.headers.get('location')).toBe('/_admin/login')

            const localized = await fetch(`${server.url}/fr/products/platform`, {
              redirect: 'manual',
            })
            expect(localized.status).toBe(301)
            expect(localized.headers.get('location')).toBe('/fr/')
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-PAGES-REDIRECTS-015: validate rejects localizeTarget on an absolute target', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'redirects-absolute-localize-target-regression',
            redirects: [
              { from: '/status', to: 'https://status.example.com', localizeTarget: false },
            ],
            pages: [
              {
                id: '1',
                name: 'home',
                path: '/',
                components: [{ type: 'text', element: 'h1', content: 'Home' }],
              },
            ],
          }),
          'json'
        )

        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}${result.stderr}`).toMatch(/localizeTarget/i)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      {
        const { bilingualLanguages } =
          await test.step('APP-PAGES-REDIRECTS-NON-LOCALIZED-REGRESSION-2: validate rejects the opt-out self-loop while the shipped opt-out rule still passes', async () => {
            const bilingualLanguages = {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
            }

            return { bilingualLanguages }
          })

        await test.step('APP-PAGES-REDIRECTS-017: an opt-out target equal to its own from under a locale is rejected', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'redirects-non-localized-regression-loop',
              languages: bilingualLanguages,
              redirects: [{ from: '/docs', to: '/en/docs', localizeTarget: false }],
            }),
            'json'
          )
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
            expect(exitCode).not.toBe(0)
            expect(stderr).toContain('/docs')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })

        await test.step('the shipped opt-out rule and a non-looping locale-pinned target both still validate', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'redirects-non-localized-regression-controls',
              languages: bilingualLanguages,
              redirects: [
                { from: '/login', to: '/_admin/login', localizeTarget: false },
                { from: '/legacy', to: '/en/docs', localizeTarget: false },
              ],
            }),
            'json'
          )
          try {
            const { exitCode } = await captureCliCommand('validate', [configPath])
            expect(exitCode).toBe(0)
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })
      }
    }
  )
})
