/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAttachmentMedia } from './attachment-validation'

const page = (component: unknown) => ({
  pages: [{ name: 'p', path: '/', components: [component] }],
})

describe('validateAttachmentMedia', () => {
  test('an image chip with no src is refused, naming the chip and src', () => {
    const [message] = validateAttachmentMedia(
      page({ type: 'attachment', name: 'plan.avif', media: 'image' })
    )
    expect(message).toContain('plan.avif')
    expect(message).toContain('`src`')
    expect(message).toContain('pages[0].components[0]')
  })

  test('an image chip with a src, and an icon chip, pass', () => {
    expect(
      validateAttachmentMedia(
        page({ type: 'attachment', name: 'a', media: 'image', src: '/a.avif' })
      )
    ).toEqual([])
    expect(validateAttachmentMedia(page({ type: 'attachment', name: 'a.pdf' }))).toEqual([])
  })
})
