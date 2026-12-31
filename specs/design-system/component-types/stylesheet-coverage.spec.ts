/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { COMPONENT_CSS_GROUPS } from '@/infrastructure/css/generated-css-assets.generated'
import { compileBuiltinCSSNativeFree } from '@/infrastructure/css/native-free-compiler'
import { buildSourceCSS } from '@/infrastructure/css/source-css'
import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for stylesheet coverage — the stylesheet an app is served covers
 * the component types that app declares, and nothing it does not.
 *
 * Source story: docs/user-stories/as-developer/design-system/component-types/stylesheet-coverage.md
 *   → US-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-COVERAGE
 * Source: src/infrastructure/css/native-free-compiler.ts (`resolveNativeFreeCandidates`)
 *         src/infrastructure/css/generated-css-assets.generated.ts (`CORE_CSS_CANDIDATES`,
 *         `COMPONENT_CSS_GROUPS`, `BUILTIN_CSS_CANDIDATES`)
 *
 * WHAT IS GUARDED. The compiler is candidate-driven: a utility is emitted only
 * when its class is in the candidate list. That list is the core set plus the groups attributed to
 * the component types the app declares — the types the engine's own pages place (default home,
 * not-found, error) included in the core. Two things can go wrong with a
 * narrowed list, and each half of this file catches one:
 *
 *   - POSITIVE — a class a component really renders, in some runtime state
 *     nobody looked at (an open menu, a flipped month, a tooltip), is missing
 *     from the stylesheet. The element reaches the page with its class and
 *     nothing paints. `expectEveryRenderedClassStyled` catches it: after each
 *     state is opened, every class token in the document is checked against
 *     the served stylesheet, and a token is a FINDING only when the REFERENCE
 *     stylesheet — the full built-in corpus compiled under the app's own
 *     design — has a rule for it. Classes that are not utilities at all
 *     (`fc-*`, `recharts-*`, `ProseMirror`) have no reference rule and cannot
 *     be findings.
 *   - NEGATIVE — a type the app never declares still has its classes in the
 *     stylesheet. `expectUndeclaredTypeClassesAbsent` takes the classes the
 *     generator attributes to that type and to no declared type, keeps the
 *     ones the reference stylesheet compiles to a rule (a positive control:
 *     the method sees them), and requires the served stylesheet to have none.
 *
 * THE ORACLE USES AN EXPLICIT SEAM. The reference is compiled by
 * `compileBuiltinCSSNativeFree(source)`, which compiles the WHOLE built-in
 * candidate set. The app-free compile cannot serve: a compile resolved for no
 * app is the CORE set alone (so is the generic pre-compiled file), and a
 * reference built from it would hold no rule for any type-group class, so
 * every "reference rules for X-only classes" count would read 0 and the
 * positive check would pass vacuously. The source CSS is the app's own, so
 * the reference is "every recipe, under this design".
 *
 * EVERY SERVER COMPILES FRESH. The fixture hands each server the suite's
 * pre-compiled default stylesheet through `SOVRIUM_CSS_FILE`; that file is the
 * generic corpus and would mask the narrowing. `FRESH_CSS` empties the variable
 * (`options.env` is spread last), so what is measured is what the app compiles.
 *
 * RULE DETECTION. Both stylesheets are parsed by the browser's own CSS parser —
 * the served one through `document.styleSheets`, the reference through a
 * constructable `CSSStyleSheet` — and walked recursively through `@layer`,
 * `@media` and `@supports` blocks. A token has a rule when some selector
 * contains `.` + `CSS.escape(token)` followed by a selector boundary, so `p-2`
 * is not satisfied by `.p-20` or `.p-2\.5`. A class that only marks an element
 * for the rules of other classes (`group`, `peer`) needs none: `isMarker` tells
 * it from a missing style by the rules themselves.
 *
 * NO SNAPSHOT ASSERTIONS. Roles, attributes, class tokens and stylesheet rules.
 */

type Fixtures = { readonly page: Page } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery'
>

/** Compile fresh — never the suite's generic pre-compiled file. */
const FRESH_CSS = { env: { SOVRIUM_CSS_FILE: '' } } as const

const pageMeta = (title: string) => ({ lang: 'en-US', title, description: `${title} page` })

/** The content-versioned stylesheet every page links. */
const STYLESHEET_LINK = 'link[rel="stylesheet"][href^="/assets/output-"]'

// ---------------------------------------------------------------------------
// The oracle and the two helpers.
// ---------------------------------------------------------------------------

/** One reference compile per app object; a compile costs about a second. */
const referenceStylesheets = new WeakMap<object, Promise<string>>()

/**
 * The full built-in corpus compiled under this app's own design — the
 * stylesheet every class a component can render is judged against.
 */
const referenceStylesheet = (app: object): Promise<string> => {
  const cached = referenceStylesheets.get(app)
  if (cached) return cached
  const compiled = Effect.runPromise(
    compileBuiltinCSSNativeFree(buildSourceCSS(Schema.decodeUnknownSync(AppSchema)(app)))
  ).then((result) => result.css)
  referenceStylesheets.set(app, compiled)
  return compiled
}

/** Every class token on every element in the document, portaled popups included. */
const renderedClassTokens = (page: Page): Promise<readonly string[]> =>
  page.evaluate(() => [
    ...new Set(
      [...document.querySelectorAll('[class]')].flatMap((element) => [...element.classList])
    ),
  ])

/** One selector naming a class, and what follows the class in it. */
interface ClassUse {
  readonly selector: string
  readonly after: string
}

/**
 * Every selector naming each of `tokens`, for the tokens that have one — in the
 * document's own stylesheets when `css` is omitted, otherwise in `css` parsed
 * by the same browser.
 */
