/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AI_CHAT_RESPONDING_DOT,
  AI_CHAT_TRANSCRIPT_FIT,
  computeAiChatAnswerContentClasses,
  computeAiChatBubbleClasses,
  computeAiChatBubbleContentClasses,
  computeAiChatComposerButtonClasses,
  computeAiChatComposerClasses,
  computeAiChatErrorClasses,
  computeAiChatPanelClasses,
  computeAiChatSuggestionChipClasses,
  computeAiChatSuggestionStripClasses,
  computeAiChatTextareaClasses,
  computeAiChatToolDecisionClasses,
} from './ai-chat-composition-classes'

const ALL = (): readonly string[] => [
  computeAiChatPanelClasses(),
  AI_CHAT_TRANSCRIPT_FIT,
  computeAiChatBubbleClasses(),
  computeAiChatBubbleContentClasses('user'),
  computeAiChatBubbleContentClasses('assistant'),
  AI_CHAT_RESPONDING_DOT,
  computeAiChatErrorClasses(),
  computeAiChatComposerClasses(),
  computeAiChatTextareaClasses(),
  computeAiChatComposerButtonClasses('ghost'),
  computeAiChatComposerButtonClasses('default'),
  computeAiChatSuggestionStripClasses(),
  computeAiChatAnswerContentClasses(),
  computeAiChatToolDecisionClasses('default'),
  computeAiChatToolDecisionClasses('outline'),
]

describe('ai-chat-composition-classes', () => {
  test('no part reads a --sv-* property', () => {
    for (const classes of ALL()) expect(classes).not.toContain('sv-')
  })

  test('the panel is a card surface with a drawn border that clips its height', () => {
    const panel = computeAiChatPanelClasses()
    for (const token of ['border', 'border-border', 'bg-card', 'overflow-hidden', 'h-full'])
      expect(panel.split(' ')).toContain(token)
  })

  test('the transcript takes the slack and may shrink below its content', () => {
    expect(AI_CHAT_TRANSCRIPT_FIT.split(' ')).toEqual(['flex-1', 'min-h-0'])
  })

  test('the reader paints the primary role and the assistant the muted role', () => {
    expect(computeAiChatBubbleContentClasses('user')).toContain(
      'bg-primary text-primary-foreground'
    )
    expect(computeAiChatBubbleContentClasses('assistant')).toContain('bg-muted')
    expect(computeAiChatBubbleContentClasses('assistant')).not.toContain('bg-primary')
  })

  test('a bubble on an end turn sits at the end of the turn', () => {
    expect(computeAiChatBubbleClasses()).toContain('group-data-[align=end]/message:self-end')
  })

  test('the field is the input group control: no chrome of its own, grows with its text', () => {
    const field = computeAiChatTextareaClasses().split(' ')
    for (const token of ['border-0', 'bg-transparent', 'resize-none', 'field-sizing-content'])
      expect(field).toContain(token)
  })

  test('send is the primary button and the other controls are quiet', () => {
    expect(computeAiChatComposerButtonClasses('default')).toContain('bg-primary')
    expect(computeAiChatComposerButtonClasses('ghost')).not.toContain('bg-primary')
  })

  test('a failed turn is a line in the destructive role, on no surface', () => {
    const line = computeAiChatErrorClasses()
    expect(line).toContain('text-destructive')
    expect(line).not.toContain('bg-')
    expect(line).not.toContain('border')
  })

  test('the responding dots stop for a reader who asked for less motion', () => {
    expect(AI_CHAT_RESPONDING_DOT).toContain('motion-reduce:animate-none')
  })

  test('an answer drawn from Markdown keeps the muted surface and drops the preserved whitespace', () => {
    const answer = computeAiChatAnswerContentClasses().split(' ')
    expect(answer).toContain('bg-muted')
    expect(answer).toContain('whitespace-normal')
    expect(answer).not.toContain('whitespace-pre-wrap')
    expect(answer).toContain('text-sm')
    expect(answer).toContain('leading-relaxed')
  })

  test('an answer leaves its prose spacing to Typeset and carries none of its own', () => {
    const answer = computeAiChatAnswerContentClasses()
    expect(answer).not.toContain('[&_')
  })

  test('a suggestion chip is the small outlined button, allowed to wrap inside the strip', () => {
    const chip = computeAiChatSuggestionChipClasses().split(' ')
    expect(chip).toContain('bg-background')
    expect(chip).toContain('whitespace-normal')
    expect(chip).not.toContain('whitespace-nowrap')
    expect(chip).not.toContain('h-7')
    expect(chip).toContain('min-h-7')
    expect(chip).toContain('max-w-full')
  })
})
