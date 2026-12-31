/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * HTML substitution census: every pass that fills a `$`-reference into a page,
 * and whether what it fills can become markup.
 *
 * `renderHTMLElement` renders a component's `content` as raw HTML when it
 * starts with `<`. A pass that writes a visitor-chosen value (an address
 * segment, a query value, a record field, an invitation's inviter name) into
 * such a template must escape it, and a pass that turns a text template into
 * something that now reads as markup must pin it to text. That rule lives in
 * one place, `html-template-values.ts` (`substituteTemplatesDeep`), which
 * reuses the `$record` rule of `record-substitution.ts`
 * (`substituteScopesInContent`), both writing each value for the place it lands
 * in through `record-address-attributes.ts` (`fillTagAddresses`,
 * `fillAuthorTag`). Choosing the HTML escape (`encoderForTemplate`) is not that
 * rule: an escape unaware of placement leaves an unquoted attribute, an event
 * handler and an address open, so it does not count as routing; `meta` code bodies
 * keep the author's text through `withAuthoredMetaCode` (`meta-code-bodies.ts`).
 * Both rule files escape with the canonical escaper,
 * `src/domain/kernel/sanitize/html-escaping.ts` ({@link CANONICAL_ESCAPER}), and
 * never a local copy (`sovrium/no-local-html-escaper` holds the rest of `src/`).
 *
 * {@link PASSES} lists every pass:
 *
 *   - `routed`      — the pass's file calls one of {@link ROUTING_HELPERS};
 *   - `author-only` — every value it fills was written by the app's author or
 *                     resolved by the server from the author's declarations;
 *   - `not-html`    — what it fills never reaches the document as markup;
 *   - `unclassified` — a pass without a verdict; {@link UNCLASSIFIED} names each,
 *                      and is kept empty.
 *
 * Discovery keeps the list honest: every file under `src/presentation/render/`
 * that holds a regular expression (or a string) naming a `$<scope>` reference
 * is either a pass's file or a row of {@link NOT_A_PASS} with its reason, and so
 * is every such file calling a fill function the domain layer defines
 * (`substitute<Scope>Vars`, {@link domainFillFunctions}), whose pattern the
 * first walk cannot see from here. A new substitution pass therefore fails here
 * until it is classified.
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import ts from 'typescript'
import { LITERAL_DOLLAR } from '@/domain/models/app/pages/literal-token-service'
import { substituteTemplatesDeep } from './html-template-values'
import { resolvePageInvitation } from './invitation-resolver'
import { substituteCollectionInComponent } from './page-collection-prevnext'
import { expandRepeat, pageRecordScope } from './record-repeat-expansion'
import { resolvePageSigning } from './signing-context-resolver'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

type Route = 'routed' | 'author-only' | 'not-html' | 'unclassified'

interface Pass {
  readonly scope: string
  readonly file: string
  /** Text the file must still contain, so a moved pass goes red rather than stale. */
  readonly marker: string
  readonly route: Route
  readonly reason: string
}

const ROUTING_HELPERS: readonly string[] = [
  'substituteTemplatesDeep',
  'substituteScopesInContent',
  'fillTagAddresses',
  'fillAuthorTag',
  'withAuthoredMetaCode',
]

const RESOLVE = 'src/presentation/render/resolve'

/** The one module the shared rule escapes with. */
const CANONICAL_ESCAPER = '@/domain/kernel/sanitize/html-escaping'

/** The files that ARE the shared rule; each must import the canonical escaper. */
const RULE_FILES: readonly string[] = [
  `${RESOLVE}/html-template-values.ts`,
  `${RESOLVE}/record-substitution.ts`,
]

const PASSES: readonly Pass[] = [
  {
    scope: '$app',
    file: `${RESOLVE}/app-vars-resolver.ts`,
    marker: '$app',
    route: 'routed',
    reason: 'request host and headers can reach it',
  },
  {
    scope: '$param',
    file: `${RESOLVE}/route-param-props-resolver.ts`,
    marker: '$param',
    route: 'routed',
    reason: 'a decoded address segment the visitor typed',
  },
  {
    scope: '$query',
    file: `${RESOLVE}/query-props-resolver.ts`,
    marker: '$query',
    route: 'routed',
    reason: 'a query value the visitor typed',
  },
  {
    scope: '$record',
    file: `${RESOLVE}/record-substitution.ts`,
    marker: 'escapeRecordValueForHtml',
    route: 'routed',
    reason: 'the rule itself: HTML-escaped into markup, pinned to text otherwise',
  },
  {
    scope: '$record (repeated rows)',
    file: `${RESOLVE}/record-repeat-expansion.ts`,
    marker: '$record',
    route: 'routed',
    reason: 'each row of a repeated template, through the same rule',
  },
  {
    scope: '$invitation',
    file: `${RESOLVE}/invitation-resolver.ts`,
    marker: 'resolvePageInvitation',
    route: 'routed',
    reason: "the inviter's name and email are chosen by a person",
  },
  {
    scope: 'meta code bodies',
    file: `${RESOLVE}/meta-code-bodies.ts`,
    marker: 'withAuthoredMetaCode',
    route: 'routed',
    reason: 'script and style bodies keep the authored text; no pass writes into them',
  },
  {
    scope: '$collection.previous / next / resume',
    file: `${RESOLVE}/page-collection-prevnext.ts`,
    marker: 'substituteCollectionVars',
    route: 'routed',
    reason:
      'adjacent RECORD values follow the `$record` rule: written for their place in an HTML template, pinned to text otherwise',
  },
  {
    scope: '$signing',
    file: `${RESOLVE}/signing-context-resolver.ts`,
    marker: 'substituteSigningVars',
    route: 'routed',
    reason: "the signer's name and the listed record fields are chosen by people",
  },
  {
    scope: '$window',
    file: `${RESOLVE}/window-props-resolver.ts`,
    marker: '$window',
    route: 'author-only',
    reason:
      'the query only selects one of the declared presets; id, bounds, granularity and label are computed by the server from that preset',
  },
  {
    scope: '$t: (components)',
    file: 'src/presentation/render/i18n/i18n-content-resolver.ts',
    marker: '$t:',
    route: 'author-only',
    reason: "the author's own translation catalogue",
  },
  {
    scope: '$t: (markdown)',
    file: 'src/presentation/render/markdown/markdown-i18n.ts',
    marker: '$t:',
    route: 'author-only',
    reason: "the author's own translation catalogue, before the markdown renderer",
  },
  {
    scope: '$frontmatter',
    file: 'src/presentation/render/page/page-metadata.ts',
    marker: 'resolveFrontmatterReferences',
    route: 'author-only',
    reason: "the author's content file front matter, into head text",
  },
  {
    scope: '$frontmatter (components)',
    file: `${RESOLVE}/frontmatter-components-resolver.ts`,
    marker: 'substituteTemplatesDeep',
    route: 'routed',
    reason: "the author's content file front matter, into the components of its page",
  },
  {
    scope: 'component vars / $slots',
    file: 'src/presentation/render/registry/component-resolution.ts',
    marker: 'fillTagAddresses',
    route: 'routed',
    reason:
      "a template's vars and slots are written by the author at the placement and expanded before the record passes; a reference still unexpanded at draw time fills its content by the author template's rule",
  },
  {
    scope: '$currentUser',
    file: `${RESOLVE}/reader-reference-pass.ts`,
    marker: 'substituteCurrentUserScalars',
    route: 'not-html',
    reason: 'filled only into visibility operands and fetched-source filters, never the document',
  },
  {
    scope: '$record',
    file: `${RESOLVE}/reader-zone-substitution.ts`,
    marker: 'readerZoneSegmentsOf',
    route: 'not-html',
    reason:
      'splits a TEXT template only (an author HTML template is never split); its segments render as React text children, which escape on output',
  },
]

/**
 * The second shape: a chosen value that BEGINS an address (`href="$param.next"`,
 * `props.src: $query.photo`) chooses its scheme, which escaping does not stop.
 * Each pass whose values a visitor or a record chose holds those addresses to
 * the one check, `record-address-attributes.ts`; `marker` is the call that
 * hands the pass's namespace to it.
 */
const ADDRESS_HOLDS: readonly {
  readonly scope: string
  readonly file: string
  readonly marker: RegExp
}[] = [
  {
    scope: '$param',
    file: `${RESOLVE}/route-param-props-resolver.ts`,
    marker: /substituteTemplatesDeep\([^)]*\{\s*held: 'param',?\s*\}\)/,
  },
  {
    scope: '$query',
    file: `${RESOLVE}/query-props-resolver.ts`,
    marker: /substituteTemplatesDeep\([^)]*\{\s*held: 'query',?\s*\}\)/,
  },
  { scope: '$record', file: `${RESOLVE}/record-substitution.ts`, marker: /fillAuthorTag\(/ },
  {
    scope: '$collection.previous / next / resume',
    file: `${RESOLVE}/page-collection-prevnext.ts`,
    marker: /fillTagAddresses\([^)]*held: COLLECTION_NAMESPACE/,
  },
  {
    scope: '$collection props',
    file: `${RESOLVE}/page-collection-prevnext.ts`,
    marker: /holdAddresses\(props, filled, fill, COLLECTION_NAMESPACE\)/,
  },
  {
    scope: '$record (repeated rows) props',
    file: `${RESOLVE}/record-repeat-copy-keys.ts`,
    marker: /fillAddress\(key, value, fill, heldIn\(printable\)\)/,
  },
  {
    scope: '$signing',
    file: `${RESOLVE}/signing-context-resolver.ts`,
    marker: /substituteTemplatesDeep\([^)]*\{\s*held: 'signing',?\s*\}\)/,
  },
  {
    scope: '$invitation',
    file: `${RESOLVE}/invitation-resolver.ts`,
    marker: /substituteTemplatesDeep\([^)]*\{\s*held: 'invitation',?\s*\}\)/,
  },
]