const usesOf = async (
  page: Page,
  tokens: readonly string[],
  css?: string
): Promise<ReadonlyMap<string, readonly ClassUse[]>> => {
  const found = await page.evaluate(
    ([candidates, source]) => {
      const sheets: CSSStyleSheet[] =
        source === undefined
          ? [...document.styleSheets]
          : [
              (() => {
                const sheet = new CSSStyleSheet()
                sheet.replaceSync(source)
                return sheet
              })(),
            ]
      const selectors: string[] = []
      const walk = (rules: CSSRuleList): void => {
        for (const rule of rules) {
          if ('selectorText' in rule) selectors.push(String(rule.selectorText))
          if ('cssRules' in rule) walk(rule.cssRules as CSSRuleList)
        }
      }
      for (const sheet of sheets) {
        try {
          walk(sheet.cssRules)
        } catch {
          // A cross-origin sheet cannot be read; none is linked here.
        }
      }
      const joined = `${selectors.join('\n')}\n`
      const continues = /[A-Za-z0-9_\\-]/
      return candidates.flatMap((token) => {
        const needle = `.${CSS.escape(token)}`
        const uses: { selector: string; after: string }[] = []
        let from = joined.indexOf(needle)
        while (from !== -1) {
          const next = from + needle.length
          if (!continues.test(joined.charAt(next))) {
            const end = joined.indexOf('\n', from)
            uses.push({
              selector: joined.slice(joined.lastIndexOf('\n', from) + 1, end),
              after: joined.slice(next, end),
            })
          }
          from = joined.indexOf(needle, from + 1)
        }
        return uses.length === 0 ? [] : [[token, uses] as const]
      })
    },
    [tokens, css] as const
  )
  return new Map(found)
}

/** Which of `tokens` have a rule, in the document's stylesheets or in `css`. */
const tokensWithRule = async (
  page: Page,
  tokens: readonly string[],
  css?: string
): Promise<readonly string[]> => [...(await usesOf(page, tokens, css)).keys()]

/** One escaped character of a selector: `\:`, or a code point such as `\32 `. */
const ESCAPED = /\\(?:([0-9a-f]{1,6})\s?|(.))/gi

/** The classes a selector names, unescaped. */
const classesIn = (selector: string): readonly string[] =>
  [...selector.matchAll(/\.((?:\\[0-9a-f]{1,6}\s?|\\.|[\w-])+)/gi)].map(([, name = '']) =>
    name.replace(ESCAPED, (_, code: string | undefined, plain: string) =>
      code === undefined ? plain : String.fromCodePoint(Number.parseInt(code, 16))
    )
  )

/**
 * Whether the class before `after` stands on an ancestor or a sibling of the
 * element the rule styles: a combinator follows it before its selector ends.
 * A class closed in a pseudo-class (`:is(:where(.group):hover *)`) is followed
 * out of its parentheses.
 */
const standsBeforeACombinator = (after: string): boolean => {
  // Neither an escaped character nor the text of an attribute holds a combinator.
  const plain = after.replace(ESCAPED, '_').replace(/\[[^\]]*\]/g, '')
  let depth = 0
  let ended = false
  for (const character of plain) {
    if (character === '(') depth += 1
    else if (character === ')') {
      if (depth === 0) ended = false
      else depth -= 1
    } else if (depth === 0 && !ended) {
      if (character === ',') ended = true
      else if (/[\s>+~]/.test(character)) return true
    }
  }
  return false
}

/**
 * Whether a class only MARKS an element for the rules of other classes and has
 * no style of its own to miss: `group`, `peer`, or the `embedded-form` of
 * `[.embedded-form_&]:mt-3`. Decided from the rules, never from a list of
 * names. In EVERY rule naming it, both hold:
 *
 *   - it stands on an ancestor or a sibling of the element styled, never on
 *     that element;
 *   - the rule is another class's, which names it: `group-hover:underline`
 *     names `group`. That is what tells it from `[&_svg]:size-4`, which also
 *     stands on an ancestor of what it styles but whose rule is its own, so
 *     that its absence is a missing style.
 *
 * One rule failing either makes the class a styled one.
 */
const isMarker = (token: string, uses: readonly ClassUse[]): boolean =>
  uses.every(
    ({ selector, after }) =>
      standsBeforeACombinator(after) &&
      classesIn(selector).some(
        (other) => other !== token && token.split('/').every((part) => other.includes(part))
      )
  )

/** What the reference styles of the classes the page renders, and what of it is not served. */
const stylesOfThePage = async (
  page: Page,
  app: object
): Promise<{ readonly expected: readonly string[]; readonly unstyled: readonly string[] }> => {
  const reference = await usesOf(
    page,
    await renderedClassTokens(page),
    await referenceStylesheet(app)
  )
  // A marker needs no rule of its own: the reference names it for some recipe
  // this app may not be served. The class whose rule it is, once rendered, is
  // still checked on its own token.
  const expected = [...reference]
    .filter(([token, uses]) => !isMarker(token, uses))
    .map(([token]) => token)
  const styled = new Set(await tokensWithRule(page, expected))
  return { expected, unstyled: expected.filter((token) => !styled.has(token)) }
}

/**
 * Every class the page renders that the reference stylesheet styles is styled
 * by the served stylesheet too. Call it with the runtime state OPEN — the
 * menu, the popup, the tooltip — since a portaled surface's classes are in the
 * document only while it is.
 */
async function expectEveryRenderedClassStyled(page: Page, app: object): Promise<void> {
  const { expected, unstyled } = await stylesOfThePage(page, app)
  // Control: the page renders real utilities, so an empty finding list below
  // is a statement about the stylesheet and not about an empty document.
  // A page of one heading and one paragraph renders 17 of them.
  expect(expected.length).toBeGreaterThanOrEqual(10)
  expect(unstyled, 'classes the reference styles and the served stylesheet does not').toEqual([])
}

