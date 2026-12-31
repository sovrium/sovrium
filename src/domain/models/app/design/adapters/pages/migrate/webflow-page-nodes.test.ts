/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseHtmlElementTree } from '@/domain/kernel/sanitize/html-element-tree'
import { convertNodes, type NodeContext } from './webflow-page-nodes'
import { readSiteStylesheet } from './webflow-site-stylesheet'

const SCALE = { '3': '0.75rem', '4': '1rem', '8': '2rem', '12': '3rem' }

const convert = (html: string, css = '', context: Partial<NodeContext> = {}) => {
  const tree = parseHtmlElementTree(html)
  const sheet = readSiteStylesheet(css)
  if (!tree.ok || !sheet.ok) throw new Error('unreadable')
  return convertNodes(tree.nodes, '/components', {
    page: 'home',
    path: '/',
    file: 'index.html',
    spacing: SCALE,
    rules: sheet.rules,
    hrefOf: (href) => (href === 'about.html' ? '/about' : undefined),
    formNames: new Set(),
    formsBefore: 0,
    ...context,
  })
}

describe('convertNodes', () => {
  test('a heading keeps its own tag, a paragraph and a quote their elements', () => {
    expect(convert('<h2>Moorings</h2><p>Berths.</p><blockquote>Quote</blockquote>').nodes).toEqual([
      { type: 'text', element: 'h2', content: 'Moorings' },
      { type: 'text', element: 'p', content: 'Berths.' },
      { type: 'text', element: 'blockquote', content: 'Quote' },
    ])
  })

  test('a Text Block is a paragraph: no heading level is read off its class', () => {
    expect(convert('<div class="h3">Checked before every loan</div>').nodes).toEqual([
      { type: 'text', element: 'p', content: 'Checked before every loan' },
    ])
  })

  test('a Div Block is a flex box, a grid or a container by the display its classes set', () => {
    const css =
      '.row{display:flex;gap:1rem}.cards{display:grid;grid-template-columns:repeat(2,1fr)}'
    const { nodes } = convert(
      '<div class="row"><p>a</p></div><div class="cards"><p>b</p></div><div class="plain"><p>c</p></div>',
      css
    )
    expect(nodes.map((node) => [node.type, node.props?.['className']])).toEqual([
      ['flex', 'gap-4'],
      ['grid', 'grid-cols-2'],
      ['container', undefined],
    ])
  })

  test('a VFlex is a column, and its classes’ gap is the one along it', () => {
    const css =
      '.w-layout-vflex{flex-direction:column;display:flex}.stack{grid-row-gap:2rem;grid-column-gap:13px}'
    expect(
      convert('<div class="w-layout-vflex stack"><p>x</p></div>', css).nodes[0]?.props
    ).toEqual({
      className: 'flex-col gap-8',
    })
  })

  test('an off-scale value is reported at its node, with the nearest step', () => {
    const { offScale } = convert(
      '<section><div class="row"><p>x</p></div></section>',
      '.row{display:flex;gap:13px}'
    )
    expect(offScale).toEqual([
      {
        page: 'home',
        node: 'home:/components/0/children/0',
        property: 'gap',
        value: '13px',
        nearestToken: 'spacing.3',
      },
    ])
  })

  test('a Webflow Button is a button, any other link a link pointing at the migrated path', () => {
    expect(
      convert('<a href="contact.html" class="w-button">Book</a><a href="about.html">Our story</a>')
        .nodes
    ).toEqual([
      { type: 'button', content: 'Book' },
      { type: 'link', content: 'Our story', props: { href: '/about' } },
    ])
    expect(convert('<a href="https://example.test/x" class="w-button">Go</a>').nodes).toEqual([
      { type: 'button', content: 'Go', props: { href: 'https://example.test/x' } },
    ])
  })

  test('a link with no target or no text is reported, never given one', () => {
    const { nodes, unmapped } = convert(
      '<a href="javascript:void(0)">Run</a><a href="#top" class="w-inline-block"><img src="images/logo.svg"></a>'
    )
    expect(nodes).toEqual([])
    expect(unmapped).toEqual([
      {
        page: 'home',
        at: 'home:/components/0',
        component: 'Link',
        reason: 'required-value-missing',
        missing: 'href',
      },
      {
        page: 'home',
        at: 'home:/components/0',
        component: 'Link',
        reason: 'required-value-missing',
        missing: 'content',
      },
    ])
  })

  test('an image keeps its export path and alt text, and its file is named to carry', () => {
    const { nodes, leftBehind } = convert('<img src="images/south-quay.jpg?v=1" alt="The quay">')
    expect(nodes).toEqual([
      { type: 'image', props: { src: '/images/south-quay.jpg', alt: 'The quay' } },
    ])
    expect(leftBehind).toEqual([
      { page: 'home', what: 'Image file: south-quay.jpg', file: 'images/south-quay.jpg' },
    ])
  })

  test('an image served from a URL keeps its address, since a migration fetches nothing', () => {
    const { nodes, unmapped, leftBehind } = convert(
      '<img src="https://cdn.prod.website-files.com/a.png" alt="Logo">'
    )
    expect(nodes).toEqual([
      { type: 'image', props: { src: 'https://cdn.prod.website-files.com/a.png', alt: 'Logo' } },
    ])
    expect(unmapped).toEqual([])
    expect(leftBehind).toEqual([])
  })

  test("a relative image is resolved against its page's folder and written from the root", () => {
    const { nodes, leftBehind } = convert('<img src="../images/x.png">', '', {
      file: 'blog/post.html',
    })
    expect(nodes).toEqual([{ type: 'image', props: { src: '/images/x.png' } }])
    expect(leftBehind).toEqual([{ page: 'home', what: 'Image file: x.png', file: 'images/x.png' }])
  })

  test('an image climbing above the export keeps no src and is reported as outside it', () => {
    const { nodes, leftBehind } = convert('<img src="../../x.png" alt="Quay">')
    expect(nodes).toEqual([{ type: 'image', props: { alt: 'Quay' } }])
    expect(leftBehind).toEqual([{ page: 'home', what: 'Image outside the export: ../../x.png' }])
  })

  test('an image written as a data: URL is reported and not carried', () => {
    const { nodes, leftBehind } = convert('<img src="data:image/png;base64,AAAA">')
    expect(nodes).toEqual([{ type: 'image' }])
    expect(leftBehind[0]?.what).toContain('data: URL')
    expect(JSON.stringify(nodes)).not.toContain('base64')
  })

  test('an element the table has no row for is reported where it sat, and nothing inside is read', () => {
    const { nodes, unmapped } = convert(
      '<p>Before</p><div class="w-embed"><script>x()</script><p>inside</p></div><div class="w-dropdown"><p>q</p></div><p>After</p>'
    )
    expect(nodes.map((node) => node.content)).toEqual(['Before', 'After'])
    expect(unmapped.map((entry) => [entry.at, entry.component])).toEqual([
      ['home:/components/1', 'HtmlEmbed'],
      ['home:/components/1', 'DropdownWrapper'],
    ])
  })

  test('Webflow’s runtime scripts are skipped, custom code is reported, a script never becomes a node', () => {
    const { nodes, unmapped } = convert(
      '<script src="js/webflow.js"></script><script>window.tide = "high"</script>'
    )
    expect(nodes).toEqual([])
    expect(unmapped.map((entry) => entry.component)).toEqual(['CustomCode'])
  })

  test('a rich-text block is transparent: its children are mapped in its place', () => {
    const { nodes } = convert(
      '<div class="w-richtext"><h2>A yard</h2><p>Three generations.</p></div>'
    )
    expect(nodes.map((node) => node.element)).toEqual(['h2', 'p'])
  })

  test('text loose among elements is reported, not turned into a paragraph', () => {
    const { nodes, unmapped } = convert('<div>Call us <a href="about.html">here</a></div>')
    expect(nodes[0]?.children).toEqual([
      { type: 'link', content: 'here', props: { href: '/about' } },
    ])
    expect(unmapped).toEqual([
      {
        page: 'home',
        at: 'home:/components/0/children/0',
        component: 'String',
        reason: 'not-in-table',
      },
    ])
  })

  test('a form is one form node naming its extracted form, its inputs absorbed', () => {
    const html =
      '<div class="w-form"><form data-name="Contact"><input name="email" type="email"></form><div class="w-form-done">Thanks</div></div>'
    const converted = convert(`<section>${html}</section>${html}`, '', { path: '/contact' })
    expect(converted.nodes).toEqual([
      { type: 'container', children: [{ type: 'form', formRef: 'contact' }] },
      { type: 'form', formRef: 'contact-2' },
    ])
    expect(converted.forms.map(({ pointer, form }) => [pointer, form.name, form.sourceId])).toEqual(
      [
        ['/components/0/children/0', 'contact', '/contact#form-0'],
        ['/components/1', 'contact-2', '/contact#form-1'],
      ]
    )
  })

  test('a tab set becomes tabs, its links naming the panels and its panes holding them', () => {
    const html =
      '<div class="w-tabs"><div class="w-tab-menu"><a class="w-tab-link">One</a><a class="w-tab-link">Two</a></div>' +
      '<div class="w-tab-content"><div class="w-tab-pane"><p>First</p></div><div class="w-tab-pane"><p>Second</p></div></div></div>'
    expect(convert(html).nodes).toEqual([
      {
        type: 'tabs',
        panels: [{ label: 'One' }, { label: 'Two' }],
        children: [
          { type: 'container', children: [{ type: 'text', element: 'p', content: 'First' }] },
          { type: 'container', children: [{ type: 'text', element: 'p', content: 'Second' }] },
        ],
      },
    ])
    expect(convert('<div class="w-tabs"></div>').unmapped[0]).toMatchObject({ missing: 'panels' })
  })

  test('a Collection list is an unbound container, the list named verbatim', () => {
    const { nodes, unbound } = convert(
      '<div class="blog-list w-dyn-list"><div class="w-dyn-empty">No items</div></div>'
    )
    expect(nodes).toEqual([{ type: 'container' }])
    expect(unbound).toEqual([
      {
        page: 'home',
        node: 'home:/components/0',
        component: 'DynamoWrapper',
        expression: 'Collection list: blog-list w-dyn-list',
      },
    ])
  })

  test('a code block keeps its lines', () => {
    expect(convert('<pre><code>line one\n  line two</code></pre>').nodes).toEqual([
      { type: 'code', content: 'line one\n  line two' },
    ])
  })
})