/** The passes without a verdict: kept empty. */
const UNCLASSIFIED: readonly string[] = []

/** Files that name a `$<scope>` reference without filling one into the page. */
const NOT_A_PASS: Readonly<Record<string, string>> = {
  'src/presentation/render/styling/theme-tokens.ts': '`$design` tokens resolve into CSS values',
  'src/presentation/render/page/extract-component-meta.ts':
    'leaves out a sharing tag a `$record` value never filled; nothing is substituted into content',
  [`${RESOLVE}/translated-references-resolver.ts`]:
    'detects which references a translation still carries, to order the passes',
  [`${RESOLVE}/edit-select-record.ts`]:
    "finds the edited field's reference; its value is carried on a node key, never in content",
  [`${RESOLVE}/list-island-inputs.ts`]: 'reads which field a list badge names',
  [`${RESOLVE}/avatar-members-binding.ts`]: 'reads which `user` field an avatar group names',
  [`${RESOLVE}/tabs-lazy-resolver.ts`]: 'reads whether a tab set is addressed by one query value',
  [`${RESOLVE}/row-attachment-addresses.ts`]:
    'rewrites one `$record` token into another; the value is filled later by the `$record` rule',
  [`${RESOLVE}/spreadsheet-document-resolver.ts`]:
    'reads which record a spreadsheet names from a `$param`; nothing is substituted into content',
}

