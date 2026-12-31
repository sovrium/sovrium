/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test, expect } from 'bun:test'
import { consoleRedirects } from '@/admin/config/redirects'
import { renderManualArticle } from '@/application/use-cases/admin/docs-manual'
import { resolveAdminPresetApp } from '@/infrastructure/assets/admin-preset'
import { embeddedDocPaths } from '@/infrastructure/assets/embedded-docs'
import { SECTIONS } from './sections'
import {
  catalogedComponentTypes,
  componentType,
  componentTypeDirectiveKey,
  componentTypeOfDirectiveKey,
} from './sections/component-directives'

/**
 * The console's FULL page inventory: no prune removes a PAGE from the preset
 * (the platform sign-in prune removes controls inside pages), so the resolved
 * preset is the inventory whatever this test process's environment holds.
 */
const fullConsoleInventory = (): ReturnType<typeof resolveAdminPresetApp> => resolveAdminPresetApp()

/**
 * The manual's structural contract.
 *
 * A fragment is prose on disk and a manifest is data in TypeScript; nothing in
 * the type system connects the two, so every claim one makes about the other is
 * asserted here. `tsc` already catches a fragment that MOVED — the manifest
 * imports it — but not one that was written and never registered, nor a
 * directive naming a schema the manifest does not carry.
 */

/**
 * Whether a repo-relative path is prose the manual is made of.
 *
 * TWO shapes, and the filename is the whole distinction — the same predicate
 * `isManualPath` in `scripts/lib/docs-corpus.ts` applies, restated here so the
 * test does not import a script:
 *
 *   - a `*.docs.md` anywhere under `src/`, beside the code it documents;
 *   - any `.md` under `src/docs/`, a cross-cutting article belonging to no
 *     one feature.
 *
 * An ordinary `.md` dropped anywhere else under `src/` is neither, and stays
 * out of the denominator: an internal note beside a schema is not an article,
 * and admitting it would make this test demand a manifest row for it.
 */
const isManual = (path: string): boolean =>
  path.endsWith('.docs.md') || (path.startsWith('src/docs/') && path.endsWith('.md'))

/** Every documentation file under `src/`, as repo-relative POSIX paths. */
const fragmentPaths = (): readonly string[] => {
  const out: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (isManual(full)) out.push(full)
    }
  }
  walk('src')
  return out.sort()
}

/** Whether an article's fragment is a cross-cutting one under `src/docs/`. */
const isCrossCutting = (article: { readonly body: string }): boolean =>
  article.body.includes('/src/docs/') && !article.body.endsWith('.docs.md')

const articles = SECTIONS.flatMap((section) => section.articles)

/**
 * The fragment on disk an article's `body` points at.
 *
 * `body` is an absolute path in dev and a `/$bunfs/…` one in the binary, so the
 * repo-relative form is recovered from the LAST `/src/` segment and the
 * absolute one is kept as the fallback.
 *
 * The cut is at `/src/` rather than at a layer name on purpose. An earlier form
 * cut at `/domain`, which does not occur in `src/cli/commands/cli.docs.md` at
 * all: `indexOf` returns -1, `slice(-1)` takes the last CHARACTER, and the
 * candidate becomes the nonsense `srcd`. That did not fail — the fallback
 * caught it and every assertion ran against the absolute path, which exists.
 * A helper that answers correctly by the wrong route is one tree away from
 * answering incorrectly, so it cuts at the root every fragment shares.
 */
const pathOf = (article: { readonly body: string }): string => {
  const index = article.body.lastIndexOf('/src/')
  const relative = index === -1 ? article.body : article.body.slice(index + 1)
  return existsSync(relative) ? relative : article.body
}

/**
 * The `sovrium:options` identifiers a fragment's directives name.
 *
 * The character class is the ENGINE's, `[A-Za-z0-9_$.:-]` — including the colon
 * and the hyphen, which is what a `type:<name>` key is spelled with. A narrower
 * class here does not fail: it captures `type` and quietly drops the rest, so
 * every assertion about a type-keyed directive passes over nothing at all.
 */
