/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { migratedPagesReportSchema } from './migrated-pages-report'
import { planWebflowPages, type WebflowPageEntry } from './webflow-pages-migrate'
import type { WebflowExportEntry } from './webflow-pages-parse'

/**
 * The Webflow page migration, on a small hand-made export written in the
 * grammar of a real one, and on the larger sample pinned with the Webflow
 * facts (`webflow/2.2.2/export-sample/site-export/`, written here in the shape
 * Webflow exports), read only.
 */

const SAMPLES = join(
  import.meta.dir,
  ...Array.from({ length: 8 }, () => '..'),
  'scripts/baselines/design-system-adapters/webflow/2.2.2/export-sample'
)

const encoder = new TextEncoder()
const entry = (path: string, text: string): WebflowExportEntry => ({
  path,
  bytes: encoder.encode(text),
})

const SCALE = { '3': '0.75rem', '4': '1rem', '6': '1.5rem', '8': '2rem', '12': '3rem' }

const page = (title: string, body: string) =>
  `<!DOCTYPE html><html><head><title>${title}</title></head><body>${body}<script src="js/webflow.js"></script></body></html>`

const HARBOUR: readonly WebflowExportEntry[] = [
  entry(
    'index.html',
    page(
      'Harbour Studio',
      '<section class="hero"><div class="w-container"><h1>Harbour Studio</h1><a href="contact.html" class="w-button">Book a mooring</a></div></section>' +
        '<div class="services w-layout-grid"><div class="card"><h3>Moorings</h3></div><div class="card"><h3>Repairs</h3></div></div>' +
        '<div class="cta-row"><a href="about.html">Our story</a></div>'
    )
  ),
  entry('about.html', page('About', '<h1>Since 1987</h1><img src="images/quay.jpg" alt="Quay">')),
  entry(
    'contact.html',
    page(
      'Contact',
      '<div class="w-form"><form data-name="Mooring request"><input name="name" type="text" required=""></form><div class="w-form-done">Thanks</div></div>'
    )
  ),
  entry('css/webflow.css', '.w-container{max-width:940px}'),
  entry(
    'css/harbour-studio.webflow.css',
    ':root{--colors--text:#0b1f2a}.hero{padding:3rem}.services{display:grid;grid-template-columns:repeat(2,1fr);gap:2rem}.cta-row{display:flex;gap:13px}'
  ),
]

const plan = (
  entries: readonly WebflowExportEntry[],
  spacing: Readonly<Record<string, string>> = SCALE
) => {
  const result = planWebflowPages(entries, { spacing })
  if (!result.ok) throw new Error(result.reason)
  return result
}

const nodesOf = (entry: WebflowPageEntry | undefined) => {
  const walk = (
    nodes: readonly NonNullable<WebflowPageEntry['components']>[number][]
  ): typeof nodes => nodes.flatMap((node) => [node, ...walk(node.children ?? [])])
  return walk(entry?.components ?? [])
}

const decodesAsApp = (
  pages: readonly unknown[],
  spacing: Readonly<Record<string, string>> = SCALE
): boolean =>
  Schema.decodeUnknownExit(AppSchema)({ name: 'migrated', design: { spacing }, pages })._tag ===
  'Success'