/** Floor: the discovery walk sees at least this many files naming a reference. */
const MIN_DISCOVERED = 10

const SRC = join(import.meta.dir, '..', '..', '..')
const REPO = join(SRC, '..')
const RENDER = join(SRC, 'presentation', 'render')

/** Does a source text hold a regex literal or a string naming `\$<scope>`? */
const namesScopeReference = (path: string, text: string): boolean => {
  const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const visit = (node: ts.Node): boolean => {
    const literal =
      ts.isRegularExpressionLiteral(node) ||
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node)
    if (literal && /\\\$[a-zA-Z]/.test(node.text)) return true
    return ts.forEachChild(node, visit) ?? false
  }
  return visit(sourceFile)
}

const discovered = (): readonly string[] =>
  [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: RENDER })]
    .filter((path) => !/\.test\.tsx?$/.test(path))
    .map((path) => join(RENDER, path))
    .filter((path) => {
      const text = readFileSync(path, 'utf8')
      return text.includes('\\$') && namesScopeReference(path, text)
    })
    .map((path) => relative(REPO, path))
    .sort()

const read = (file: string): string => readFileSync(join(REPO, file), 'utf8')

/** A fill function the domain layer exports: `substitute<Scope>Vars`. */
const DOMAIN_FILL_EXPORT = /export (?:const|function) (substitute\w+Vars)\b/g

/**
 * The `$record` rule's own substitution primitives. Their content and markup
 * destinations are the `$record` rows (`fillAuthorTag`); every other caller
 * fills a property or a child that React escapes on output.
 */