const directivesIn = (path: string): readonly string[] =>
  [...readFileSync(path, 'utf8').matchAll(/<!--\s*sovrium:options\s+([A-Za-z0-9_$.:-]+)/g)].map(
    (match) => match[1] ?? ''
  )

/**
 * Every `/_admin…` route an article names, in a code span.
 *
 * The console's page inventory is prose in two fragments and data in the
 * preset, and no directive can expand one from the other — `sovrium:options`
 * renders a SCHEMA node's options, and a page list is neither. So the table is
 * hand-written and reconciled here instead, which is the condition ADR-035's
 * placement rule puts on a hand-written inventory.
 *
 * `{param}` and `<param>` are normalised to `:param`: an article addresses a
 * route the way a reader types it, and the config declares the same route the
 * way the router matches it. A query string is dropped — `/_admin/users?tab=…`
 * names the page at `/_admin/users`, and the path is what the router serves.
 *
 * A span ENDING IN `/` is a prefix rather than a route — `/_admin/**` naming
 * the subtree the mount owns, `/_admin/` beside `/api/` and `/assets/` in the
 * list of prefixes locale routing leaves alone. Neither is a claim about a
 * page, and reading them as one would fail this test on prose that is right.
 */
const adminRoutesNamedInText = (text: string): readonly string[] =>
  [...text.matchAll(/`(\/_admin(?:\/[^`\s]*)?)`/g)]
    .map((match) =>
      (match[1] ?? '')
        .replaceAll(/\{(\w+)\}|<(\w+)>/g, (_, brace, angle) => `:${brace ?? angle}`)
        .replace(/\?.*$/, '')
    )
    .filter((route) => !route.endsWith('/') && !route.endsWith('/**'))

const adminRoutesNamedIn = (path: string): readonly string[] =>
  adminRoutesNamedInText(readFileSync(path, 'utf8'))

/**
 * Retired console addresses an article names on purpose, which the console now
 * answers with a `404` rather than a redirect — the upgrade guide telling a
 * reader that a page is gone. Each one is a CLAIM, not an exemption: the test
 * holds it named by some article, served by nothing, and redirected by nothing,
 * so a page that comes back, or a redirect added for it, fails here until the
 * row is removed.
 */
const REMOVED_ROUTES: ReadonlySet<string> = new Set(['/_admin/design-system/ui-kit'])

/**
 * The named routes the console does not account for.
 *
 * A route an article names is accounted for when the console SERVES it, when
 * it is the `from` of a `consoleRedirects` rule (a retired address the console
 * still answers, with a `301` to its new one), or when it is a declared removal.
 * Anything else is a reader following a link to a `404` nobody meant.
 */
const unaccountedRoutes = (
  named: Iterable<string>,
  served: ReadonlySet<string>,
  redirected: ReadonlySet<string>,
  removed: ReadonlySet<string>
): readonly string[] =>
  [...named]
    .filter((route) => !served.has(route) && !redirected.has(route) && !removed.has(route))
    .toSorted()

describe('documentation structure', () => {
  test('every fragment on disk is registered by exactly one article', () => {
    // A fragment nobody registers is prose the `docs` verb can never print —
    // written, reviewed, committed, and unreachable. `tsc` cannot see it,
    // because nothing imports it.
    const registered = articles.map((article) => article.body)
    for (const fragment of fragmentPaths()) {
      const matches = registered.filter((body) => body.endsWith(fragment.replace(/^src\//, '')))
      expect(
        matches.length,
        `${fragment} is on disk but registered by ${matches.length} article(s)`
      ).toBe(1)
    }
  })

  test('every article body resolves to a fragment that exists', () => {
    for (const article of articles) {
      expect(existsSync(pathOf(article)), `${article.slug}: ${article.body}`).toBe(true)
    }
  })

  test('every registered article is in the EMBEDDED payload, not merely on disk', () => {
    // A different question from the one above, and the one that decides whether
    // `sovrium docs` works in the compiled binary. On disk is what a checkout
    // has; embedded is what a user has. A fragment registered and not embedded
    // renders in dev and throws `No embedded documentation at …` for everybody
    // running the binary — the exact failure mode nothing else here can see,
    // because in dev both paths resolve to the same file.
    const embedded = new Set(embeddedDocPaths())
    for (const article of articles) {
      const key = pathOf(article).replace(/^.*\/src\//, 'src/')
      expect(embedded.has(key), `${article.slug}: ${key} is not embedded`).toBe(true)
    }
  })

  test('an imported body is a PATH, not rendered HTML and not the source', () => {
    // THE ATTRIBUTE IS LOAD-BEARING AND THE SHIM CANNOT ENFORCE IT. On Bun
    // 1.4.2 the same specifier resolves three ways — no attribute renders the
    // markdown to HTML, `type: 'text'` gives the source, `type: 'file'` gives
    // a path — and all three satisfy `declare module '*.docs.md'`. Only the
    // path keeps the prose out of the boot path, so it is asserted here.
    for (const article of articles) {
      expect(article.body, `${article.slug} body is not a path`).toMatch(/\.md$/)
      expect(article.body, `${article.slug} body looks like rendered HTML`).not.toMatch(/^\s*</)
      expect(article.body, `${article.slug} body looks like markdown source`).not.toMatch(/^#\s/)
    }
  })

  test('no cross-cutting article carries a `sovrium:options` directive', () => {
    // THE PLACEMENT RULE, IN ITS OBSERVABLE FORM. A directive expands an
    // option table from the schema, and an option table inside a guide is that
    // option documented twice — once beside the property it belongs to, once
    // in a walkthrough that will not be re-read when the property changes.
    // Where one of these articles needs an option's values it names the
    // feature article instead, which stays right by construction.
    //
    // Asserted here rather than left to review because the failure is silent:
    // a directive in a guide renders a perfectly good table, and nothing about
    // the output says the same rows are already published elsewhere.
    const offenders = articles
      .filter(isCrossCutting)
      .filter((article) => directivesIn(pathOf(article)).length > 0)
      .map((article) => article.slug)
    expect(
      offenders,
      `cross-cutting article(s) carrying a directive: ${offenders.join(', ')}`
    ).toEqual([])

    // The finder is the one whose silence would pass this test vacuously, so
    // it is driven against a fragment that genuinely has directives.
    const withDirectives = articles.filter((article) => !isCrossCutting(article))
    expect(
      withDirectives.some((article) => directivesIn(pathOf(article)).length > 0),
      'no co-located fragment carries a directive — the finder reads nothing'
    ).toBe(true)
  })

  test('slugs are unique across the whole manual', () => {
    const slugs = articles.map((article) => article.slug)
    expect(new Set(slugs).size, `duplicate slug in ${slugs.join(', ')}`).toBe(slugs.length)
    const sectionSlugs = SECTIONS.map((section) => section.slug)
    expect(new Set(sectionSlugs).size).toBe(sectionSlugs.length)
  })

  test('orders are unique within a section and sections carry a tab', () => {
    for (const section of SECTIONS) {
      const orders = section.articles.map((article) => article.order)
      expect(new Set(orders).size, `duplicate order in ${section.slug}`).toBe(orders.length)
      expect(section.tab.length, `${section.slug} has no tab`).toBeGreaterThan(0)
      expect(section.title.length, `${section.slug} has no title`).toBeGreaterThan(0)
    }
  })

  test('a type-keyed directive names a catalogued component type', () => {
    // A component type is not an exported schema — the struct is assembled
    // inside `buildComponentUnion` and never named — so `documents` cannot hold
    // an import for it and `tsc` cannot check the name. This is that check:
    // every `type:<name>` a fragment writes must round-trip to a catalogued
    // type.
    for (const type of catalogedComponentTypes())
      expect(componentTypeOfDirectiveKey(componentTypeDirectiveKey(type)), type).toBe(type)
    expect(componentTypeOfDirectiveKey('type:not-a-type')).toBe(undefined)
    expect(() => componentType('not-a-type')).toThrow(/No catalogued component type/)

    // A hyphenated catalogued name is the case the old `type.<name>` spelling
    // could not carry, and the one the engine's widened charset exists for.
    expect(componentTypeDirectiveKey('record-field')).toBe('type:record-field')

    for (const article of articles)
      for (const id of directivesIn(pathOf(article)))
        if (id.startsWith('type:'))
          expect(componentTypeOfDirectiveKey(id), `${article.slug}: ${id}`).toBeDefined()
  })

  test('every directive identifier is carried by its article documents', () => {
    // The directive names a schema by STRING and the manifest carries it by
    // VALUE. Nothing but this test connects the two, so a renamed export
    // would leave the fragment asking for a table that can never be expanded.
    for (const article of articles) {
      const named = directivesIn(pathOf(article))
      expect(
        article.documents.length,
        `${article.slug}: ${named.length} directive(s), ${article.documents.length} document(s)`
      ).toBe(named.length)
      for (const value of article.documents) {
        expect(value, `${article.slug}: a document is undefined — a deleted export?`).toBeDefined()
      }
    }
  })

  test('every article renders, so `sovrium docs --full` cannot refuse', () => {
    // Being carried is not enough: a directive naming an array or a union of
    // scalars expands to an empty table, which the renderer refuses — and the
    // refusal surfaced only as a crash of `sovrium docs --full`.
    for (const article of articles) {
      const rendered = renderManualArticle({
        article,
        body: readFileSync(pathOf(article), 'utf8'),
        behaviour: [],
      })
      expect(rendered.ok ? 'ok' : String(rendered.error), article.slug).toBe('ok')
    }
  })

  test('a malformed :::details block in a fragment is refused, naming the fragment', () => {
    // The real fragments pass the test above; this pins that the same render
    // path refuses a fold that would swallow the rest of the page.
    const article = articles.find((candidate) => !isCrossCutting(candidate)) ?? articles[0]
    if (article === undefined) throw new Error('the manual registers no article')
    const body = `${readFileSync(pathOf(article), 'utf8')}\n:::details Never closed\nBody.\n`
    const rendered = renderManualArticle({ article, body, behaviour: [] })
    expect(rendered.ok).toBe(false)
    expect(rendered.ok ? '' : String(rendered.error)).toContain(pathOf(article))
  })

  test('every cited story id resolves to exactly one heading', () => {
    const headings = new Map<string, number>()
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name.endsWith('.md'))
          for (const match of readFileSync(full, 'utf8').matchAll(
            /^#{2,3}\s+(US-[A-Z][A-Z0-9-]+):/gm
          ))
            headings.set(match[1] ?? '', (headings.get(match[1] ?? '') ?? 0) + 1)
      }
    }
    // Every persona folder (`as-*`), read off the tree rather than listed: a
    // hand-kept list missed `as-business-owner/` when it arrived.
    const personas = readdirSync('docs/user-stories', { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && entry.name.startsWith('as-')
    )
    expect(personas.length).toBeGreaterThanOrEqual(4)
    for (const persona of personas) walk(join('docs/user-stories', persona.name))

    for (const article of articles)
      for (const story of article.stories)
        expect(headings.get(story), `${article.slug} cites ${story}`).toBe(1)
  })

  test('a story is cited by at most one article', () => {
    // The coverage analysis reads this from the other end — every implemented
    // story cited exactly once. Two articles claiming one story would make the
    // Behaviour block appear twice and the count disagree with itself.
    const owner = new Map<string, string>()
    for (const article of articles)
      for (const story of article.stories) {
        expect(owner.get(story), `${story} cited by ${owner.get(story)} and ${article.slug}`).toBe(
          undefined
        )
        owner.set(story, article.slug)
      }
  })

  // Resolves the console the binary serves and reads every fragment, so it needs headroom on CI.
  test('the admin route inventory matches the console the binary actually serves', () => {
    // THE CONDITION ON A HAND-WRITTEN INVENTORY. The console's pages are data —
    // `resolveAdminPresetApp().pages[].path` — and its documentation is prose,
    // and no `sovrium:options` directive can bridge them: that directive expands
    // a SCHEMA node's options, and a page list is not one. So the two articles
    // that document the console carry the inventory by hand, and this is what
    // makes a renamed, added or deleted page fail the build instead of leaving a
    // table that describes a console nobody serves any more.
    //
    // Reconciled in BOTH directions, because each catches a different defect. A
    // route named and not served is a reader following a link to a 404. A route
    // served and named nowhere is a surface that ships in every binary with no
    // documentation at all — which is how `/_admin/links`, `/_admin/env`,
    // `/_admin/decisions`, `/_admin/organisation` and `/_admin/changelog` came
    // to be undocumented while the published article looked complete.
    const declared = new Set(
      (fullConsoleInventory().pages ?? []).map((page) =>
        page.path === '/' ? '/_admin' : `/_admin${page.path}`
      )
    )
    const named = new Set(articles.flatMap((article) => adminRoutesNamedIn(pathOf(article))))

    // Both finders drive a real corpus. A reader that returned nothing would
    // satisfy every assertion below by having nothing to assert about.
    expect(declared.size, 'the preset declares no pages — is it embedded?').toBeGreaterThan(30)
    expect(
      named.size,
      'no fragment names a console route — has the matcher rotted?'
    ).toBeGreaterThan(30)

    // The retired addresses come from the module the mount answers them from,
    // never from a copy: a rule deleted there makes the guide's row fail here.
    const redirected = new Set(consoleRedirects.map((rule) => `/_admin${rule.from}`))
    expect(redirected.size, 'the console declares no redirects — moved?').toBeGreaterThan(5)

    for (const route of unaccountedRoutes(named, declared, redirected, REMOVED_ROUTES))
      expect(
        route,
        `an article names ${route}, which the console neither serves nor redirects`
      ).toBe('')

    // A declared removal is a claim the console answers `404`: still named,
    // and neither served nor redirected.
    for (const route of REMOVED_ROUTES) {
      expect(named.has(route), `${route} is a declared removal no article names`).toBe(true)
      expect(declared.has(route), `${route} is a declared removal the console serves`).toBe(false)
      expect(redirected.has(route), `${route} is a declared removal the console redirects`).toBe(
        false
      )
    }
    for (const route of [...declared].toSorted())
      expect(named.has(route), `${route} is served and no article names it`).toBe(true)
  }, 30_000)

  test('a named console route that is neither served nor redirected still fails', () => {
    // The canary for the relaxation above: accepting redirect sources must not
    // accept everything. A typo of a retired address, a typo of a served one,
    // and a parameterised source spelled the way the guide spells it.
    const served = new Set(['/_admin/records', '/_admin/records/:table'])
    const redirected = new Set(['/_admin/tables', '/_admin/tables/:table'])
    const removed = new Set(['/_admin/design-system/ui-kit'])
    const routes = adminRoutesNamedInText(
      [
        '| `/_admin/records` | `/_admin/tables/<table>` |',
        'see `/_admin/records/{table}?tab=access`, `/_admin/tabels`, `/_admin/recrods`',
        'and `/_admin/design-system/ui-kit`, under `/_admin/`.',
      ].join('\n')
    )
    expect(routes).toEqual([
      '/_admin/records',
      '/_admin/tables/:table',
      '/_admin/records/:table',
      '/_admin/tabels',
      '/_admin/recrods',
      '/_admin/design-system/ui-kit',
    ])
    expect(unaccountedRoutes(routes, served, redirected, removed)).toEqual([
      '/_admin/recrods',
      '/_admin/tabels',
    ])
  })
})
