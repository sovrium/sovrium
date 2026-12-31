/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applyProsePartClasses } from './prose-part-classes'

describe('applyProsePartClasses', () => {
  test('puts each part on the elements it names and marks them', () => {
    const html = applyProsePartClasses(
      '<h1>T</h1>\n<p>Lead</p><p>Run <code>x</code></p><pre><code class="l">y</code></pre>',
      { paragraph: 'text-muted', inlineCode: 'font-mono', lead: 'text-lg' }
    )
    expect(html).toContain('<p data-part class="text-muted text-lg">Lead</p>')
    expect(html).toContain('<code data-part class="font-mono">x</code>')
    expect(html).toContain('<pre><code class="l">y</code></pre>')
  })

  test('merges over a class the engine wrote, later wins', () => {
    const html = applyProsePartClasses(
      '<div role="alert" data-component="alert" data-type="note" class="px-4 bg-muted">n</div>',
      { calloutNote: 'bg-primary-subtle' }
    )
    expect(html).toContain('class="px-4 bg-primary-subtle"')
  })

  test('styles both list kinds and the table, never a list item as a list', () => {
    const html = applyProsePartClasses('<ul><li>a</li></ul><ol><li>b</li></ol><table></table>', {
      list: 'my-2',
      table: 'text-sm',
    })
    expect(html).toBe(
      '<ul data-part class="my-2"><li>a</li></ul><ol data-part class="my-2"><li>b</li></ol><table data-part class="text-sm"></table>'
    )
  })

  test('styles the copy button of a fence, never another button', () => {
    const html = applyProsePartClasses(
      '<button type="button" data-slot="code-block-copy-button" class="size-6"><svg></svg></button><button type="button" class="px-2">x</button>',
      { codeCopy: 'rounded-full' }
    )
    expect(html).toBe(
      '<button data-part type="button" data-slot="code-block-copy-button" class="size-6 rounded-full"><svg></svg></button><button type="button" class="px-2">x</button>'
    )
  })

  test('leaves the html alone without parts', () => {
    expect(applyProsePartClasses('<p>x</p>', undefined)).toBe('<p>x</p>')
  })
})
