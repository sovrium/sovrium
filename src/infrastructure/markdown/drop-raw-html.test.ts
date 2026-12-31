/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderMarkdownToHtml } from './markdown-it-renderer'

/** The rule runs inside the page renderer; it is exercised through it. */
const render = (source: string) => renderMarkdownToHtml(source)

describe('drop_raw_html', () => {
  test('an inline script with no close tag takes the rest of its paragraph with it', () => {
    const { html } = render('Hi <script>alert(1) and more\n\nnext para')
    expect(html).not.toContain('alert')
    expect(html).not.toContain('script')
    expect(html).toContain('<p>next para</p>')
  })

  test('an inline script whose close tag is on the next line drops both lines of code', () => {
    const { html } = render('Hi <script>alert(1)\nmore</script> after')
    expect(html).not.toContain('alert')
    expect(html).not.toContain('more')
    expect(html).toContain('after')
  })

  test('a code span inside an inline script goes with the script', () => {
    const { html } = render('Hi <script>`alert(1)`</script> after')
    expect(html).not.toContain('alert')
    expect(html).not.toContain('<code>')
  })

  test('a block script that never closes drops everything after it', () => {
    expect(render('<script>\nalert(1)\n\nstill code').html).toBe('')
  })

  test.each([
    ['inline CDATA', 'Hi <![CDATA[<img src=x onerror=alert(1)>]]> there'],
    ['block CDATA', '<![CDATA[\n<img src=x onerror=alert(1)>\n]]>\n\nthere'],
    ['inline processing instruction', 'Hi <?php echo 1 ?> there'],
    ['block processing instruction', '<?xml version="1.0"?>\n\nthere'],
    ['inline doctype', 'Hi <!DOCTYPE html> there'],
    ['block doctype', '<!DOCTYPE html>\n\nthere'],
    ['upper-case script', 'Hi <SCRIPT>alert(1)</SCRIPT> there'],
    ['close tag with a space', 'Hi <script>alert(1)</script > there'],
    ['table cell', '| a |\n|---|\n| <img src=x onerror=alert(1)> there |'],
    ['list item', '- <img src=x onerror=alert(1)> there'],
    ['blockquote', '> Hi <script>alert(1)</script> there'],
    ['directive', ':::note\n<img src=x onerror=alert(1)>\n:::\n\nthere'],
  ])('a %s leaves no markup and no code', (_, source) => {
    const { html } = render(source)
    expect(html).not.toMatch(/<(script|img|!|\?)/i)
    expect(html).not.toContain('&lt;')
    expect(html).not.toContain('alert')
    expect(html).toContain('there')
  })

  test('a heading keeps the text a dropped tag repeats, cutting only the tag', () => {
    const { headings } = render('## ab <script>a</script>\n')
    expect(headings).toEqual([{ level: 2, id: 'ab', text: 'ab' }])
  })

  test('a backslash-escaped tag in a heading is text, the real tag is cut', () => {
    const { headings } = render('## Use \\<b> and <b>bold</b>\n')
    expect(headings[0]?.text).toBe('Use \\<b> and bold')
  })

  test('a code span spelling the same comment as a dropped one keeps its text', () => {
    const { headings, html } = render('## The `<!-- x -->` marker <!-- x -->\n')
    expect(headings[0]?.text).toBe('The `<!-- x -->` marker')
    expect(html).toContain('<code>&lt;!-- x --&gt;</code>')
  })
})
