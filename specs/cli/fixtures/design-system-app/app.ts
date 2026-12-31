/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import design from './config/design'
import type { AppConfig } from 'sovrium'

/**
 * A committed, multi-file TypeScript config for `CLI-DESIGN-SYSTEM-004`.
 *
 * It stands in for an operator's own `app.ts`: a type-only `sovrium` import,
 * its design block in a sibling module, a `signature` accent, and a REQUIRED
 * secret in `env`. The spec runs `sovrium design-system` against this file
 * with that secret set in the environment, and asserts the brief names the
 * accent and never prints the secret's value.
 */
const app = {
  name: 'design-system-fixture',
  description: 'A small studio app whose design system an agent reads offline.',
  design,
  env: [
    {
      key: 'PAYMENTS_SECRET_KEY',
      required: true,
      description: 'Payment provider secret key, read at runtime only.',
    },
  ],
} satisfies AppConfig

export default app
