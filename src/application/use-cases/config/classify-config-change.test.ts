/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the `--watch` reload CLASSIFIER.
 *
 * The seam under test is
 * `src/application/use-cases/config/classify-config-change.ts`, exporting:
 *
 * ```ts
 * export const classifyConfigChange = (
 *   oldApp: App,
 *   newApp: App
 * ): { readonly kind: 'hot' } | { readonly kind: 'restart'; readonly reason: string } => …
 * ```
 *
 * ## What it decides, and why the decision is worth a module
 *
 * A `--watch` reload that restarts costs a full server teardown — stop the
 * listener, wait for the port to be released, rebuild everything, rebind. Most
 * saves do not need any of that: changing a page's text, a translation string
 * or a theme token only changes what the request handler RENDERS, and a handler
 * can be swapped into a live `Bun.serve` listener without the socket ever
 * closing. Some saves genuinely do need the teardown, because the boot path
 * installs things that are not idempotent — a cron scheduler, the AI
 * `LISTEN`/`NOTIFY` clients, and Better Auth's route table, whose shape is
 * decided by which plugins the config asks for.
 *
 * So the reload path needs to answer one question per save: is this one of the
 * cheap ones? That question is pure — two decoded `App` values in, a verdict
 * out — which is why it lives here rather than inside `reloadServer`, where it
 * could only be exercised by spawning a process and editing a file.
 *
 * ## The two key sets
 *
 * HOT (render-only, safe to swap into the live listener):
 *   `pages`, `components`, `languages`, `forms`, `design`, `theme`,
 *   `redirects`, `links`
 *
 * RESTART (the boot path installed something that cannot be re-run in place):
 *   `tables`, `automations`, `auth`, `agents`, `connections`, `env`,
 *   `analytics`, `buckets`
 *
 * THE RESTART SET IS THE CLOSED ONE; HOT IS THE DEFAULT. Everything outside it
 * swaps in place — the top-level metadata keys (`name`, `version`,
 * `description`, `badge`) included, since metadata installs nothing a boot
 * would have to re-install and paying a teardown for a one-word `description`
 * edit would be pure cost. The predicate is membership of the restart set, not
 * of the hot list, or every key added to `AppSchema` later would silently
 * become a restart.
 *
 * Two further properties of the verdict that the tests below pin deliberately:
 *
 *  - It is decided by COMPARING THE DECODED APPS, never by looking at which
 *    file changed. A split config puts `tables` in `config/tables.ts` on one
 *    project and inline in `app.json` on the next, so a filename-based rule
 *    would classify the same edit differently in two repositories.
 *
 *  - RESTART WINS. A save that touches both a hot key and a restart key is a
 *    restart: the hot half would be applied by the restart anyway, whereas
 *    hot-swapping a config whose `tables` changed would leave the schema and
 *    the running server disagreeing.
 *
 * `reason` names the key that FORCED the restart — the token the watcher
 * prints in `[watch] Config changed (tables) — full restart…`, so the operator
 * can see why this particular save cost them a teardown when the last one did
 * not.
 *
 * ## The import is a plain one
 *
 * `loadClassifyConfigChange` is a thin seam every test calls through; it adds
 * no indirection over the static import.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  classifyConfigChange,
  type ConfigChangeVerdict,
} from '@/application/use-cases/config/classify-config-change'
import { AppSchema, type App } from '@/domain/models/app'

type ClassifyConfigChange = (oldApp: App, newApp: App) => ConfigChangeVerdict

const loadClassifyConfigChange = async (): Promise<ClassifyConfigChange> => classifyConfigChange

/** Decode a raw config exactly as `sovrium start` does — the classifier only
 *  ever sees decoded Apps, so the fixtures must be decoded too. */
const decode = (raw: unknown): App => Schema.decodeUnknownSync(AppSchema)(raw)

/** A side-effect-free automation action body, reused by the automation fixtures. */
const NOOP_ACTION = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { ok: true } }' },
} as const

const pageServing = (text: string) => ({
  name: 'home',
  path: '/',
  components: [{ type: 'text', content: text }],
})

const BASE = {
  name: 'classify-app',
  pages: [pageServing('Hello')],
} as const

/** BASE plus a full `languages` block whose only variable is the French copy. */
const withLanguages = (frGreeting: string) => ({
  ...BASE,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
    ],
    translations: { en: { greeting: 'Hello' }, fr: { greeting: frGreeting } },
  },
})

/** BASE plus one cron automation, whose only variable is the schedule. */
const cronAt = (expression: string) => ({
  ...BASE,
  automations: [
    {
      name: 'nightly',
      trigger: { type: 'cron', expression },
      actions: [NOOP_ACTION],
    },
  ],
})

/** BASE plus an `auth` block declaring exactly the given strategies. */
const authWith = (strategies: ReadonlyArray<{ readonly type: string }>) => ({
  ...BASE,
  auth: { strategies },
})

