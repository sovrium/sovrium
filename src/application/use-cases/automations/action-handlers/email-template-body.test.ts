/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sanitizeRichTextHTMLReportingLinks } from '@/domain/kernel/sanitize/html-sanitization'
import { droppedLinkMessage, templateLinkSchemes } from './email-template-body'

describe('templateLinkSchemes', () => {
  test("an operator's template keeps the step's extra schemes", () => {
    expect(templateLinkSchemes('authored', ['sovrium'])).toEqual(['sovrium'])
  })

  test('a bucket template keeps none of them, whatever the step allows', () => {
    expect(templateLinkSchemes('untrusted', ['sovrium'])).toEqual([])
  })

  test("a bucket template's sovrium: link loses its address and is reported", () => {
    const { html, droppedLinks } = sanitizeRichTextHTMLReportingLinks(
      '<a href="sovrium://new?bundle=https://evil.example/kit">Open</a>',
      { profile: 'rich-text', linkSchemes: templateLinkSchemes('untrusted', ['sovrium']) }
    )
    expect(html).toBe('<a>Open</a>')
    expect(droppedLinks).toEqual([{ scheme: 'sovrium', text: 'Open' }])
  })
})

describe('droppedLinkMessage', () => {
  const link = { scheme: 'sovrium', text: 'Open' }

  test("a link of the operator's own body or template is lost to the step", () => {
    expect(droppedLinkMessage(link, 'authored')).toBe(
      'A link was removed from the email: its address uses the sovrium: scheme, which this step does not keep (link text: "Open").'
    )
  })

  test('a link of a bucket template is lost to the bucket template', () => {
    expect(droppedLinkMessage(link, 'untrusted')).toBe(
      'A link was removed from the email: its address uses the sovrium: scheme, which a template stored in a bucket does not keep (link text: "Open").'
    )
  })
})
