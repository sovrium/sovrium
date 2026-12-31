/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeCommentActionClasses,
  computeCommentActionsClasses,
  computeCommentAuthorClasses,
  computeCommentAvatarClasses,
  computeCommentAvatarFallbackClasses,
  computeCommentBodyColumnClasses,
  computeCommentComposerFieldClasses,
  computeCommentComposerTextareaClasses,
  computeCommentEmptyClasses,
  computeCommentFormClasses,
  computeCommentItemClasses,
  computeCommentMediaClasses,
  computeCommentMentionCaptionClasses,
  computeCommentMentionOptionClasses,
  computeCommentMentionPickerClasses,
  computeCommentMetaClasses,
  computeCommentPagerClasses,
  computeCommentSignedOutClasses,
  computeCommentTextClasses,
  computeCommentThreadClasses,
  computeCommentTimestampClasses,
} from './comments-default-classes'

const ALL = [
  computeCommentThreadClasses(),
  computeCommentItemClasses(),
  computeCommentItemClasses({ depth: 1 }),
  computeCommentMediaClasses(),
  computeCommentAvatarClasses(),
  computeCommentAvatarFallbackClasses(),
  computeCommentBodyColumnClasses(),
  computeCommentMetaClasses(),
  computeCommentAuthorClasses(),
  computeCommentTimestampClasses(),
  computeCommentTextClasses(),
  computeCommentActionsClasses(),
  computeCommentActionClasses(),
  computeCommentEmptyClasses(),
  computeCommentPagerClasses(),
  computeCommentFormClasses(),
  computeCommentComposerFieldClasses(),
  computeCommentComposerTextareaClasses(),
  computeCommentMentionPickerClasses(),
  computeCommentMentionOptionClasses({ active: true }),
  computeCommentMentionOptionClasses({ active: false }),
  computeCommentMentionCaptionClasses(),
  computeCommentSignedOutClasses(),
]

describe('comments-default-classes', () => {
  test('every part paints through role utilities, never a legacy variable', () => {
    for (const classes of ALL) expect(classes).not.toContain('--sv-')
  })

  test('each part draws a distinct, non-empty class list', () => {
    expect(new Set(ALL).size).toBe(ALL.length)
    for (const classes of ALL) expect(classes.trim().length).toBeGreaterThan(0)
  })

  test('a comment is an item aligned to the start, separated by a rule', () => {
    const out = computeCommentItemClasses()
    expect(out).toContain('group/item')
    expect(out).toContain('items-start')
    expect(out).not.toContain('items-center')
    expect(out).toContain('border-b border-border')
  })

  test('a reply is inset by the avatar and its gap, under a left rule', () => {
    const out = computeCommentItemClasses({ depth: 1 })
    expect(out).toContain('ml-[42px]')
    expect(out).toContain('border-l-2 border-l-border')
  })

  test('the avatar is 32px, 24px for a reply', () => {
    expect(computeCommentAvatarClasses()).toContain('size-8')
    expect(computeCommentAvatarClasses({ depth: 1 })).toContain('size-6')
    expect(computeCommentAvatarFallbackClasses()).toContain('bg-muted')
  })

  test('the title is one avatar tall, so its line centres on the avatar', () => {
    expect(computeCommentMetaClasses()).toMatch(/(?:^|\s)min-h-8(?:\s|$)/)
    expect(computeCommentMetaClasses()).toContain('items-center')
    expect(computeCommentMetaClasses({ depth: 1 })).toContain('min-h-6')
  })

  test('the time is muted and the text is whole', () => {
    expect(computeCommentTimestampClasses()).toContain('text-muted-foreground')
    expect(computeCommentTextClasses()).not.toContain('line-clamp')
  })

  test('the composer textarea hands its frame and ring to the input group', () => {
    const out = computeCommentComposerTextareaClasses()
    expect(out).toContain('border-0')
    expect(out).toContain('focus-visible:ring-0')
    expect(computeCommentComposerFieldClasses()).toContain('focus-visible:ring-ring/50')
  })

  test('an active mention option sits on the accent surface', () => {
    expect(computeCommentMentionOptionClasses({ active: true })).toContain('bg-accent')
    expect(computeCommentMentionOptionClasses({ active: false })).toContain('hover:bg-accent')
  })

  test('an author background replaces the frame fill outright', () => {
    const merged = resolveClasses(computeCommentThreadClasses(), 'bg-emerald-600')
    expect(merged).toContain('bg-emerald-600')
    expect(merged).not.toContain('bg-card')
  })
})
