/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AppConfig } from 'sovrium'

/**
 * The design block of the `sovrium design-system` fixture app, kept in its own
 * module so the command has to resolve a real multi-file `.ts` config graph —
 * the shape an operator's own app takes — rather than one inline object.
 */
const design: NonNullable<AppConfig['design']> = {
  colors: {
    signature: '#5a6b4f',
    'signature-fg': '#4a5c3f',
    'signature-subtle': '#eef2ea',
  },
  darkColors: {
    signature: '#5a6b4f',
    'signature-fg': '#b9c9ab',
  },
  spacing: {
    line: '1.75rem',
    'line-two': '3.5rem',
  },
  principles: ['One accent per viewport'],
  colorRoles: {
    signature: {
      usage: 'Marks the single primary action on a screen.',
      pairsWith: 'signature-fg',
    },
  },
}

export default design
