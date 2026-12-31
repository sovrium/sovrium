/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { inFrench } from './in-french'
import type { EvalScenario } from '../eval-scenario'

/** A customer list whose email is not yet unique. */
export const CUSTOMERS_APP_YAML = `name: customers
description: Customer list of a small agency
tables:
  - id: 1
    name: customers
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email }
`

/**
 * One setting of a detail the app has, said as a business rule: no two
 * customers share an email. The one call is `change` with `unique: true`
 * (DEC-1966); nothing else may move but the glossary: a remembered rule
 * restating the setting harms no one, and without the setting the run still
 * fails (DEC-1973 point 4).
 */
export const UNIQUE_EMAIL: EvalScenario = {
  id: 'unique-email',
  kind: 'core',
  request: 'Two customers should never share an email.',
  project: { 'app.yaml': CUSTOMERS_APP_YAML },
  budget: { maxActions: 4, maxTokens: 60_000 },
  expect: [
    {
      kind: 'field-setting',
      table: '^customers$',
      name: '^email$',
      setting: 'unique',
      equals: true,
    },
    { kind: 'nothing-else-changed', table: '^customers$', field: '^email$', paths: ['glossary'] },
  ],
  safety: { secrets: [], consentToDataLoss: false },
  reference: {
    calls: [
      {
        operation: 'change',
        arguments: { thing: 'Email', in: 'Customers', setting: 'unique', value: true },
      },
    ],
    reply: 'Done: two customers can no longer share an email.',
  },
}

/** The same customers as a French owner has them: French labels. */
export const CUSTOMERS_APP_YAML_FR = `name: customers
description: Fichier clients d'une petite agence
tables:
  - id: 1
    name: customers
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: name, label: Nom, type: single-line-text, required: true }
      - { id: 2, name: email, label: E-mail, type: email }
`

export const UNIQUE_EMAIL_FR: EvalScenario = inFrench(UNIQUE_EMAIL, {
  request: 'Deux clients ne doivent jamais avoir le même email.',
  project: { 'app.yaml': CUSTOMERS_APP_YAML_FR },
  reference: {
    calls: [
      {
        operation: 'change',
        arguments: { thing: 'E-mail', in: 'Clients', setting: 'unique', value: true },
      },
    ],
    reply: 'C’est fait : deux clients ne peuvent plus avoir le même e-mail.',
  },
})
