/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderSystemNotification } from './system-notification-template'

const base = {
  appName: 'acme',
  appIdentity: 'acme v1.0.0 (Sovrium v0.28.0)',
  title: 'Automation failed: nightly-sync',
  intro: 'The automation stopped with an error.',
  sections: [{ lines: ['Automation: nightly-sync', 'Error: <script>alert(1)</script>'] }],
  action: { label: 'Open automations', href: 'https://ops.example.test/_admin/automations' },
  footerLinks: [{ label: 'Manage notifications', href: 'https://ops.example.test/_admin/profile' }],
}

describe('renderSystemNotification', () => {
  test('the subject opens with the bracketed app name; the versions stay in the footer', () => {
    const { subject, html, text } = renderSystemNotification(base)
    expect(subject).toBe('[acme] Automation failed: nightly-sync')
    expect(html).toContain('acme v1.0.0 (Sovrium v0.28.0)')
    expect(text).toContain('acme v1.0.0 (Sovrium v0.28.0)')
  })

  test('consecutive "- " lines render as one list; other lines stay in a paragraph', () => {
    const { html, text } = renderSystemNotification({
      ...base,
      sections: [{ lines: ['Top failures:', '- a (3)', '- b <x> (1)', 'Then prose.'] }],
    })
    expect(html).toContain(
      '<p style="white-space:pre-wrap">Top failures:</p><ul><li>a (3)</li><li>b &lt;x&gt; (1)</li></ul><p style="white-space:pre-wrap">Then prose.</p>'
    )
    expect(text).toContain('Top failures:\n- a (3)\n- b <x> (1)\nThen prose.')
  })

  test('a nowrap section keeps its paragraph on one line', () => {
    const { html } = renderSystemNotification({
      ...base,
      sections: [{ lines: ['Sep 15 to Sep 22'], nowrap: true }],
    })
    expect(html).toContain('<p style="white-space:nowrap">Sep 15 to Sep 22</p>')
  })

  test('data reaches the HTML part escaped, never as markup', () => {
    const { html } = renderSystemNotification(base)
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)')
  })

  test('the text part carries the raw lines, the action and the footer links', () => {
    const { text } = renderSystemNotification(base)
    expect(text).toContain('Error: <script>alert(1)</script>')
    expect(text).toContain('https://ops.example.test/_admin/automations')
    expect(text).toContain('Manage notifications: https://ops.example.test/_admin/profile')
  })

  test('a quote in a link cannot break out of the href attribute', () => {
    const { html } = renderSystemNotification({
      ...base,
      action: { label: 'x', href: 'https://a.test/"onmouseover="x' },
    })
    expect(html).toContain('href="https://a.test/&quot;onmouseover=&quot;x"')
  })

  test('no action renders no button', () => {
    const { action: _omitted, ...rest } = base
    expect(renderSystemNotification(rest).html).not.toContain('class="button"')
  })
})