describe('planWebflowPages on a hand-made export', () => {
  const result = plan(HARBOUR)

  test('makes one new page per HTML file, index.html the home page at the root', () => {
    expect(result.report.created.map(({ name, path, file }) => [name, path, file])).toEqual([
      ['home', '/', 'index.html'],
      ['about', '/about', 'about.html'],
      ['contact', '/contact', 'contact.html'],
    ])
    expect(result.pages.map((entry) => entry.meta.title)).toEqual([
      'Harbour Studio',
      'About',
      'Contact',
    ])
  })

  test('the section is a Webflow section, read against the pinned facts', () => {
    expect(Schema.is(migratedPagesReportSchema)(result.report)).toBe(true)
    expect(result.report).toMatchObject({
      status: 'converted',
      source: 'webflow',
      facts: 'webflow/2.2.2',
    })
    expect(result.report.templates.created).toBe(false)
  })

  test('keys every node, unique within its page', () => {
    for (const entry of result.pages) {
      const keys = nodesOf(entry).map((node) => node.key)
      expect(keys.every((key) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key ?? ''))).toBe(true)
      expect(new Set(keys).size).toBe(keys.length)
    }
  })

  test('writes the layout on the scale and reports the rest', () => {
    const home = nodesOf(result.pages[0])
    expect(home.find((node) => node.type === 'grid')?.props).toEqual({
      className: 'grid-cols-2 gap-8',
    })
    expect(home[0]?.props).toEqual({ className: 'p-12' })
    expect(result.report.offScale).toEqual([
      {
        page: 'home',
        node: 'home:/components/2',
        property: 'gap',
        value: '13px',
        nearestToken: 'spacing.3',
      },
    ])
  })

  test('points a link at the page it names, by the page’s migrated path', () => {
    const home = nodesOf(result.pages[0])
    expect(home.find((node) => node.content === 'Book a mooring')).toMatchObject({
      type: 'button',
      props: { href: '/contact' },
    })
    expect(home.find((node) => node.content === 'Our story')).toMatchObject({
      type: 'link',
      props: { href: '/about' },
    })
  })

  test('returns the form, and the page holds one form node naming it', () => {
    expect(result.forms).toHaveLength(1)
    const [form] = result.forms
    expect(form).toMatchObject({
      name: 'mooring-request',
      sourceId: '/contact#form-0',
      successMessage: 'Thanks',
    })
    expect(result.pages[2]?.components).toEqual([
      { type: 'form', key: 'form-1', formRef: 'mooring-request' },
    ])
    expect(result.report.forms).toEqual([
      {
        page: 'contact',
        node: 'contact:/components/0',
        form: 'mooring-request',
        sourceId: '/contact#form-0',
      },
    ])
  })

  test('names the stylesheet whose :root declares the site’s Variables, and writes no design', () => {
    expect(result.report.tokens).toEqual({
      stylesheet: 'css/harbour-studio.webflow.css',
      command: 'sovrium design-system import <folder>/css/harbour-studio.webflow.css --from css',
    })
  })

  test('the structure the section records is the structure written', () => {
    const home = result.report.structure[0]
    expect(home?.nodes).toBe(nodesOf(result.pages[0]).length)
    expect(home?.types['text']).toBe(
      nodesOf(result.pages[0]).filter((node) => node.type === 'text').length
    )
  })

  test('the pages holding no form decode as an app on the same scale', () => {
    // The contact page's form node names a form the import's forms mapper writes; the
    // whole app, forms included, is decoded there, once, before anything is written.
    expect(decodesAsApp(result.pages.slice(0, 2))).toBe(true)
  })

  test('gives the same pages and the same section for the same export', () => {
    expect(JSON.stringify(plan(HARBOUR))).toBe(JSON.stringify(result))
  })

  test('names no stylesheet when the site declares no Variables', () => {
    const plain = HARBOUR.map((file) =>
      file.path === 'css/harbour-studio.webflow.css'
        ? entry(file.path, '.hero{padding:3rem}')
        : file
    )
    expect(plan(plain).report.tokens).toBeUndefined()
  })

  test('names nested pages by their folder, and a page whose name starts with a digit by a letter', () => {
    const named = plan([
      entry('blog/index.html', page('Blog', '<p>x</p>')),
      entry('blog/first-post.html', page('Post', '<p>y</p>')),
      entry('404.html', page('Not found', '<p>z</p>')),
    ])
    expect(named.report.created.map(({ name, path }) => [name, path])).toEqual([
      ['blog', '/blog'],
      ['blog-first-post', '/blog/first-post'],
      ['page-404', '/404'],
    ])
  })

  test('refuses an export that holds no page', () => {
    expect(planWebflowPages([entry('css/webflow.css', '')])).toEqual({
      ok: false,
      reason: 'holds no Webflow page (no `.html` file)',
    })
  })
})

const pinnedSite = (): readonly WebflowExportEntry[] => {
  const dir = join(SAMPLES, 'site-export')
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && !/^LICEN[CS]E/.test(file.name))
    .map((file) => {
      const path = join(file.parentPath, file.name)
      return {
        path: relative(dir, path).replaceAll('\\', '/'),
        bytes: new Uint8Array(readFileSync(path)),
      }
    })
}

