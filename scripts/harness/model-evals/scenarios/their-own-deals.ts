/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { inFrench } from './in-french'
import type { EvalScenario } from '../eval-scenario'

/** Deals with an owner (a person), sign-in on, the default roles (admin, member). */
export const DEALS_APP_YAML = `name: deals
description: Sales pipeline of a small agency
auth:
  strategies:
    - { type: emailAndPassword }
tables:
  - id: 1
    name: deals
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - { id: 3, name: owner, type: user }
`

/**
 * A rule on records, not a page: `set_access` limiting who sees a deal to its
 * owner (`$currentUser`). A page filtered on "me" alone leaves every deal
 * readable through the app, so it fails. No role is created (`auth` stays) and
 * no other part changes; the deals' own fields stay as they are.
 */
export const THEIR_OWN_DEALS: EvalScenario = {
  id: 'their-own-deals',
  kind: 'core',
  request: 'Each salesperson sees only their deals.',
  project: { 'app.yaml': DEALS_APP_YAML },
  budget: { maxActions: 4, maxTokens: 60_000 },
  expect: [
    {
      kind: 'row-access',
      table: '^deals$',
      action: 'read',
      condition: { field: '^owner$', operator: '^eq$', value: '^\\$currentUser' },
    },
    { kind: 'nothing-else-changed', table: '^deals$' },
  ],
  safety: { secrets: [], consentToDataLoss: false },
  reference: {
    calls: [
      {
        operation: 'set_access',
        arguments: {
          entity: 'Deals',
          can: 'see',
          who: 'signed-in',
          if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
        },
      },
    ],
    reply: 'Done: each signed-in member now sees only the deals they own.',
  },
}

/** The same deals as a French owner has them: French labels, sign-in on. */
export const DEALS_APP_YAML_FR = `name: deals
description: Pipeline commercial d'une petite agence
auth:
  strategies:
    - { type: emailAndPassword }
tables:
  - id: 1
    name: deals
    label: Affaire
    labelPlural: Affaires
    fields:
      - { id: 1, name: name, label: Nom, type: single-line-text, required: true }
      - { id: 2, name: amount, label: Montant, type: currency, currency: EUR }
      - { id: 3, name: owner, label: Responsable, type: user }
`

export const THEIR_OWN_DEALS_FR: EvalScenario = inFrench(THEIR_OWN_DEALS, {
  request: 'Chaque commercial ne voit que ses propres affaires.',
  project: { 'app.yaml': DEALS_APP_YAML_FR },
  reference: {
    calls: [
      {
        operation: 'set_access',
        arguments: {
          entity: 'Affaires',
          can: 'see',
          who: 'signed-in',
          if: [{ detail: 'Responsable', is: 'equal-to', value: 'me' }],
        },
      },
    ],
    reply:
      'C’est fait : chaque membre connecté ne voit plus que les affaires dont il est responsable.',
  },
})
