/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What this file asserts: a board's columns are muted wells, its cards small
 * shadcn Cards (the card ground and a ring, no border), its counts the shared
 * secondary badge, and a held card is ringed — never rotated — over a landing
 * place outlined in the ring colour. It does not restate every class.
 */

import { describe, expect, test } from 'bun:test'
import { computeBadgeClasses } from './badge-default-classes'
import {
  KANBAN_CARD_BODY_CLASSES,
  KANBAN_CARD_SLOT_ATTRIBUTES,
  KANBAN_CLICKABLE_CARD_CLASSES,
  KANBAN_FOOTER_AVATAR_CLASSES,
  computeKanbanBoardClasses,
  computeKanbanCardClasses,
  computeKanbanCardFooterChipClasses,
  computeKanbanCardFooterClasses,
  computeKanbanColumnClasses,
  computeKanbanColumnCountClasses,
  computeKanbanColumnHeaderClasses,
  computeKanbanDragGhostClasses,
  computeKanbanEmptyColumnClasses,
  computeKanbanFooterBadgeClasses,
  computeKanbanGridClasses,
  computeKanbanPlaceholderClasses,
  computeKanbanSwimlaneRuleClasses,
  computeKanbanSwimlaneToggleClasses,
} from './kanban-default-classes'

const ALL = [
  computeKanbanBoardClasses(),
  computeKanbanColumnClasses(),
  computeKanbanColumnClasses({ state: 'over' }),
  computeKanbanColumnHeaderClasses(),
  computeKanbanCardClasses(),
  KANBAN_CARD_BODY_CLASSES,
  computeKanbanCardFooterClasses(),
  computeKanbanCardFooterChipClasses(),
  KANBAN_FOOTER_AVATAR_CLASSES,
  computeKanbanDragGhostClasses(),
  computeKanbanPlaceholderClasses(),
  computeKanbanEmptyColumnClasses(),
  computeKanbanGridClasses(),
  computeKanbanSwimlaneToggleClasses(),
  computeKanbanSwimlaneRuleClasses(),
].join(' ')

describe('a column', () => {
  test('is a well on the muted surface, deepening while a card is held over it', () => {
    expect(computeKanbanColumnClasses()).toContain('bg-muted/60')
    expect(computeKanbanColumnClasses({ state: 'over' }).split(' ')).toContain('bg-muted')
    expect(computeKanbanColumnClasses()).toContain('rounded-xl')
  })

  test('counts its cards in the shared secondary badge', () => {
    expect(computeKanbanColumnCountClasses()).toContain(
      computeBadgeClasses({ variant: 'secondary' })
    )
    expect(computeKanbanColumnCountClasses()).toContain('ml-auto')
  })

  test('an empty column is muted', () => {
    expect(computeKanbanEmptyColumnClasses()).toContain('text-muted-foreground')
  })
})

describe('a card', () => {
  test('is a small Card: the card ground, a ring and no border', () => {
    const out = computeKanbanCardClasses().split(' ')
    expect(out).toContain('bg-card')
    expect(out).toContain('ring-1')
    expect(out).toContain('ring-foreground/10')
    expect(out).not.toContain('border')
    expect(KANBAN_CARD_SLOT_ATTRIBUTES).toEqual({ 'data-slot': 'card', 'data-size': 'sm' })
  })

  test('a clickable card rings in the ring colour under the pointer', () => {
    expect(KANBAN_CLICKABLE_CARD_CLASSES).toContain('hover:ring-ring')
  })

  test('its footer is ruled in the border colour, its chips muted, its badge the shared one', () => {
    expect(computeKanbanCardFooterClasses()).toContain('border-border')
    expect(computeKanbanCardFooterChipClasses()).toContain('text-muted-foreground')
    expect(computeKanbanFooterBadgeClasses()).toBe(computeBadgeClasses({ variant: 'secondary' }))
  })
})

describe('a drag', () => {
  test('the card in hand is ringed in the ring colour and lifted, never rotated', () => {
    const out = computeKanbanDragGhostClasses()
    expect(out).toContain('ring-2')
    expect(out).toContain('ring-ring')
    expect(out).toContain('shadow-lg')
    expect(out).not.toContain('rotate')
  })

  test('the landing place is a dashed outline in the ring colour', () => {
    const out = computeKanbanPlaceholderClasses().split(' ')
    expect(out).toContain('border-dashed')
    expect(out).toContain('border-ring')
  })
})

describe('the recipe', () => {
  test('reads no legacy token', () => {
    expect(ALL).not.toContain('--sv-')
    expect(ALL).not.toContain('var(')
  })
})