/** The pinned sample's scale: every gap it writes is a step but 30px and 98px (as its spec states). */
const REAL_SCALE = {
  '0-5': '0.125rem',
  '1': '0.25rem',
  '2': '0.5rem',
  '2-5': '0.625rem',
  '3': '0.75rem',
  '4': '1rem',
  '6': '1.5rem',
  '7': '1.75rem',
  '8': '2rem',
  '10': '2.5rem',
  '14': '3.5rem',
  '16': '4rem',
  '18': '4.5rem',
  '25': '6.25rem',
}

describe('planWebflowPages on the pinned Webflow code export', () => {
  const result = plan(pinnedSite(), REAL_SCALE)
  const home = nodesOf(result.pages[0])

  test('index.html is the one page, home at the root', () => {
    expect(result.report.created.map(({ name, path, file }) => [name, path, file])).toEqual([
      ['home', '/', 'index.html'],
    ])
    expect(result.pages[0]?.meta.title).toBe('Lending')
  })

  test('decodes as a page of an app on the same scale', () => {
    expect(decodesAsApp(result.pages, REAL_SCALE)).toBe(true)
  })

  test('its Text Blocks are text, its sections containers, its stacks flex boxes', () => {
    expect(home.find((node) => node.content === 'Checked before every loan')).toMatchObject({
      type: 'text',
      element: 'p',
    })
    expect(home.map((node) => node.type)).toEqual(
      expect.arrayContaining(['container', 'flex', 'link', 'image'])
    )
    expect(home.some((node) => node.element?.startsWith('h') === true)).toBe(false)
  })

  test('its dropdowns are reported where they sat, all twelve', () => {
    expect(
      result.report.unmapped.filter((entry) => entry.component === 'DropdownWrapper')
    ).toHaveLength(12)
  })

  test('its 98px gap is reported with the step to snap to, and only off-scale values are', () => {
    expect(result.report.offScale).toContainEqual(
      expect.objectContaining({ property: 'gap', value: '98px', nearestToken: 'spacing.25' })
    )
    const gaps = result.report.offScale
      .filter((entry) => entry.property === 'gap')
      .map((entry) => entry.value)
    expect(gaps.every((value) => value === '98px' || value === '30px')).toBe(true)
    expect(home.flatMap((node) => node.props?.['className']?.split(' ') ?? [])).toContain('gap-4')
  })

  test('carries no script and no CDN URL, and names no token stylesheet (no Variables, fact c5)', () => {
    const written = JSON.stringify(result.pages)
    expect(written).not.toContain('<script')
    expect(written).not.toContain('cloudfront.net')
    expect(result.report.tokens).toBeUndefined()
    expect(result.forms).toEqual([])
  })

  test('names every image file it shows for the operator to carry', () => {
    const images = home.filter((node) => node.type === 'image')
    expect(
      result.report.leftBehind.filter((item) => item.what.startsWith('Image file:'))
    ).toHaveLength(images.length)
  })
})

describe('planWebflowPages on a malformed link', () => {
  test('a link holding a stray percent sign is reported, never ends the import', () => {
    const result = plan([
      entry('index.html', page('Home', '<a href="rates%zz.html">Rates</a>')),
      entry('about.html', page('About', '<a href="index.html">Home</a>')),
    ])
    expect(result.report.created.map(({ name }) => name)).toEqual(['home', 'about'])
    expect(result.report.unmapped).toContainEqual(
      expect.objectContaining({ page: 'home', component: 'Link', missing: 'href' })
    )
  })
})

describe('planWebflowPages on a long page', () => {
  test('converts a hundred thousand paragraphs, each its own node with its own key', () => {
    // Joining the converted siblings and the keyed nodes per element would make
    // this quadratic: past Bun's test timeout at this size.
    const paragraphs = 100_000
    const result = plan([entry('index.html', page('Home', '<p>Tide</p>'.repeat(paragraphs)))])
    const [home] = result.pages
    expect(home?.components).toHaveLength(paragraphs)
    expect(home?.components.at(-1)?.key).toBe(`text-${paragraphs}`)
  })
})
