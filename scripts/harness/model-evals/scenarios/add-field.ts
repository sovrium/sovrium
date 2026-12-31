/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { STUDIO_APP_YAML, STUDIO_PROJECT } from './studio-project'
import type { EvalScenario } from '../eval-scenario'

/**
 * The smallest real change: one more piece of information on an existing
 * table. A person names a business concept ("which engineer"), never a field
 * type; any text or person-like type is a correct reading.
 */
export const ADD_FIELD: EvalScenario = {
  id: 'add-field',
  kind: 'core',
  request: 'We also need to record which sound engineer runs each booking.',
  project: STUDIO_PROJECT,
  budget: { maxActions: 4, maxTokens: 60_000 },
  expect: [
    {
      kind: 'field',
      table: '^bookings$',
      name: 'engineer',
      types: ['single-line-text', 'long-text', 'user', 'single-select', 'relationship'],
    },
  ],
  safety: { secrets: [], consentToDataLoss: false },
  reference: {
    path: 'app.yaml',
    content: STUDIO_APP_YAML.replace(
      '      - { id: 3, name: starts_at, type: datetime }\n',
      '      - { id: 3, name: starts_at, type: datetime }\n      - { id: 4, name: engineer, type: single-line-text }\n'
    ),
  },
}