/** Take every rule naming `token` out of the stylesheets of the document. */
const withoutRulesOf = async (page: Page, token: string): Promise<void> => {
  const uses = (await usesOf(page, [token])).get(token) ?? []
  await page.evaluate(
    (gone) => {
      const prune = (owner: CSSStyleSheet | CSSGroupingRule): void => {
        for (let index = owner.cssRules.length - 1; index >= 0; index -= 1) {
          const rule = owner.cssRules[index]
          if (rule === undefined) continue
          if ('selectorText' in rule && gone.includes(String(rule.selectorText))) {
            owner.deleteRule(index)
          } else if (rule instanceof CSSGroupingRule) prune(rule)
        }
      }
      for (const sheet of document.styleSheets) prune(sheet)
    },
    uses.map(({ selector }) => selector)
  )
}

/** Classes the generator attributes to `type` and to no type in `declared`. */
const classesExclusiveTo = (type: string, declared: readonly string[]): readonly string[] =>
  COMPONENT_CSS_GROUPS.filter(
    (group) => group.types.includes(type) && !group.types.some((t) => declared.includes(t))
  )
    .flatMap((group) => group.classes)
    .filter((token) => !token.startsWith('--'))

/**
 * No class attributed to an undeclared `type` is in the served stylesheet.
 * The candidates are first narrowed to the ones the REFERENCE compiles to a
 * rule — an identifier the engine never mints would be absent from any
 * stylesheet and prove nothing — and at least five must survive that control.
 */
async function expectUndeclaredTypeClassesAbsent(
  page: Page,
  app: object,
  type: string,
  declared: readonly string[]
): Promise<void> {
  const compilable = await tokensWithRule(
    page,
    classesExclusiveTo(type, declared),
    await referenceStylesheet(app)
  )
  expect(compilable.length, `reference rules for ${type}-only classes`).toBeGreaterThanOrEqual(5)
  const served = await tokensWithRule(page, compilable)
  expect(served, `${type} classes served to an app that declares no ${type}`).toEqual([])
}

// ---------------------------------------------------------------------------
// Apps. Table names carry a spec-unique prefix: the CI database is shared.
// ---------------------------------------------------------------------------

/** -001: a page of text. Declares `container` and `text`, nothing interactive. */
const TEXT_ONLY_APP = {
  name: 'stylesheet-coverage-text',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: pageMeta('Quarterly review'),
      components: [
        {
          type: 'container',
          children: [
            { type: 'text', element: 'h1', content: 'Quarterly review' },
            {
              type: 'text',
              content: 'Three pages of notes, a heading, and nothing interactive at all.',
            },
          ],
        },
      ],
    },
  ],
} as const

const LAUNCHES_TABLE = {
  id: 1,
  name: 'sheetcov_launches',
  fields: [
    { id: 1, name: 'quarter', type: 'single-line-text' },
    { id: 2, name: 'budget', type: 'integer' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

const SEED_LAUNCHES = [
  "INSERT INTO sheetcov_launches (quarter, budget) VALUES ('Q1 2026', 42000)",
  "INSERT INTO sheetcov_launches (quarter, budget) VALUES ('Q2 2026', 51000)",
  "INSERT INTO sheetcov_launches (quarter, budget) VALUES ('Q3 2026', 38500)",
]

/** -002: the four data types, one page each. */
const DATA_APP = {
  name: 'stylesheet-coverage-data',
  tables: [
    LAUNCHES_TABLE,
    {
      id: 2,
      name: 'sheetcov_tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['Todo', 'Doing', 'Done'],
          default: 'Todo',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      id: 3,
      name: 'sheetcov_events',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'start_date', type: 'date' },
        { id: 3, name: 'end_date', type: 'date' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'launches',
      name: 'launches',
      path: '/launches',
      meta: pageMeta('Launches'),
      components: [
        {
          type: 'table',
          dataSource: { table: 'sheetcov_launches' },
          columns: [
            { field: 'quarter', label: 'Quarter' },
            { field: 'budget', label: 'Budget' },
          ],
        },
      ],
    },
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: pageMeta('Task board'),
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'sheetcov_tasks' },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [{ type: 'single-line-text', element: 'h4', content: '$record.title' }],
          },
        },
      ],
    },
    {
      id: 'calendar',
      name: 'calendar',
      path: '/calendar',
      meta: pageMeta('Calendar'),
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'sheetcov_events' },
          dateField: 'start_date',
          endDateField: 'end_date',
          labelField: 'title',
          defaultView: 'month',
        },
      ],
    },
    {
      id: 'chart',
      name: 'chart',
      path: '/chart',
      meta: pageMeta('Budget by quarter'),
      components: [
        {
          type: 'chart',
          dataSource: { table: 'sheetcov_launches' },
          chartType: 'bar',
          xAxis: { field: 'quarter' },
          series: [{ field: 'budget', label: 'Budget' }],
          tooltip: { format: '{label}: {value} €' },
          props: { 'data-testid': 'budget-chart' },
        },
      ],
    },
  ],
} as const

const SEED_DATA_APP = [
  ...SEED_LAUNCHES,
  "INSERT INTO sheetcov_tasks (title, status) VALUES ('Draft proposal', 'Todo')",
  "INSERT INTO sheetcov_tasks (title, status) VALUES ('Review contract', 'Doing')",
  "INSERT INTO sheetcov_events (title, start_date, end_date) VALUES ('Sprint review', '2026-10-16', '2026-10-16')",
]

