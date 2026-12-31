/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { migratedPagesReportSchema } from './migrated-pages-report'
import {
  pageSlugOf,
  planNotionPages,
  type MigratedNode,
  type MigratedPageEntry,
  type NotionPagesResult,
} from './notion-pages-migrate'
import { NOTION_MAX_PAGES } from './notion-pages-parse'

const HANDBOOK = '3f2a9c1e7b4d4e0a9f61c2b8d5e7a013'
const ONBOARDING = '8b1e4d2f6a9c4b3e8d7f1a2c3e4b5d60'

const encoder = new TextEncoder()

const entry = (path: string, text: string) => ({ path, bytes: encoder.encode(text) })

const page = (title: string, body: string): string =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title></head><body><article>${body}</article></body></html>`

/** The hand-made handbook the E2E spec imports: a page and its sub-page, plain HTML. */
const handbookExport = () => [
  entry(
    `Team Handbook ${HANDBOOK}.html`,
    page(
      'Team Handbook',
      `<h1>Team Handbook</h1>
<p>How the harbour office works, from the first tide to the last.</p>
<h2>Before day one</h2>
<details><summary>What to bring</summary><p>Boots, a waterproof and your skipper's licence.</p></details>
<aside>Quiet hours on the pontoons run from 22:00 to 07:00.</aside>
<hr>
<pre><code>VHF channel 12 — harbour office</code></pre>
<ul><li>Check the tide board</li><li>Sign the visitors' book</li></ul>
<p><a href="Team%20Handbook%20${HANDBOOK}/Onboarding%20${ONBOARDING}.html">Onboarding</a></p>`
    )
  ),
  entry(
    `Team Handbook ${HANDBOOK}/Onboarding ${ONBOARDING}.html`,
    page('Onboarding', '<h1>Onboarding</h1><p>Your first week, shift by shift.</p>')
  ),
]

const planned = (result: NotionPagesResult) => {
  if (!result.ok) throw new Error(result.reason)
  return result
}

/** One page holding `body`, converted. */
const convertBody = (body: string) =>
  planned(planNotionPages([entry(`Notes ${HANDBOOK}.html`, page('Notes', body))]))

const nodesOf = (nodes: readonly MigratedNode[]): readonly MigratedNode[] =>
  nodes.flatMap((node) => [node, ...nodesOf(node.children ?? [])])

const componentsOf = (pages: readonly MigratedPageEntry[], name: string) =>
  pages.find((candidate) => candidate.name === name)?.components ?? []

const decodesAsApp = (pages: readonly MigratedPageEntry[]): boolean =>
  Schema.decodeExit(AppSchema)({ name: 'harbour-studio', pages })._tag === 'Success'

describe('planNotionPages: the handbook export', () => {
  const result = planned(planNotionPages(handbookExport()))

  test('writes each page as a new page, the sub-page under its parent’s path', () => {
    expect(result.pages.map(({ name, path }) => ({ name, path }))).toEqual([
      { name: 'team-handbook', path: '/team-handbook' },
      { name: 'onboarding', path: '/team-handbook/onboarding' },
    ])
    expect(result.report.created.map((created) => created.file)).toEqual([
      `Team Handbook ${HANDBOOK}.html`,
      `Team Handbook ${HANDBOOK}/Onboarding ${ONBOARDING}.html`,
    ])
  })

  test('keeps the headings, the toggle, the callout, the divider and the code as kit nodes', () => {
    const handbook = componentsOf(result.pages, 'team-handbook')
    expect(handbook[0]).toMatchObject({ type: 'text', element: 'h1', content: 'Team Handbook' })
    expect(handbook[2]).toMatchObject({ type: 'text', element: 'h2', content: 'Before day one' })
    expect(handbook.map((node) => node.type)).toEqual([
      'text',
      'text',
      'text',
      'collapsible',
      'alert',
      'separator',
      'code',
      'link',
    ])
    expect(handbook[3]).toMatchObject({
      triggerLabel: 'What to bring',
      children: [{ type: 'text', element: 'p' }],
    })
  })

  test('links the sub-page from where it sat, by its migrated path', () => {
    const link = componentsOf(result.pages, 'team-handbook').find((node) => node.type === 'link')
    expect(link).toMatchObject({
      content: 'Onboarding',
      props: { href: '/team-handbook/onboarding' },
    })
  })

  test('reports the bulleted list where it sat and draws nothing for it', () => {
    expect(result.report.unmapped).toEqual([
      {
        page: 'team-handbook',
        at: 'team-handbook:/components/7',
        component: 'bulleted_list_item',
        reason: 'not-in-table',
      },
    ])
  })

  test('gives every node a fresh kebab-case key, unique on its page', () => {
    result.pages.forEach((migrated) => {
      const keys = nodesOf(migrated.components).map((node) => node.key)
      expect(new Set(keys).size).toBe(keys.length)
      keys.forEach((key) => expect(key).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/))
    })
  })

  test('writes pages the whole app schema accepts', () => {
    expect(decodesAsApp(result.pages)).toBe(true)
  })

  test('returns a section the report schema accepts, with the Notion facts', () => {
    expect(Schema.decodeExit(migratedPagesReportSchema)(result.report)._tag).toBe('Success')
    expect(result.report).toMatchObject({
      status: 'converted',
      source: 'notion',
      facts: 'notion/2026-10-19',
      forms: [],
      templates: { created: false },
    })
  })

  test('counts each page’s structure', () => {
    expect(result.report.structure[0]).toEqual({
      page: 'team-handbook',
      nodes: 9,
      depth: 2,
      types: { text: 4, collapsible: 1, alert: 1, separator: 1, code: 1, link: 1 },
    })
  })

  test('gives the same plan for the same export, byte for byte', () => {
    expect(JSON.stringify(planNotionPages(handbookExport()))).toBe(JSON.stringify(result))
  })
})

const notionPage = (body: string) =>
  `<html><head><title>Field guide</title></head><body><article id="a" class="page sans"><header><div class="page-header-icon"><span class="icon">⚓</span></div><h1 class="page-title">Field guide</h1></header><div class="page-body">${body}</div></article></body></html>`

const convertNotion = (body: string) =>
  planned(planNotionPages([entry(`Field guide ${HANDBOOK}.html`, notionPage(body))]))

describe('planNotionPages: blocks in the markup Notion’s HTML export writes', () => {
  test('reads the title from the header and the blocks from the page body', () => {
    const { pages } = convertNotion('<p id="b" class="">Read me first.</p>')
    expect(pages[0]?.name).toBe('field-guide')
    expect(pages[0]?.components).toMatchObject([
      { type: 'text', element: 'h1', content: 'Field guide' },
      { type: 'text', element: 'p', content: 'Read me first.' },
    ])
  })

  test('a callout figure becomes an alert, its icon not carried', () => {
    const { pages } = convertNotion(
      '<figure class="block-color-gray_background callout"><div style="font-size:1.5em"><span class="icon">💡</span></div><div style="width:100%">Tide tables change in March.</div></figure>'
    )
    expect(pages[0]?.components[1]).toMatchObject({
      type: 'alert',
      content: 'Tide tables change in March.',
    })
  })

  test('a toggle list item becomes a collapsible', () => {
    const { pages } = convertNotion(
      '<ul class="toggle"><li><details open=""><summary>Winter rules</summary><p>No hot work.</p></details></li></ul>'
    )
    expect(pages[0]?.components[1]).toMatchObject({
      type: 'collapsible',
      triggerLabel: 'Winter rules',
      children: [{ type: 'text', content: 'No hot work.' }],
    })
  })

  test('a column list of equal columns becomes a grid of containers', () => {
    const { pages, report } = convertNotion(
      '<div class="column-list"><div style="width:50%" class="column"><p>Left</p></div><div style="width:50%" class="column"><p>Right</p></div></div>'
    )
    expect(pages[0]?.components[1]).toMatchObject({
      type: 'grid',
      props: { className: 'grid-cols-2' },
      children: [
        { type: 'container', children: [{ type: 'text', content: 'Left' }] },
        { type: 'container', children: [{ type: 'text', content: 'Right' }] },
      ],
    })
    expect(report.offScale).toEqual([])
    expect(decodesAsApp(pages)).toBe(true)
  })

  test('unequal column widths are reported off the scale, never rounded', () => {
    const { pages, report } = convertNotion(
      '<div class="column-list"><div style="width:62.5%" class="column"><p>Wide</p></div><div style="width:37.5%" class="column"><p>Narrow</p></div></div>'
    )
    expect(pages[0]?.components[1]?.props).toBeUndefined()
    expect(report.offScale).toEqual([
      {
        page: 'field-guide',
        node: 'field-guide:/components/1',
        property: 'columns',
        value: '62.5%, 37.5%',
      },
    ])
  })

  test('more columns than the grid holds are reported with their count', () => {
    const columns = Array.from({ length: 13 }, () => '<div class="column"><p>x</p></div>').join('')
    const { report } = convertNotion(`<div class="column-list">${columns}</div>`)
    expect(report.offScale).toEqual([expect.objectContaining({ property: 'columns', value: '13' })])
  })

  test('an image figure becomes an image, its caption the alternative text, its file left behind', () => {
    const { pages, report } = convertNotion(
      `<figure class="image"><a href="Field%20guide%20${HANDBOOK}/quay.png"><img src="Field%20guide%20${HANDBOOK}/quay.png"></a><figcaption>The south quay</figcaption></figure>`
    )
    expect(pages[0]?.components[1]).toMatchObject({
      type: 'image',
      props: { src: `/Field%20guide%20${HANDBOOK}/quay.png`, alt: 'The south quay' },
    })
    expect(report.leftBehind).toEqual([
      {
        page: 'field-guide',
        what: 'Image file: quay.png',
        file: `Field guide ${HANDBOOK}/quay.png`,
      },
    ])
  })

  test('an image hosted elsewhere keeps its URL and leaves nothing behind', () => {
    const { pages, report } = convertNotion(
      '<figure class="image"><img src="https://images.example.org/quay.jpg" alt="Quay"></figure>'
    )
    expect(pages[0]?.components[1]?.props).toEqual({
      src: 'https://images.example.org/quay.jpg',
      alt: 'Quay',
    })
    expect(report.leftBehind).toEqual([])
  })

  test('an image with no source is reported, never drawn empty', () => {
    const { pages, report } = convertNotion('<figure class="image"><img></figure>')
    expect(pages[0]?.components).toHaveLength(1)
    expect(report.unmapped).toEqual([
      expect.objectContaining({
        component: 'image',
        reason: 'required-value-missing',
        missing: 'src',
      }),
    ])
  })

  test('a table of contents becomes a toc', () => {
    const { pages } = convertNotion(
      '<nav class="block-color-gray table_of_contents"><div class="table_of_contents-item"><a href="#x">Rules</a></div></nav>'
    )
    expect(pages[0]?.components[1]).toMatchObject({ type: 'toc' })
  })

  test('an inline database is left behind, naming its CSV', () => {
    const result = planned(
      planNotionPages([
        entry(
          `Field guide ${HANDBOOK}.html`,
          notionPage(
            '<div class="collection-content"><h4 class="collection-title">Reading list</h4><table class="collection-content"><tr><td>x</td></tr></table></div>'
          )
        ),
        entry(`Field guide ${HANDBOOK}/Reading list ${ONBOARDING}.csv`, 'Name\nTides\n'),
      ])
    )
    expect(result.pages[0]?.components).toHaveLength(1)
    expect(result.report.leftBehind).toEqual([
      {
        page: 'field-guide',
        what: 'Inline database: Reading list',
        file: `Field guide ${HANDBOOK}/Reading list ${ONBOARDING}.csv`,
      },
    ])
  })

  test('a link-to-page figure to a page of the export becomes a link to its path', () => {
    const result = planned(
      planNotionPages([
        entry(
          `Field guide ${HANDBOOK}.html`,
          notionPage(
            `<figure class="link-to-page"><a href="Field%20guide%20${HANDBOOK}/Knots%20${ONBOARDING}.html"><span class="icon">📄</span>Knots</a></figure>`
          )
        ),
        entry(
          `Field guide ${HANDBOOK}/Knots ${ONBOARDING}.html`,
          page('Knots', '<p>Bowline first.</p>')
        ),
      ])
    )
    expect(result.pages[0]?.components[1]).toMatchObject({
      type: 'link',
      content: 'Knots',
      props: { href: '/field-guide/knots' },
    })
  })
})

describe('planNotionPages: what is reported rather than drawn', () => {
  test.each([
    ['<ol><li>One</li></ol>', 'numbered_list_item'],
    ['<ul class="to-do-list"><li>Pump the bilge</li></ul>', 'to_do'],
    ['<table class="simple-table"><tr><td>a</td></tr></table>', 'table'],
    ['<figure class="equation"><div>x^2</div></figure>', 'equation'],
    ['<figure class="bookmark"><a href="https://example.org">Example</a></figure>', 'bookmark'],
    ['<video src="clip.mp4"></video>', 'video'],
    ['<iframe src="https://example.org"></iframe>', 'embed'],
    ['<form><input name="email"></form>', 'form'],
    ['<marquee>Old web</marquee>', '<marquee>'],
  ])('%s is reported as %s, with nothing drawn', (body, component) => {
    const { pages, report } = convertBody(`<p>Before</p>${body}`)
    expect(pages[0]?.components).toHaveLength(1)
    expect(report.unmapped).toEqual([
      { page: 'notes', at: 'notes:/components/1', component, reason: 'not-in-table' },
    ])
  })

  test('a toggle with no summary is reported for its missing trigger label', () => {
    const { pages, report } = convertBody('<details><summary></summary><p>Hidden</p></details>')
    expect(pages[0]?.components).toEqual([])
    expect(report.unmapped).toEqual([
      {
        page: 'notes',
        at: 'notes:/components/0',
        component: 'toggle',
        reason: 'required-value-missing',
        missing: 'triggerLabel',
      },
    ])
  })

  test('an unmapped block inside a toggle is reported at its place in the region', () => {
    const { report } = convertBody(
      '<details><summary>More</summary><p>Kept</p><ol><li>x</li></ol></details>'
    )
    expect(report.unmapped).toEqual([
      expect.objectContaining({ at: 'notes:/components/0/children/1' }),
    ])
  })

  test('a mention arrives unbound: its text kept, its markup listed verbatim', () => {
    const { pages, report } = convertBody(
      '<p>Ask <span class="user">@Marie</span> before <time>@October 19, 2026</time>.</p>'
    )
    expect(pages[0]?.components[0]).toMatchObject({
      content: 'Ask @Marie before @October 19, 2026.',
    })
    expect(report.unbound).toEqual([
      {
        page: 'notes',
        node: 'notes:/components/0',
        component: 'paragraph',
        expression: '<span class="user">@Marie</span>',
      },
      {
        page: 'notes',
        node: 'notes:/components/0',
        component: 'paragraph',
        expression: '<time>@October 19, 2026</time>',
      },
    ])
  })

  test('never reads a script or a style, and draws nothing for them', () => {
    const { pages, report } = convertBody(
      '<script>window.secret = "x"</script><style>p{}</style><p>Plain</p>'
    )
    expect(pages[0]?.components).toEqual([
      { type: 'text', key: 'text-1', element: 'p', content: 'Plain' },
    ])
    expect(JSON.stringify(report)).not.toContain('secret')
  })

  test('skips the empty paragraphs Notion writes for blank lines', () => {
    const { pages } = convertBody('<p></p><p>  </p><p>Text</p>')
    expect(pages[0]?.components).toHaveLength(1)
  })
})

describe('planNotionPages: refusing a page the config already holds', () => {
  test('a page whose name the config holds is refused, the others still created', () => {
    const { pages, report } = planned(
      planNotionPages(handbookExport(), { pages: [{ name: 'onboarding', path: '/onboarding' }] })
    )
    expect(report.refused).toEqual([
      expect.objectContaining({ page: 'onboarding', reason: 'page-name-collision' }),
    ])
    expect(pages.map((migrated) => migrated.name)).toEqual(['team-handbook'])
    expect(report.created.map((created) => created.name)).toEqual(['team-handbook'])
    expect(report.structure.map((counted) => counted.page)).toEqual(['team-handbook'])
  })

  test('a page whose path the config holds is refused on its path', () => {
    const { report } = planned(
      planNotionPages(handbookExport(), { pages: [{ name: 'handbook', path: '/team-handbook' }] })
    )
    expect(report.refused).toEqual([
      expect.objectContaining({ page: 'team-handbook', reason: 'page-path-collision' }),
    ])
  })

  test('a refused page’s findings are not reported as if it were written', () => {
    const { report } = planned(
      planNotionPages(handbookExport(), { pages: [{ name: 'team-handbook', path: '/x' }] })
    )
    expect(report.unmapped).toEqual([])
  })
})

describe('planNotionPages: naming', () => {
  test('folds accents and drops what a slug cannot hold', () => {
    expect(pageSlugOf('Café du Port — Été 2026')).toBe('cafe-du-port-ete-2026')
    expect(pageSlugOf('⚓️')).toBe('page')
  })

  test('two pages of one title get distinct names and paths, the second by its id', () => {
    const other = 'aaaaaaaabbbbccccddddeeeeeeeeeeee'
    const { pages } = planned(
      planNotionPages([
        entry(`Notes ${HANDBOOK}.html`, page('Notes', '<p>One</p>')),
        entry(`Notes ${other}.html`, page('Notes', '<p>Two</p>')),
      ])
    )
    expect(pages.map(({ name, path }) => ({ name, path }))).toEqual([
      { name: 'notes', path: '/notes' },
      { name: 'notes-aaaaaaaa', path: '/notes-aaaaaaaa' },
    ])
  })

  test('without folders for sub-pages, a page linked from another becomes its sub-page', () => {
    const { pages } = planned(
      planNotionPages([
        entry(
          `Team Handbook ${HANDBOOK}.html`,
          page('Team Handbook', `<p><a href="Onboarding%20${ONBOARDING}.html">Onboarding</a></p>`)
        ),
        entry(`Onboarding ${ONBOARDING}.html`, page('Onboarding', '<p>Week one.</p>')),
      ])
    )
    expect(pages.map((migrated) => migrated.path)).toEqual([
      '/team-handbook',
      '/team-handbook/onboarding',
    ])
  })

  test('a page named without the 32-hex id is still read, under its title', () => {
    const { pages } = planned(
      planNotionPages([entry('Harbour rules.html', page('Harbour rules', '<p>x</p>'))])
    )
    expect(pages[0]?.name).toBe('harbour-rules')
  })
})

const row = (title: string) =>
  `<html><head><title>${title}</title></head><body><article><header><h1 class="page-title">${title}</h1><table class="properties"><tr><th>Status</th><td>Done</td></tr></table></header><div class="page-body"></div></article></body></html>`
describe('planNotionPages: database rows', () => {
  test('the pages of a database’s rows are left behind on the page above them', () => {
    const { pages, report } = planned(
      planNotionPages([
        entry(
          `Tasks ${HANDBOOK}.html`,
          page(
            'Tasks',
            '<div class="collection-content"><h4 class="collection-title">Tasks</h4></div>'
          )
        ),
        entry(`Tasks ${HANDBOOK}/Paint the hull ${ONBOARDING}.html`, row('Paint the hull')),
        entry(
          `Tasks ${HANDBOOK}/Fix the winch aaaaaaaabbbbccccddddeeeeeeeeeeee.html`,
          row('Fix the winch')
        ),
      ])
    )
    expect(pages.map((migrated) => migrated.name)).toEqual(['tasks'])
    expect(report.leftBehind).toContainEqual({
      page: 'tasks',
      what: 'Database rows: 2 pages',
      file: `Tasks ${HANDBOOK}`,
    })
  })
})

describe('planNotionPages: refusing the export', () => {
  test('an export with no page is refused, naming both formats', () => {
    const result = planNotionPages([entry('image.png', 'x')])
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('.html') })
  })

  test('an export with more pages than one import reads is refused', () => {
    const many = Array.from({ length: NOTION_MAX_PAGES + 1 }, (_, index) =>
      entry(`Page ${index}.html`, '<p>x</p>')
    )
    expect(planNotionPages(many)).toEqual({
      ok: false,
      reason: expect.stringContaining('export the workspace in parts'),
    })
  })

  test('a page nested past the HTML depth bound refuses the export, never arrives with a hole', () => {
    const deep = `${'<div>'.repeat(400)}x${'</div>'.repeat(400)}`
    expect(planNotionPages([entry('Deep.html', deep)])).toEqual({
      ok: false,
      reason: 'the page Deep.html nests too deep',
    })
  })

  test('malformed HTML is read the way a browser would, never thrown on', () => {
    const { pages } = convertBody('<p>Unclosed <b>bold<h2>Then a heading')
    expect(pages[0]?.components.length).toBeGreaterThan(0)
  })
})

describe('planNotionPages: the Markdown & CSV export', () => {
  test('reads its pages when the export holds no HTML', () => {
    const { pages, report } = planned(
      planNotionPages([
        entry(
          `Team Handbook ${HANDBOOK}.md`,
          [
            '# Team Handbook',
            '',
            'How the office works.',
            '',
            '<aside>',
            'Quiet hours from 22:00.',
            '</aside>',
            '',
            '- Check the tide board',
            '- Sign the book',
            '',
            '```',
            'VHF 12',
            '```',
            '',
            `[Onboarding](Team%20Handbook%20${HANDBOOK}/Onboarding%20${ONBOARDING}.md)`,
            '',
            `[Reading list](Team%20Handbook%20${HANDBOOK}/Reading%20list%20${ONBOARDING}.csv)`,
          ].join('\n')
        ),
        entry(
          `Team Handbook ${HANDBOOK}/Onboarding ${ONBOARDING}.md`,
          '# Onboarding\n\nWeek one.\n'
        ),
        entry(`Team Handbook ${HANDBOOK}/Reading list ${ONBOARDING}.csv`, 'Name\n'),
      ])
    )
    expect(pages.map((migrated) => migrated.path)).toEqual([
      '/team-handbook',
      '/team-handbook/onboarding',
    ])
    expect(pages[0]?.components.map((node) => node.type)).toEqual([
      'text',
      'text',
      'alert',
      'code',
      'link',
    ])
    expect(report.unmapped).toEqual([
      expect.objectContaining({
        component: 'bulleted_list_item',
        at: 'team-handbook:/components/3',
      }),
    ])
    expect(report.leftBehind).toEqual([
      expect.objectContaining({ what: 'Inline database: Reading list' }),
    ])
    expect(decodesAsApp(pages)).toBe(true)
  })
})

describe('planNotionPages: a long page', () => {
  test('converts fifty thousand blocks, each its own node with its own key', () => {
    // Joining the converted siblings and the keyed nodes per block would make
    // this quadratic: past Bun's test timeout at this size.
    const blocks = 50_000
    const result = convertBody(`<h1>Notes</h1>${'<p>Tide</p>'.repeat(blocks)}`)
    const nodes = nodesOf(componentsOf(result.pages, 'notes'))
    const paragraphs = nodes.filter((node) => node.element === 'p')
    expect(paragraphs).toHaveLength(blocks)
    expect(new Set(nodes.map((node) => node.key)).size).toBe(nodes.length)
  })
})
