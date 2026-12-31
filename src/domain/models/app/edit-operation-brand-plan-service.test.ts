/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planSetBrand } from './edit-operation-brand-plan-service'
import type { PlanInput } from './edit-operation-plan-service'

const input = (text: string): PlanInput => ({
  text,
  parts: readAppParts(Bun.YAML.parse(text)),
  roles: [],
  signIn: false,
})

const STUDIO = `# The studio
name: atelier # the identifier
displayName: Atelier Lune
version: 1.0.0
`

describe('planSetBrand', () => {
  test('rewrites the display name in place and keeps every other line', () => {
    const plan = planSetBrand(input(STUDIO), { name: 'Atelier Lune & Fils' })
    expect(plan.kind).toBe('write')
    if (plan.kind !== 'write') return
    const parsed = Bun.YAML.parse(plan.content) as Record<string, unknown>
    expect(parsed['name']).toBe('atelier')
    expect(parsed['displayName']).toBe('Atelier Lune & Fils')
    expect(plan.content).toContain('name: atelier # the identifier')
    expect(plan.content.split('\n')).toHaveLength(STUDIO.split('\n').length)
    expect(plan.changed).toEqual([{ kind: 'label', name: 'Atelier Lune & Fils' }])
  })

  test('adds the display name right after the identifier when the app has none', () => {
    const plan = planSetBrand(input('name: atelier\nversion: 1.0.0\n'), { name: 'Café Dupont' })
    if (plan.kind !== 'write') throw new Error('expected a write')
    expect(plan.content).toBe('name: atelier\ndisplayName: Café Dupont\nversion: 1.0.0\n')
  })

  test('quotes a name YAML would read otherwise', () => {
    const plan = planSetBrand(input(STUDIO), { name: 'Lune: studio #1' })
    if (plan.kind !== 'write') throw new Error('expected a write')
    expect((Bun.YAML.parse(plan.content) as Record<string, unknown>)['displayName']).toBe(
      'Lune: studio #1'
    )
  })

  test('answers done with nothing changed when the name is already so', () => {
    const plan = planSetBrand(input(STUDIO), { name: 'Atelier Lune' })
    expect(plan.kind).toBe('answer')
    if (plan.kind !== 'answer') return
    expect(plan.result.status).toBe('done')
  })

  test('refuses a display name written as a block', () => {
    const plan = planSetBrand(input('name: atelier\ndisplayName:\n  en: Atelier\n'), {
      name: 'Atelier Lune',
    })
    expect(plan.kind).toBe('answer')
    if (plan.kind !== 'answer') return
    expect(plan.result.status).toBe('refused')
  })
})