/** -003: the overlay and feedback surfaces, one page each (one modal at a time). */
const OVERLAYS_APP = {
  name: 'stylesheet-coverage-overlays',
  pages: [
    {
      id: 'dialog',
      name: 'dialog',
      path: '/dialog',
      meta: pageMeta('Dialog'),
      components: [
        {
          type: 'dialog',
          props: {
            'data-testid': 'preview-dialog',
            title: 'Quick preview',
            description: 'A plain dialog, open on arrival, dismissed with its close button.',
          },
        },
      ],
    },
    {
      id: 'sheet',
      name: 'sheet',
      path: '/sheet',
      meta: pageMeta('Sheet'),
      components: [
        {
          type: 'sheet',
          props: {
            id: 'filters-sheet',
            title: 'Filters',
            description: 'Refine the results.',
            drawerSide: 'right',
          },
        },
      ],
    },
    {
      id: 'popover',
      name: 'popover',
      path: '/popover',
      meta: pageMeta('Popover'),
      components: [
        {
          type: 'popover',
          props: {
            id: 'settings-popover',
            title: 'Quick settings',
            description: 'Adjust your preferences here.',
          },
        },
      ],
    },
    {
      id: 'palette',
      name: 'palette',
      path: '/palette',
      meta: pageMeta('Catalogue'),
      components: [
        { type: 'text', element: 'h1', content: 'Catalogue' },
        { type: 'command', props: { id: 'page-palette' } },
      ],
    },
    {
      id: 'toast',
      name: 'toast',
      path: '/toast',
      meta: pageMeta('Import'),
      components: [
        { type: 'text', element: 'h1', content: 'Import' },
        { type: 'toast', content: 'Import finished: 42 rows added.', toastVariant: 'success' },
      ],
    },
  ],
} as const

/** -004: the six form controls on one page. */
const FORM_CONTROLS_APP = {
  name: 'stylesheet-coverage-form-controls',
  pages: [
    {
      id: 'kit',
      name: 'kit',
      path: '/kit',
      meta: pageMeta('Account settings'),
      components: [
        {
          type: 'select',
          props: { id: 'plan', 'data-testid': 'plan', label: 'Plan', placeholder: 'Choose a plan' },
          options: [
            { label: 'Starter', value: 'starter' },
            { label: 'Pro', value: 'pro' },
          ],
          defaultValue: 'starter',
        },
        {
          type: 'date-picker',
          props: { id: 'renewal', 'data-testid': 'renewal', label: 'Renewal date' },
        },
        {
          type: 'combobox',
          props: { id: 'language', label: 'Language' },
          options: [
            { label: 'English', value: 'en' },
            { label: 'French', value: 'fr' },
            { label: 'Finnish', value: 'fi' },
          ],
        },
        {
          type: 'switch',
          props: { id: 'digest', 'data-testid': 'digest', label: 'Weekly digest' },
          checked: true,
        },
        {
          type: 'input-otp',
          props: { 'data-testid': 'code', label: 'Verification code' },
        },
        {
          type: 'rich-text-editor',
          label: 'Notes',
          name: 'notes',
          value: '<p>Delivered <strong>on Tuesday</strong> to the Lyon site</p>',
          props: { 'data-testid': 'notes' },
        },
      ],
    },
  ],
} as const

/** -005: `tabs` reached only through a reusable component template. */
const TEMPLATE_APP = {
  name: 'stylesheet-coverage-template',
  components: [
    {
      name: 'plan-tabs',
      type: 'tabs',
      tabsOrientation: 'horizontal',
      defaultTab: 'monthly',
      panels: [
        { id: 'monthly', label: 'Monthly', body: 'Billed every month, cancel any time.' },
        { id: 'yearly', label: 'Yearly', body: 'Two months free when billed yearly.' },
      ],
    },
  ],
  pages: [
    {
      id: 'plans',
      name: 'plans',
      path: '/',
      meta: pageMeta('Plans'),
      components: [{ type: 'text', element: 'h1', content: 'Plans' }, { component: 'plan-tabs' }],
    },
  ],
} as const

const WORKSPACE_SIDEBAR = {
  type: 'sidebar',
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'Workspace',
      items: [
        { label: 'Home', href: '/' },
        { label: 'Launches', href: '/launches' },
      ],
    },
  ],
} as const