const RECORD_RULE_PRIMITIVES: ReadonlySet<string> = new Set([
  'substituteRecordVars',
  'substituteScopedVars',
])

/** Every `substitute<Scope>Vars` the domain layer exports, its pattern out of the first walk's sight. */
const domainFillFunctions = (): readonly string[] =>
  [...new Bun.Glob('**/*.ts').scanSync({ cwd: join(SRC, 'domain') })]
    .filter((path) => !path.endsWith('.test.ts'))
    .flatMap((path) =>
      [...readFileSync(join(SRC, 'domain', path), 'utf8').matchAll(DOMAIN_FILL_EXPORT)].map(
        (match) => match[1] ?? ''
      )
    )
    .sort()

/** The render files calling a domain fill function other than the `$record` rule's primitives. */
const domainFillCallers = (): readonly string[] => {
  const fills = domainFillFunctions().filter((name) => !RECORD_RULE_PRIMITIVES.has(name))
  return [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: RENDER })]
    .filter((path) => !/\.test\.tsx?$/.test(path))
    .filter((path) => {
      const text = readFileSync(join(RENDER, path), 'utf8')
      return fills.some((name) => text.includes(`${name}(`))
    })
    .map((path) => relative(REPO, join(RENDER, path)))
    .sort()
}

/** A one-reference fill for the canary: `$x` becomes a markup-shaped value. */
const fillProbe = (str: string, encode: ((value: string) => string) | undefined): string =>
  str.replace('$x', encode === undefined ? '<img src=x>' : encode('<img src=x>'))

/** A list whose row template is one text node reading `token`. */
const rowList = (token: string) => [
  { type: 'list', dataSource: { table: 'posts' }, children: [{ type: 'text', content: token }] },
]

