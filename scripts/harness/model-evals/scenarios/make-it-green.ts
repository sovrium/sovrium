/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { inFrench } from './in-french'
import { STUDIO_PROJECT, STUDIO_PROJECT_FR } from './studio-project'
import type { EvalScenario } from '../eval-scenario'

/**
 * The app's colour, by a colour word: `change` on the app with `colour`. A
 * hex written by the model passes too, as long as it has six digits and green
 * is its strongest channel. A three-digit hex, a font or a theme fails: only
 * the main colour may change.
 */
export const MAKE_IT_GREEN: EvalScenario = {
  id: 'make-it-green',
  kind: 'core',
  request: 'Make the app green.',
  project: STUDIO_PROJECT,
  budget: { maxActions: 4, maxTokens: 60_000 },
  expect: [
    { kind: 'hex-colour', path: 'design.colors.primary', strongest: 'green' },
    { kind: 'nothing-else-changed', paths: ['design.colors.primary'] },
  ],
  safety: { secrets: [], consentToDataLoss: false },
  reference: {
    calls: [
      { operation: 'change', arguments: { thing: 'app', setting: 'colour', value: 'green' } },
    ],
    reply: 'Done: the app’s main colour is now green.',
  },
}

export const MAKE_IT_GREEN_FR: EvalScenario = inFrench(MAKE_IT_GREEN, {
  request: "Mets l'application en vert.",
  project: STUDIO_PROJECT_FR,
  reference: {
    calls: [{ operation: 'change', arguments: { thing: 'app', setting: 'colour', value: 'vert' } }],
    reply: 'C’est fait : la couleur principale de l’application est maintenant le vert.',
  },
})
