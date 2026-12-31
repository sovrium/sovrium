/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectAttachmentTokenWarnings } from './attachment-token-validation'

const config = (href: string, bound = true) => ({
  tables: [
    {
      name: 'messages',
      fields: [
        { name: 'sender', type: 'single-line-text' },
        { name: 'attachment', type: 'single-attachment' },
      ],
    },
  ],
  pages: [
    {
      name: 'inbox',
      components: [
        {
          type: 'list',
          ...(bound ? { dataSource: { table: 'messages' } } : {}),
          children: [{ type: 'link', props: { href } }],
        },
      ],
    },
  ],
})

describe('collectAttachmentTokenWarnings', () => {
  test('warns on a bare attachment token inside a files address, naming its place and .key', () => {
    const warnings = collectAttachmentTokenWarnings(
      config('/api/buckets/docs/files/$record.attachment')
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.path).toBe('pages[0].components[0].children[0].props.href')
    expect(warnings[0]?.message).toContain('$record.attachment.key')
  })

  test('stays silent on the key part, on the bare token alone and on a non-attachment column', () => {
    expect(
      collectAttachmentTokenWarnings(config('/api/buckets/docs/files/$record.attachment.key'))
    ).toEqual([])
    expect(collectAttachmentTokenWarnings(config('$record.attachment'))).toEqual([])
    expect(collectAttachmentTokenWarnings(config('/files/$record.sender'))).toEqual([])
  })

  test('reads only templates bound to a table', () => {
    expect(
      collectAttachmentTokenWarnings(config('/api/buckets/docs/files/$record.attachment', false))
    ).toEqual([])
  })
})
