/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeBadgeClasses } from './badge-default-classes'
import { resolveCardBadgeClasses } from './card-badge-class-resolution'
import { cn } from './class-merge'

describe('resolveCardBadgeClasses', () => {
  test('a badge naming a tone carries that tone’s classes, merged as a page badge’s are', () => {
    const card = { children: [{ type: 'badge', badgeVariant: 'destructive', content: 'Late' }] }
    const [badge] = resolveCardBadgeClasses(card).children as Array<Record<string, unknown>>
    expect(badge?.['badgeClassName']).toBe(cn(computeBadgeClasses({ variant: 'destructive' })))
  })

  test('the author’s class beats the tone on a conflict, the rest of the recipe stays', () => {
    const card = {
      children: [{ type: 'badge', content: 'Custom', props: { className: 'bg-red-600' } }],
    }
    const [badge] = resolveCardBadgeClasses(card).children as Array<Record<string, unknown>>
    const classes = String(badge?.['badgeClassName']).split(' ')
    expect(classes).toContain('bg-red-600')
    expect(classes).not.toContain('bg-secondary')
    expect(classes).toContain('rounded-4xl')
  })

  test('a badge naming neither tone nor class, and every other child, come back unchanged', () => {
    const plain = { type: 'badge', content: 'Plain' }
    const text = { type: 'text', content: 'Hi', props: { className: 'font-bold' } }
    const resolved = resolveCardBadgeClasses({ children: [plain, text] })
    expect(resolved.children[0]).toBe(plain)
    expect(resolved.children[1]).toBe(text)
  })

  test('the hover overlay’s badges are resolved too, and an absent card stays absent', () => {
    const card = { hoverOverlay: { children: [{ type: 'badge', badgeVariant: 'success' }] } }
    const overlay = resolveCardBadgeClasses(card).hoverOverlay.children[0] as Record<
      string,
      unknown
    >
    expect(overlay['badgeClassName']).toBe(cn(computeBadgeClasses({ variant: 'success' })))
    expect(resolveCardBadgeClasses(undefined)).toBeUndefined()
  })
})
