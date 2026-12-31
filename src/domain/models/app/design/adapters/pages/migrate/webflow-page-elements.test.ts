/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  parseHtmlElementTree,
  type HtmlElementNode,
} from '@/domain/kernel/sanitize/html-element-tree'
import { isTextOnly, webflowElementOf } from './webflow-page-elements'

const WEBFLOW_TYPINGS = join(
  import.meta.dir,
  ...Array.from({ length: 8 }, () => '..'),
  'scripts/baselines/design-system-adapters/webflow/2.2.2/reference/typings/elements-generated.d.ts.txt'
)

const elementOf = (html: string): HtmlElementNode => {
  const tree = parseHtmlElementTree(html)
  const [node] = tree.ok ? tree.nodes : []
  if (node?.kind !== 'element') throw new Error('no element')
  return node
}

const nameOf = (html: string): string => {
  const kind = webflowElementOf(elementOf(html))
  return kind.kind === 'element' ? kind.name : 'skip'
}

describe('webflowElementOf', () => {
  test.each([
    ['<section class="hero"></section>', 'Section'],
    ['<div class="w-layout-blockcontainer w-container"></div>', 'Container'],
    ['<div class="services w-layout-grid"></div>', 'Grid'],
    ['<div class="w-layout-hflex"></div>', 'HFlex'],
    ['<div class="w-layout-vflex flex-block-6"></div>', 'VFlex'],
    ['<div class="dropdown-2 w-dropdown"></div>', 'DropdownWrapper'],
    ['<div class="w-embed"></div>', 'HtmlEmbed'],
    ['<div class="w-video w-embed"></div>', 'Video'],
    ['<div class="w-form"></div>', 'FormWrapper'],
    ['<div class="w-richtext"></div>', 'RichText'],
    ['<div class="w-dyn-list"></div>', 'DynamoWrapper'],
    ['<div class="w-tabs"></div>', 'TabsWrapper'],
    ['<h3>Moorings</h3>', 'Heading'],
    ['<p>Text</p>', 'Paragraph'],
    ['<a href="#" class="w-button">Go</a>', 'Link'],
    ['<a class="link-block w-inline-block">Go</a>', 'Link'],
    ['<img src="images/a.png">', 'Image'],
    ['<pre>code</pre>', 'CodeBlock'],
    ['<ul><li>a</li></ul>', 'List'],
    ['<div class="h3">Checked before every loan</div>', 'Block'],
    ['<nav class="dropdown-list"></nav>', 'Block'],
    ['<marquee>old</marquee>', 'DOM'],
  ])('reads %p as %p', (html, name) => expect(nameOf(html)).toBe(name))

  test('every name it gives is an element type Webflow’s pinned typings declare', () => {
    const typings = readFileSync(WEBFLOW_TYPINGS, 'utf-8')
    const names = [
      'Section',
      'Container',
      'Grid',
      'HFlex',
      'VFlex',
      'DropdownWrapper',
      'HtmlEmbed',
      'Video',
      'FormWrapper',
      'RichText',
      'DynamoWrapper',
      'TabsWrapper',
      'Heading',
      'Paragraph',
      'Link',
      'Image',
      'CodeBlock',
      'List',
      'ListItem',
      'Block',
      'DOM',
      'CustomCode',
      'NavbarWrapper',
      'SliderWrapper',
      'LightboxWrapper',
      'BackgroundVideoWrapper',
      'MapWidget',
      'Pagination',
      'LocalesWrapper',
      'Row',
      'Column',
      'Figure',
      'Figcaption',
      'Iframe',
      'FormForm',
      'FormBlockLabel',
      'FormTextInput',
      'FormTextarea',
      'FormSelect',
      'FormButton',
      'Span',
      'Strong',
      'Emphasized',
      'InlineCode',
      'Superscript',
      'Subscript',
      'Blockquote',
      'String',
    ]
    for (const name of names) expect(typings, name).toContain(`type: '${name}'`)
  })

  test('skips Webflow’s runtime scripts, and names any other script custom code', () => {
    expect(nameOf('<script src="js/webflow.js" type="text/javascript"></script>')).toBe('skip')
    expect(
      nameOf(
        '<script src="https://d3e54v103j8qbb.cloudfront.net/js/jquery-3.5.1.min.dc5e7f18c8.js?site=1"></script>'
      )
    ).toBe('skip')
    expect(nameOf('<script>window.tide = 1</script>')).toBe('CustomCode')
    expect(nameOf('<script src="https://cdn.example.test/x.js"></script>')).toBe('CustomCode')
  })

  test('skips the document’s machinery', () => {
    expect(nameOf('<style>.a{}</style>')).toBe('skip')
    expect(nameOf('<br>')).toBe('skip')
  })
})

describe('isTextOnly', () => {
  test('is true for text and the tags that format it', () => {
    expect(
      isTextOnly(elementOf('<div>Yield. <br>Right <strong>inside</strong></div>').children)
    ).toBe(true)
  })

  test('is false once an element of its own sits inside', () => {
    expect(isTextOnly(elementOf('<div>Go <a href="#">here</a></div>').children)).toBe(false)
    expect(isTextOnly(elementOf('<div><div>Nested</div></div>').children)).toBe(false)
    expect(isTextOnly(elementOf('<div><span class="w-embed">x</span></div>').children)).toBe(false)
  })
})