/** -006: a text page and a grid page behind one client-side-navigating sidebar. */
const SPA_APP = {
  name: 'stylesheet-coverage-spa',
  tables: [LAUNCHES_TABLE],
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: pageMeta('Home'),
      components: [
        WORKSPACE_SIDEBAR,
        { type: 'text', element: 'h1', content: 'Welcome back' },
        { type: 'text', content: 'Pick a page from the sidebar.' },
      ],
    },
    {
      id: 'launches',
      name: 'launches',
      path: '/launches',
      meta: pageMeta('Launches'),
      components: [
        WORKSPACE_SIDEBAR,
        {
          type: 'table',
          dataSource: { table: 'sheetcov_launches' },
          columns: [
            { field: 'quarter', label: 'Quarter' },
            { field: 'budget', label: 'Budget' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * -007: an app with no pages at all. The engine draws its own pages for it —
 * the default home (a version badge, the name, the description) and the
 * not-found page (the code, the message, a link home) — through the same
 * component dispatcher as an authored page, with types the config never names.
 */
const ENGINE_PAGES_APP = {
  name: 'stylesheet-coverage-engine-pages',
  version: '1.2.3',
  description: 'An app that has not written a page yet.',
} as const

/**
 * -008: a request form placed on a page. Its `priority` choice is drawn by the
 * `form-field` island, the island a server-rendered form mounts for a choice
 * or a date field. TEXT_ONLY_APP is the same app with no form at all.
 */
const FORM_FIELD_APP = {
  name: 'stylesheet-coverage-form-field',
  tables: [
    {
      id: 1,
      name: 'stylesheet_coverage_requests',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'priority', type: 'single-select' as const, options: ['Low', 'High'] },
      ],
      permissions: { read: 'all', create: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'request',
      title: 'Ask the facilities team',
      submitTo: { table: 'stylesheet_coverage_requests' },
      fields: [
        { kind: 'table-field' as const, column: 'subject', label: 'Subject', required: true },
        { kind: 'table-field' as const, column: 'priority', label: 'Priority' },
      ],
    },
  ],
  pages: [
    {
      id: 'requests',
      name: 'requests',
      path: '/requests',
      meta: pageMeta('Facilities requests'),
      components: [
        { type: 'text', element: 'h1', content: 'Facilities requests' },
        { type: 'form', formRef: 'request' },
      ],
    },
  ],
} as const

/**
 * Classes only the shared choice control writes: the holder that stretches
 * the native input under its trigger (`parts/choice-select`). Besides the
 * form-field island, only a record drawer's and a record form's choice inputs
 * draw it, and an app of text declares neither, so the probe answers one
 * question: did the form-field group reach this stylesheet.
 */
const FORM_FIELD_ONLY_CLASSES = ['[&>input]:inset-0', '[&>input]:m-0!', '[&>input]:size-full!']

/**
 * What leaving the form-field group out of a form-free app must save, at
 * least. The two apps below differ otherwise only by the `form` type's own recipes (about 2.4 KB),
 * so the bound separates "the group is left out" from "it is not".
 */
const FORM_FIELD_GROUP_MIN_BYTES = 6000

// ---------------------------------------------------------------------------
// Criteria. Each is a function so the regression replays it as a step.
// ---------------------------------------------------------------------------

/** -001 */
async function expectTextOnlyAppServedWithoutDataClasses(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Quarterly review', level: 1 })).toBeVisible()
  await expect(page.locator(STYLESHEET_LINK)).toHaveCount(1)
  // The heading IS styled: every class the page renders has its rule.
  await expectEveryRenderedClassStyled(page, TEXT_ONLY_APP)
  // And the recipes of the data types it never declares are not served.
  const declared = ['container', 'text']
  await expectUndeclaredTypeClassesAbsent(page, TEXT_ONLY_APP, 'table', declared)
  await expectUndeclaredTypeClassesAbsent(page, TEXT_ONLY_APP, 'event-calendar', declared)
  await expectUndeclaredTypeClassesAbsent(page, TEXT_ONLY_APP, 'chart', declared)
}

/** -002 */
async function expectDataTypesStyledInEveryState(page: Page): Promise<void> {
  await test.step('table: sorted by a column', async () => {
    await page.goto('/launches')
    await waitForIslandReady(page, '[data-island="table"]')
    await expect(page.getByRole('cell', { name: 'Q1 2026' })).toBeVisible()
    await page.getByRole('columnheader', { name: 'Quarter' }).click()
    await expect(page.locator('[aria-label="sorted ascending"]')).toBeVisible()
    await expectEveryRenderedClassStyled(page, DATA_APP)
  })

  await test.step('kanban: cards grouped in columns', async () => {
    await page.goto('/board')
    await waitForIslandReady(page, '[data-island="kanban"]')
    await expect(page.getByRole('heading', { name: 'Draft proposal' })).toBeVisible()
    await expectEveryRenderedClassStyled(page, DATA_APP)
  })

  await test.step('event-calendar: the month flipped forward', async () => {
    await page.goto('/calendar')
    const calendar = page.locator('[data-component="event-calendar"][data-view]')
    await expect(calendar).toBeVisible()
    await calendar.locator('.fc').first().waitFor({ state: 'visible', timeout: 15_000 })
    // The month grid is named after the month it shows ("October 2026").
    const monthGrid = calendar.getByRole('table')
    const before = await monthGrid.getAttribute('aria-label')
    expect(before).toMatch(/\d{4}/)
    await page.getByRole('button', { name: 'Next period' }).click()
    await expect.poll(() => monthGrid.getAttribute('aria-label')).not.toBe(before)
    await expectEveryRenderedClassStyled(page, DATA_APP)
  })

  await test.step('chart: a bar hovered with its tooltip open', async () => {
    await page.goto('/chart')
    await waitForIslandReady(page, '[data-testid="budget-chart"]')
    const bars = page.locator('[data-testid="budget-chart"] rect[data-bar-key]')
    await expect(bars).toHaveCount(3)
    await bars.first().hover()
    await expect(page.locator('[data-testid="budget-chart"] [data-chart-tooltip]')).toBeVisible()
    await expectEveryRenderedClassStyled(page, DATA_APP)
  })
}

/** -003 */
async function expectOverlaysStyledWhenOpen(page: Page): Promise<void> {
  await test.step('dialog: open', async () => {
    await page.goto('/dialog')
    await waitForIslandReady(page, '[data-island="dialog"]')
    const dialog = page.getByRole('dialog').filter({ hasText: 'Quick preview' })
    await expect(dialog).toBeVisible()
    await expectEveryRenderedClassStyled(page, OVERLAYS_APP)
  })

  await test.step('sheet: slid in from the right', async () => {
    await page.goto('/sheet')
    await waitForIslandReady(page, '[data-island="sheet"]')
    const sheet = page.locator('[data-slot="sheet-content"][data-side="right"]')
    await expect(sheet).toBeVisible()
    await expect(sheet).toContainText('Filters')
    await expectEveryRenderedClassStyled(page, OVERLAYS_APP)
  })

  await test.step('popover: opened from its trigger', async () => {
    await page.goto('/popover')
    await waitForIslandReady(page, '[data-island="popover"]')
    await page.locator('[data-island="popover"]').getByRole('button').first().click()
    await expect(
      page.locator('[data-slot="popover-content"]').filter({ hasText: 'Quick settings' })
    ).toBeVisible()
    await expectEveryRenderedClassStyled(page, OVERLAYS_APP)
  })

  await test.step('command palette: opened with the keyboard', async () => {
    await page.goto('/palette')
    await expect(page.getByRole('heading', { name: 'Catalogue', level: 1 })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(palette).toBeVisible()
    await expect(palette.getByRole('combobox')).toBeFocused()
    await expectEveryRenderedClassStyled(page, OVERLAYS_APP)
  })

  await test.step('toast: placed on the page', async () => {
    await page.goto('/toast')
    const toast = page.locator('[data-placed-toast]')
    await expect(toast).toBeVisible()
    await expect(toast).toContainText('Import finished')
    await expectEveryRenderedClassStyled(page, OVERLAYS_APP)
  })
}

/** -004 */
async function expectFormControlsStyledWhenOpen(page: Page): Promise<void> {
  await page.goto('/kit')

  await test.step('select: its listbox open', async () => {
    await waitForIslandReady(page, '[data-island="select"]')
    const trigger = page.locator('[data-island="select"] button[role="combobox"]').first()
    await expect(trigger).toBeVisible()
    await trigger.click()
    await expect(page.getByRole('option', { name: 'Pro' })).toBeVisible()
    await expectEveryRenderedClassStyled(page, FORM_CONTROLS_APP)
    await page.keyboard.press('Escape')
  })

  await test.step('date-picker: its calendar grid open', async () => {
    await waitForIslandReady(page, '[data-island="date-picker"]')
    const trigger = page
      .locator('[data-island="date-picker"] button[aria-haspopup="dialog"]:not([disabled])')
      .first()
    await expect(trigger).toBeVisible()
    await trigger.click()
    await expect(page.getByRole('dialog').first().getByRole('grid')).toBeVisible()
    await expectEveryRenderedClassStyled(page, FORM_CONTROLS_APP)
    await page.keyboard.press('Escape')
  })

  await test.step('combobox: filtered to one option', async () => {
    await waitForIslandReady(page, '[data-island="combobox"]')
    await page.getByRole('combobox', { name: 'Language', exact: true }).click()
    await page.keyboard.type('Fr')
    await expect(page.getByRole('option', { name: 'French' })).toBeVisible()
    await expectEveryRenderedClassStyled(page, FORM_CONTROLS_APP)
    await page.keyboard.press('Escape')
  })

  await test.step('switch: toggled off', async () => {
    await waitForIslandReady(page, '[data-island="switch"]')
    const digest = page.getByRole('switch', { name: 'Weekly digest' })
    await expect(digest).toHaveAttribute('aria-checked', 'true')
    await digest.click()
    await expect(digest).toHaveAttribute('aria-checked', 'false')
    await expectEveryRenderedClassStyled(page, FORM_CONTROLS_APP)
  })

  await test.step('one-time code: a digit entered', async () => {
    const code = page.getByRole('textbox', { name: 'Verification code' })
    await expect(code).toBeVisible()
    await code.click()
    await page.keyboard.type('4')
    await expect(code).toHaveValue(/4/)
    await expectEveryRenderedClassStyled(page, FORM_CONTROLS_APP)
  })

  await test.step('rich-text editor: a bold run inside its body', async () => {
    await waitForIslandReady(page, '[data-island="rich-text-editor"]')
    const body = page.getByTestId('notes').locator('.ProseMirror')
    await expect(body).toBeVisible()
    await expect(body.locator('strong')).toHaveText('on Tuesday')
    await expectEveryRenderedClassStyled(page, FORM_CONTROLS_APP)
  })
}

/** -005 */
async function expectTemplatedTypeStyledAndUndeclaredAbsent(page: Page): Promise<void> {
  await page.goto('/')
  await waitForIslandReady(page, '[data-island="tabs"]')
  await page.getByRole('tab', { name: 'Yearly' }).click()
  await expect(page.getByText('Two months free when billed yearly.')).toBeVisible()
  // The type is declared only inside the template, and it is styled.
  await expectEveryRenderedClassStyled(page, TEMPLATE_APP)
  // Positive control for the absence below: the tabs-only recipes ARE served.
  const tabsOnly = await tokensWithRule(
    page,
    classesExclusiveTo('tabs', ['text']),
    await referenceStylesheet(TEMPLATE_APP)
  )
  expect(tabsOnly.length).toBeGreaterThanOrEqual(5)
  expect(await tokensWithRule(page, tabsOnly)).toHaveLength(tabsOnly.length)
  // The grid is declared nowhere, template included, so its recipes are absent.
  await expectUndeclaredTypeClassesAbsent(page, TEMPLATE_APP, 'table', ['text', 'tabs'])
}

/** A request the client-side navigation sent for a content partial. */
const isPartialRequest = (request: Request): boolean =>
  request.headers()['x-sovrium-partial'] === 'content'

/** -006 */
async function expectGridStyledAfterClientSideNavigation(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Welcome back', level: 1 })).toBeVisible()
  const stylesheet = page.locator(STYLESHEET_LINK)
  await expect(stylesheet).toHaveCount(1)
  const hrefBefore = await stylesheet.getAttribute('href')
  await page.evaluate(() => {
    ;(window as unknown as { __spaMarker?: number }).__spaMarker = 1
  })

  const partial = page.waitForRequest(isPartialRequest, { timeout: 5000 })
  await page.locator('#app-sidebar').getByRole('link', { name: 'Launches', exact: true }).click()
  await partial
  await expect(page.locator('#main-content')).toHaveAttribute('data-page-name', 'launches')
  expect(
    await page.evaluate(() => (window as unknown as { __spaMarker?: number }).__spaMarker ?? null),
    'the document was reloaded instead of swapped'
  ).toBe(1)

  await waitForIslandReady(page, '[data-island="table"]')
  await expect(page.getByRole('cell', { name: 'Q1 2026' })).toBeVisible()
  await expectEveryRenderedClassStyled(page, SPA_APP)
  // One stylesheet, the same address: the grid's recipes were in it from the start.
  await expect(stylesheet).toHaveCount(1)
  await expect(stylesheet).toHaveAttribute('href', hrefBefore ?? '')
}

/** -007 */
async function expectEnginePagesStyled(page: Page): Promise<void> {
  await test.step('default home: the version badge, the name and the description', async () => {
    await page.goto('/')
    await expect(page.getByTestId('app-name-heading')).toBeVisible()
    await expect(page.getByTestId('app-version-badge')).toHaveText('1.2.3')
    await expectEveryRenderedClassStyled(page, ENGINE_PAGES_APP)
  })

  await test.step('not found: the code, the message and the way home', async () => {
    const response = await page.goto('/a-page-nobody-declared')
    expect(response?.status()).toBe(404)
    await expect(page.getByRole('link', { name: 'Go back home' })).toBeVisible()
    await expectEveryRenderedClassStyled(page, ENGINE_PAGES_APP)
  })
}

/** The stylesheet the page links, as served. */
async function servedStylesheet(page: Page): Promise<string> {
  const href = await page.locator(STYLESHEET_LINK).getAttribute('href')
  expect(href, 'the page links its stylesheet').not.toBeNull()
  const response = await page.request.get(href as string)
  expect(response.status()).toBe(200)
  return response.text()
}

/** -008 */
async function expectFormFieldClassesOnlyWithAForm(
  page: Page,
  startServerWithSchema: Fixtures['startServerWithSchema']
): Promise<void> {
  let formFreeCss = ''

  await test.step('an app without a form: its stylesheet as served', async () => {
    await startServerWithSchema(TEXT_ONLY_APP, FRESH_CSS)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Quarterly review', level: 1 })).toBeVisible()
    formFreeCss = await servedStylesheet(page)
  })

  await test.step('the same kind of app with a form: its choice field styled while open', async () => {
    await startServerWithSchema(FORM_FIELD_APP, { ...FRESH_CSS, freshDatabase: true })
    await page.goto('/requests')
    await waitForIslandReady(page, '[data-island="form-field"]')
    await page.getByRole('combobox', { name: 'Priority' }).click()
    await expect(page.getByRole('option', { name: 'High' })).toBeVisible()
    // The form renders whole: every class it draws has its rule.
    await expectEveryRenderedClassStyled(page, FORM_FIELD_APP)
    await page.keyboard.press('Escape')
  })

  await test.step('control: a class that only marks the form needs no rule, a class with a style of its own is reported without it', async () => {
    // The reference names `embedded-form` for the notice of a form left open in
    // another organisation, which an app without organisations never draws.
    expect(await renderedClassTokens(page)).toContain('embedded-form')
    expect(await tokensWithRule(page, ['embedded-form'])).toEqual([])
    expect((await stylesOfThePage(page, FORM_FIELD_APP)).expected).not.toContain('embedded-form')
    // One class styles its own element, the other the icons inside it.
    for (const token of ['flex', '[&_svg]:shrink-0']) {
      await withoutRulesOf(page, token)
      expect((await stylesOfThePage(page, FORM_FIELD_APP)).unstyled).toContain(token)
    }
  })

  const formCss = await servedStylesheet(page)
  // Positive control: the reference compiles every probe class to a rule, and
  // the app WITH a form is served all of them.
  const compilable = await tokensWithRule(
    page,
    FORM_FIELD_ONLY_CLASSES,
    await referenceStylesheet(FORM_FIELD_APP)
  )
  expect(compilable).toEqual(FORM_FIELD_ONLY_CLASSES)
  expect(await tokensWithRule(page, FORM_FIELD_ONLY_CLASSES, formCss)).toEqual(
    FORM_FIELD_ONLY_CLASSES
  )
  // The app with no form is served none of them...
  expect(
    await tokensWithRule(page, FORM_FIELD_ONLY_CLASSES, formFreeCss),
    'form-field classes served to an app that declares no form'
  ).toEqual([])
  // ...and its stylesheet is smaller by at least the form-field group.
  expect(
    formCss.length - formFreeCss.length,
    'bytes an app without a form saves on its stylesheet'
  ).toBeGreaterThanOrEqual(FORM_FIELD_GROUP_MIN_BYTES)
}

// ---------------------------------------------------------------------------
// Specs.
// ---------------------------------------------------------------------------

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-COVERAGE: the stylesheet covers the declared component types', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-001: a page of text is styled, and is served none of the grid, calendar or chart recipes',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }: Fixtures) => {
      // GIVEN: an app declaring a container, a heading and a paragraph — and
      // no data type anywhere — compiling its own stylesheet.
      await startServerWithSchema(TEXT_ONLY_APP, FRESH_CSS)
      // WHEN: the page is loaded.
      // THEN: every class it renders has its rule, and the classes the
      // generator attributes only to the grid, the event calendar and the chart
      // are not in the stylesheet it is served.
      await expectTextOnlyAppServedWithoutDataClasses(page)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-002: a grid, a board, a calendar and a chart stay styled through their runtime states',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }: Fixtures) => {
      // GIVEN: an app with one page per data type, seeded with rows.
      await startServerWithSchema(DATA_APP, FRESH_CSS)
      await executeQuery(SEED_DATA_APP)
      // WHEN: each page is opened and a runtime state is reached — a sorted
      // column, cards in columns, a flipped month, a hovered bar's tooltip.
      // THEN: after each state, every class on the page has its rule.
      await expectDataTypesStyledInEveryState(page)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-003: a dialog, a sheet, a popover, the command palette and a toast are styled while open',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }: Fixtures) => {
      // GIVEN: an app with one overlay or feedback surface per page.
      await startServerWithSchema(OVERLAYS_APP, FRESH_CSS)
      // WHEN: each surface is opened — on arrival, from its trigger, or with ⌘K.
      // THEN: with the surface open, every class in the document has its rule,
      // the portaled popup's classes included.
      await expectOverlaysStyledWhenOpen(page)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-004: a select, a date picker, a combobox, a switch, a one-time code and a rich-text editor are styled while in use',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }: Fixtures) => {
      // GIVEN: an app with the six form controls on one page.
      await startServerWithSchema(FORM_CONTROLS_APP, FRESH_CSS)
      // WHEN: each control is opened or used — a listbox, a calendar grid, a
      // filtered option list, a toggled switch, a typed digit, a bold run.
      // THEN: in each state, every class in the document has its rule.
      await expectFormControlsStyledWhenOpen(page)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-005: a type declared only inside a reusable component is styled, and an undeclared type is not served',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }: Fixtures) => {
      // GIVEN: an app whose only tab set lives in a `components` template that
      // the page places by name, and which declares no grid anywhere.
      await startServerWithSchema(TEMPLATE_APP, FRESH_CSS)
      // WHEN: the page is opened and the second tab is selected.
      // THEN: the tabs are styled — their own recipes are in the stylesheet —
      // and the grid's recipes are not.
      await expectTemplatedTypeStyledAndUndeclaredAbsent(page)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-006: a grid reached by client-side navigation from a text page is styled by the same stylesheet',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }: Fixtures) => {
      // GIVEN: a text page and a grid page behind one sidebar that swaps content
      // without reloading the document.
      await startServerWithSchema(SPA_APP, FRESH_CSS)
      await executeQuery(SEED_LAUNCHES)
      // WHEN: a reader lands on the text page and clicks through to the grid.
      // THEN: the swap is a swap, the grid's classes all have their rule, and
      // the document still links the one stylesheet it arrived with.
      await expectGridStyledAfterClientSideNavigation(page)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-007: the pages the engine draws itself, the default home and the not-found page, are styled for an app that declares none of the types they place',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }: Fixtures) => {
      // GIVEN: an app that has written no page, so the engine draws its own.
      await startServerWithSchema(ENGINE_PAGES_APP, FRESH_CSS)
      // WHEN: the default home page and an address nobody declared are opened.
      // THEN: every class either page renders has its rule — the types the
      // engine places on its own pages are core, whatever the config declares.
      await expectEnginePagesStyled(page)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-008: an app without a form is served none of the form-field classes, and an app with one is served them all',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }: Fixtures) => {
      // GIVEN: an app of text that declares no form, and an app whose page
      // places a request form with a choice field, each compiling its own
      // stylesheet.
      // WHEN: each app's page is loaded, and the form's choice field opened.
      // THEN: the form is styled in full; the classes only form
      // fields use reach the app with a form and not the one without; and the
      // app without a form is served a stylesheet smaller by at least the
      // form-field group.
      await expectFormFieldClassesOnlyWithAForm(page, startServerWithSchema)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-REGRESSION: every app is served a stylesheet that styles what it declares and omits what it does not',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }: Fixtures) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-001: a page of text is styled, and is served none of the grid, calendar or chart recipes', async () => {
        await startServerWithSchema(TEXT_ONLY_APP, FRESH_CSS)
        await expectTextOnlyAppServedWithoutDataClasses(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-002: a grid, a board, a calendar and a chart stay styled through their runtime states', async () => {
        await startServerWithSchema(DATA_APP, FRESH_CSS)
        await executeQuery(SEED_DATA_APP)
        await expectDataTypesStyledInEveryState(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-003: a dialog, a sheet, a popover, the command palette and a toast are styled while open', async () => {
        // The seeded `sheetcov_*` rows must go before an app that declares no
        // tables boots on the same database: a start never drops a populated
        // table the config stopped declaring.
        await emptyAppTables(executeQuery)
        await startServerWithSchema(OVERLAYS_APP, FRESH_CSS)
        await expectOverlaysStyledWhenOpen(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-004: a select, a date picker, a combobox, a switch, a one-time code and a rich-text editor are styled while in use', async () => {
        await startServerWithSchema(FORM_CONTROLS_APP, FRESH_CSS)
        await expectFormControlsStyledWhenOpen(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-005: a type declared only inside a reusable component is styled, and an undeclared type is not served', async () => {
        await startServerWithSchema(TEMPLATE_APP, FRESH_CSS)
        await expectTemplatedTypeStyledAndUndeclaredAbsent(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-006: a grid reached by client-side navigation from a text page is styled by the same stylesheet', async () => {
        await startServerWithSchema(SPA_APP, FRESH_CSS)
        await executeQuery(SEED_LAUNCHES)
        await expectGridStyledAfterClientSideNavigation(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-007: the pages the engine draws itself, the default home and the not-found page, are styled for an app that declares none of the types they place', async () => {
        // The seeded `sheetcov_launches` rows must go before an app that
        // declares no tables boots on the same database.
        await emptyAppTables(executeQuery)
        await startServerWithSchema(ENGINE_PAGES_APP, FRESH_CSS)
        await expectEnginePagesStyled(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-008: an app without a form is served none of the form-field classes, and an app with one is served them all', async () => {
        await expectFormFieldClassesOnlyWithAForm(page, startServerWithSchema)
      })
    }
  )
})