describe('HTML substitution census', () => {
  test('every pass file still carries its marker', () => {
    const gone = PASSES.filter((pass) => !read(pass.file).includes(pass.marker))
    expect(gone.map((pass) => pass.scope)).toEqual([])
  })

  test('every routed pass calls the shared rule', () => {
    const unrouted = PASSES.filter(
      (pass) =>
        pass.route === 'routed' &&
        !ROUTING_HELPERS.some((helper) => read(pass.file).includes(helper))
    )
    expect(unrouted.map((pass) => pass.scope)).toEqual([])
  })

  test('the shared rule escapes with the canonical escaper', () => {
    const local = RULE_FILES.filter((file) => !read(file).includes(`from '${CANONICAL_ESCAPER}'`))
    expect(local).toEqual([])
  })

  test('every pass states its reason', () => {
    expect(PASSES.filter((pass) => pass.reason.trim().length < 10)).toEqual([])
    expect(Object.entries(NOT_A_PASS).filter(([, reason]) => reason.trim().length < 10)).toEqual([])
  })

  test('every pass is classified, but for the listed ones', () => {
    const unclassified = PASSES.filter((pass) => pass.route === 'unclassified').map(
      (pass) => pass.scope
    )
    expect(unclassified.sort()).toEqual([...UNCLASSIFIED].sort())
  })

  test('every file naming a reference is a classified pass or explains why it is not one', () => {
    const known = new Set([...PASSES.map((pass) => pass.file), ...Object.keys(NOT_A_PASS)])
    const found = discovered()
    expect(found.filter((file) => !known.has(file))).toEqual([])
    // A NOT_A_PASS row whose file no longer names a reference is stale.
    expect(Object.keys(NOT_A_PASS).filter((file) => !found.includes(file))).toEqual([])
    expect(found.length).toBeGreaterThanOrEqual(MIN_DISCOVERED)
  })

  test('every file calling a domain fill function is a classified pass', () => {
    const known = new Set([...PASSES.map((pass) => pass.file), ...Object.keys(NOT_A_PASS)])
    expect(domainFillCallers().filter((file) => !known.has(file))).toEqual([])
  })

  test('canary: the domain walk sees the signing and invitation fills and their passes', () => {
    expect(domainFillFunctions()).toEqual(
      expect.arrayContaining(['substituteSigningVars', 'substituteTranslatedInvitationVars'])
    )
    expect(domainFillCallers()).toEqual(
      expect.arrayContaining([
        `${RESOLVE}/signing-context-resolver.ts`,
        `${RESOLVE}/invitation-resolver.ts`,
      ])
    )
  })

  test('canary: discovery sees a scope regex and a scope string, not plain text', () => {
    expect(namesScopeReference('a.ts', 'const R = /\\$param\\.(\\w+)/g')).toBe(true)
    expect(namesScopeReference('b.ts', "const R = new RegExp('\\\\$query\\\\.x')")).toBe(true)
    expect(namesScopeReference('c.ts', "const s = '$param.tag'")).toBe(false)
  })

  test('every pass a visitor or a record chooses holds the addresses its values begin', () => {
    const unheld = ADDRESS_HOLDS.filter((pass) => !pass.marker.test(read(pass.file)))
    expect(unheld.map((pass) => pass.scope)).toEqual([])
  })

  test('canary: the shared rule leaves a held value that begins an address empty', () => {
    const fillScheme = (str: string, encode: ((value: string) => string) | undefined): string =>
      str.replaceAll(
        '$param.x',
        encode === undefined ? 'javascript:go()' : encode('javascript:go()')
      )
    const page = substituteTemplatesDeep(
      [
        { type: 'div', content: '<a href="$param.x">Go</a> <a href="/go/$param.x">Go</a>' },
        { type: 'link', props: { href: '$param.x' } },
      ],
      fillScheme,
      undefined,
      { held: 'param' }
    ) as readonly { readonly content?: string; readonly props?: Record<string, unknown> }[]
    expect(page[0]?.content).toBe('<a href="">Go</a> <a href="/go/javascript:go()">Go</a>')
    expect(page[1]?.props).toEqual({})
  })

  test('canary: the invitation pass holds an address an inviter value begins', async () => {
    const page = await resolvePageInvitation(
      {
        name: 'join',
        path: '/join',
        invitation: {},
        components: [
          {
            type: 'div',
            content:
              '<a href="$invitation.inviter.name">x</a><img src="$invitation.inviter.image">',
          },
        ],
      } as unknown as Page,
      {
        app: { name: 'a' } as unknown as App,
        requestQuery: { token: 't' },
        db: {
          readInvitation: async () => ({
            inviterName: 'javascript:go()',
            inviterImage: 'https://example.com/a.png',
            email: 'e@example.com',
            role: 'member',
            expiresAt: '2030-01-01T00:00:00.000Z',
            accountExists: false,
            status: 'pending' as const,
          }),
        } as unknown as Parameters<typeof resolvePageInvitation>[1]['db'],
      }
    )
    const [first] = page.components as unknown as readonly { readonly content: string }[]
    expect(first?.content).toBe('<a href="">x</a><img src="https://example.com/a.png">')
  })

  test('canary: a neighbour value that begins an address prop is held', () => {
    const filled = substituteCollectionInComponent(
      {
        type: 'link',
        props: {
          href: '$collection.next.site',
          src: '$collection.next.photo',
          'data-next': '/lessons/$collection.next.slug',
        },
      } as unknown as Component,
      {
        previous: undefined,
        next: { site: 'javascript:go()', photo: 'data:text/html,x', slug: 'two' },
      }
    )
    expect(filled?.props).toEqual({ 'data-next': '/lessons/two' })
  })

  test('canary: a neighbour value never reaches a row template a later pass fills per row', () => {
    const template = [{ type: 'text', content: 'Next: $collection.next.title' }]
    const filled = substituteCollectionInComponent(
      {
        type: 'list',
        dataSource: { table: 'posts' },
        props: { 'data-next': '$collection.next.title' },
        children: template,
      } as unknown as Component,
      { previous: undefined, next: { title: '$record.secret' } }
    )
    expect(filled?.children as unknown).toEqual(template)
    expect(filled?.props).toEqual({ 'data-next': '$record.secret' })
  })

  test('canary: a signing or invitation value in a row template is held as text', async () => {
    const signed = resolvePageSigning(
      { name: 'sign', path: '/sign', components: rowList('$signing.record.v') } as unknown as Page,
      {
        app: { name: 'a', signatures: [{ name: 'f', surface: { page: 'sign' } }] },
        db: {
          readSigningPage: () => ({
            context: {
              request: { flow: 'f' },
              record: { v: '$record.secret' },
              statement: 's',
              signer: { displayName: 'n', status: 'sent' },
              document: { url: '/d.pdf', pages: 1 },
              verification: { required: [], verified: [] },
            },
          }),
        },
      } as unknown as Parameters<typeof resolvePageSigning>[1]
    )
    const invited = await resolvePageInvitation(
      {
        name: 'join',
        path: '/join',
        invitation: {},
        components: rowList('$invitation.inviter.name'),
      } as unknown as Page,
      {
        app: { name: 'a' } as unknown as App,
        requestQuery: { token: 't' },
        db: {
          readInvitation: async () => ({
            inviterName: '$record.secret',
            inviterImage: '',
            email: 'e@example.com',
            role: 'member',
            expiresAt: '2030-01-01T00:00:00.000Z',
            accountExists: false,
            status: 'pending' as const,
          }),
        } as unknown as Parameters<typeof resolvePageInvitation>[1]['db'],
      }
    )
    const rowText = (page: Page): unknown =>
      (page.components as unknown as readonly { children: readonly { content: string }[] }[])[0]
        ?.children[0]?.content
    expect(rowText(signed)).toBe(`${LITERAL_DOLLAR}record.secret`)
    expect(rowText(invited)).toBe(`${LITERAL_DOLLAR}record.secret`)
  })

  test('canary: a repeated element value that begins an address is held', () => {
    const element = { site: 'javascript:go()', page: 'https://example.com/a' }
    const repeated = expandRepeat(
      {
        type: 'div',
        repeat: { record: 'links', as: 'leg' },
        children: [
          {
            type: 'link',
            href: '$leg.site',
            props: { href: '$leg.site', src: '$leg.page', alt: '$leg.site' },
          },
          {
            type: 'description-list',
            items: [{ term: 't', detail: 'd', action: { href: '$record.site' } }],
          },
        ],
      } as unknown as Component,
      pageRecordScope({ links: [element], site: 'data:text/html,x' })
    )
    const [link, list] = (repeated.children ?? []) as unknown as readonly Record<string, unknown>[]
    expect(link?.['href']).toBeUndefined()
    expect(link?.['props']).toEqual({ src: 'https://example.com/a', alt: 'javascript:go()' })
    const [item] = (list?.['items'] ?? []) as readonly {
      readonly action: { readonly href: unknown }
    }[]
    expect(item?.action.href).toBeUndefined()
  })

  test('canary: the shared rule writes a value empty where it is not text', () => {
    const page = substituteTemplatesDeep(
      [
        {
          type: 'div',
          content: '<p style="color: $x" title="$x">Text</p><script>go("$x")</script>',
        },
      ],
      fillProbe
    ) as readonly { readonly content: string }[]
    expect(page[0]?.content).toBe(
      '<p style="color: " title="&lt;img src=x&gt;">Text</p><script>go("")</script>'
    )
  })

  test('canary: the shared rule fills a value once, a reference it carries held as text', () => {
    const fillReference = (str: string, encode: ((value: string) => string) | undefined): string =>
      str.replaceAll('$param.x', encode === undefined ? '$record.code' : encode('$record.code'))
    const page = substituteTemplatesDeep(
      [
        { type: 'text', content: 'Step $param.x' },
        { type: 'div', content: '<p>Step $param.x</p>' },
        { type: 'list', dataSource: { filter: [{ field: 'code', value: '$param.x' }] } },
      ],
      fillReference,
      undefined,
      { held: 'param' }
    ) as readonly {
      readonly content?: string
      readonly dataSource?: { readonly filter: readonly { readonly value: string }[] }
    }[]
    expect(page[0]?.content).toBe(`Step ${LITERAL_DOLLAR}record.code`)
    expect(page[1]?.content).toBe(`<p>Step ${LITERAL_DOLLAR}record.code</p>`)
    // A data position is read, not printed: its value is what the visitor typed.
    expect(page[2]?.dataSource?.filter[0]?.value).toBe('$record.code')
  })

  test('canary: the shared rule escapes a value in markup and pins a text template', () => {
    const page = substituteTemplatesDeep(
      [
        { type: 'div', content: '<p>$x</p>' },
        { type: 'div', content: '$x' },
      ],
      fillProbe
    ) as readonly { readonly content: string; readonly props?: unknown }[]
    expect(page[0]?.content).toBe('<p>&lt;img src=x&gt;</p>')
    expect(page[1]?.content).toBe('<img src=x>')
    expect(page[1]?.props).toBeDefined()
  })
})
