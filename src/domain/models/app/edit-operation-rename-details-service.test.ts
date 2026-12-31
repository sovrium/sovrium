/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planRenameLabel } from './edit-operation-rename-plan-service'

const TEXT = `name: atelier
tables:
  - id: 1
    name: codes
    label: Code
    labelPlural: Codes
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text }
  - id: 2
    name: portals
    label: Portal
    labelPlural: Portals
    fields:
      - { id: 1, name: door, label: Door code, type: single-line-text }
      - { id: 2, name: rank, label: Code rank, type: integer }
      - { id: 3, name: hidden, label: Old code, type: single-line-text, writeOnly: true }
`

const renamed = (text: string, from: string, to: string) => {
  const plan = planRenameLabel(
    { text, parts: readAppParts(Bun.YAML.parse(text)), roles: ['admin'], signIn: true },
    { from, to }
  )
  if (plan.kind !== 'write') throw new Error(plan.kind)
  return { summary: plan.summary, app: Bun.YAML.parse(plan.content) }
}

describe('the details named after a kind of thing that is renamed', () => {
  test('are kept from every reader once they take the name of a password', () => {
    const { summary, app } = renamed(TEXT, 'Codes', 'Passwords')
    expect(app).toMatchObject({
      tables: [
        { labelPlural: 'Passwords' },
        {
          fields: [
            { label: 'Door password', writeOnly: true },
            { label: 'Password rank' },
            { label: 'Old password', writeOnly: true },
          ],
        },
      ],
    })
    expect(summary).toStartWith(
      'Codes are now called Passwords. Their data is unchanged. Door password is now stored and never shown back, to anyone'
    )
    expect((app as { tables: { fields: object[] }[] }).tables[1]?.fields[1]).not.toHaveProperty(
      'writeOnly'
    )
  })

  test('stay readable under any other name, and nothing is said of them', () => {
    const { summary, app } = renamed(TEXT, 'Codes', 'Badges')
    expect(summary).toBe('Codes are now called Badges. Their data is unchanged.')
    expect((app as { tables: { fields: object[] }[] }).tables[1]?.fields[0]).toEqual({
      id: 1,
      name: 'door',
      label: 'Door badge',
      type: 'single-line-text',
    })
  })

  test('keep their label when another one has the name they would take, both named', () => {
    const { summary, app } = renamed(
      TEXT.replace('label: Code rank', 'label: Door badge'),
      'Codes',
      'Badges'
    )
    expect(app).toMatchObject({
      tables: [{}, { fields: [{ label: 'Door code' }, { label: 'Door badge' }, {}] }],
    })
    expect(summary).toBe(
      'Codes are now called Badges. Door code in Portals keeps its name: Door badge is already a detail there. Their data is unchanged.'
    )
  })
})