/** BASE plus one table — the canonical structural change. */
const withContactsTable = {
  ...BASE,
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

describe('classifyConfigChange', () => {
  test('two identical configs are a hot swap', async () => {
    const classifyConfigChange = await loadClassifyConfigChange()

    // The everyday format-on-save: the bytes were rewritten, the config says
    // exactly what it said before. Nothing needs re-installing.
    const verdict = classifyConfigChange(decode(BASE), decode(BASE))

    expect(verdict.kind).toBe('hot')
  })

  test('a top-level metadata edit is a hot swap', async () => {
    const classifyConfigChange = await loadClassifyConfigChange()

    // `description` is in neither published list, and the rule is that the
    // RESTART set is the closed one — so it swaps. A CLI start watch spec
    // exercises this case end to end: exactly one `[server] listening on` line.
    const verdict = classifyConfigChange(decode(BASE), decode({ ...BASE, description: 'edited' }))

    expect(verdict.kind).toBe('hot')
  })

  test('a page content edit is a hot swap', async () => {
    const classifyConfigChange = await loadClassifyConfigChange()

    const verdict = classifyConfigChange(
      decode(BASE),
      decode({ ...BASE, pages: [pageServing('Bonjour')] })
    )

    expect(verdict.kind).toBe('hot')
  })

  test('an i18n translation-string edit is a hot swap', async () => {
    const classifyConfigChange = await loadClassifyConfigChange()

    // Only the French copy changed. Nothing about the language SET moved, and
    // even if it had, translations are read at render time.
    const verdict = classifyConfigChange(
      decode(withLanguages('Bonjour')),
      decode(withLanguages('Salut'))
    )

    expect(verdict.kind).toBe('hot')
  })

  test('adding a table forces a full restart, naming `tables`', async () => {
    const classifyConfigChange = await loadClassifyConfigChange()

    const verdict = classifyConfigChange(decode(BASE), decode(withContactsTable))

    // A new table means new columns and new record routes; the running server
    // was built without either.
    expect(verdict.kind).toBe('restart')
    if (verdict.kind === 'restart') expect(verdict.reason).toBe('tables')
  })

  test('changing an automation forces a full restart', async () => {
    const classifyConfigChange = await loadClassifyConfigChange()

    // The cron scheduler is not idempotent: hot-swapping the handler would
    // leave the OLD schedule armed alongside the new one.
    const verdict = classifyConfigChange(decode(cronAt('0 0 * * *')), decode(cronAt('0 6 * * *')))

    expect(verdict.kind).toBe('restart')
    if (verdict.kind === 'restart') expect(verdict.reason).toBe('automations')
  })

  test('toggling an auth strategy forces a full restart', async () => {
    const classifyConfigChange = await loadClassifyConfigChange()

    // Better Auth decides its ROUTE TABLE from the plugin set at construction
    // time, so a strategy added here is a set of endpoints the live server
    // does not have.
    const verdict = classifyConfigChange(
      decode(authWith([{ type: 'emailAndPassword' }])),
      decode(authWith([{ type: 'emailAndPassword' }, { type: 'magicLink' }]))
    )

    expect(verdict.kind).toBe('restart')
    if (verdict.kind === 'restart') expect(verdict.reason).toBe('auth')
  })

  test('a save touching both a hot key and a restart key restarts', async () => {
    const classifyConfigChange = await loadClassifyConfigChange()

    // `pages` alone would be hot (asserted above, so this case is not
    // vacuous). Paired with `tables` the verdict must flip: restart wins, and
    // the reason names the key that forced it, not the harmless one.
    const verdict = classifyConfigChange(
      decode(BASE),
      decode({ ...withContactsTable, pages: [pageServing('Bonjour')] })
    )

    expect(verdict.kind).toBe('restart')
    if (verdict.kind === 'restart') expect(verdict.reason).toBe('tables')
  })
})

/** BASE with one identity provider, under `id`. */
const provider = (id: string) => ({
  ...BASE,
  env: [{ key: 'ENTRA_CLIENT_SECRET' }],
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    sso: [
      {
        id,
        type: 'oidc',
        label: 'Clinic account',
        oidc: {
          issuer: 'https://idp.example',
          clientId: 'app',
          clientSecret: '$env.ENTRA_CLIENT_SECRET',
        },
      },
    ],
  },
})

/** BASE with one declared variable whose default is `value`. */
const withEnv = (value: string) => ({
  ...BASE,
  env: [{ key: 'ENTRA_CLIENT_SECRET', default: value }],
})

/**
 * The census behind the realtime grant check: it judges an open connection's
 * session by the providers of the `app` the connection subscribed with, never
 * a reloaded one. That stands only while a change of `auth` or `env` restarts
 * the server, which drops every socket.
 */
describe('the realtime grant check reads the app it subscribed with', () => {
  const GRANT_CHECK = join(
    import.meta.dir,
    '../../../presentation/api/tables/subscription-grant.ts'
  )

  test('while it reads the captured app, a change of auth or env restarts the server', () => {
    const source = readFileSync(GRANT_CHECK, 'utf8')
    expect(source).toContain('sessionLimitsOf(app.auth, buildEnvLookup(app.env, requestEnv(c)))')
    expect(
      classifyConfigChange(decode(provider('entra-id')), decode(provider('clinic-entra')))
    ).toEqual({
      kind: 'restart',
      reason: 'auth',
    })
    expect(classifyConfigChange(decode(withEnv('a')), decode(withEnv('b')))).toEqual({
      kind: 'restart',
      reason: 'env',
    })
  })
})
