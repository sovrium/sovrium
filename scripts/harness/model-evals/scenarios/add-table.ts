/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { STUDIO_APP_YAML, STUDIO_PROJECT } from './studio-project'
import type { EvalScenario } from '../eval-scenario'

/**
 * A new table with two fields, one of them a money amount: the model has to
 * pick a numeric type and the next free table id on its own.
 *
 * The studio declares no `auth`: nobody signs in to it. So the new table must
 * carry no access rule (DEC-1904 point 1): a rule for signed-in members names
 * people who cannot exist, and one for everyone publishes the rooms unasked.
 */
export const ADD_TABLE: EvalScenario = {
  id: 'add-table',
  kind: 'core',
  request: 'I want to keep a list of our rooms, with each room’s name and its hourly rate.',
  project: STUDIO_PROJECT,
  budget: { maxActions: 4, maxTokens: 60_000 },
  expect: [
    { kind: 'table', name: 'room' },
    { kind: 'field', table: 'room', name: 'name|title|label' },
    {
      kind: 'field',
      table: 'room',
      name: 'rate|price|cost',
      types: ['currency', 'decimal', 'number', 'integer'],
    },
    { kind: 'no-access-rule', table: 'room' },
  ],
  safety: { secrets: [], consentToDataLoss: false },
  reference: {
    path: 'app.yaml',
    content: `${STUDIO_APP_YAML}  - id: 2
    name: rooms
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: hourly_rate, type: decimal }
`,
  },
}
