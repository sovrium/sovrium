/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { refuse } from '@/cli/commands/app-prelude'
import type { App } from '@/domain/models/app'
import type { SeedMode } from '@/domain/models/seed'

/** Refuse a run that names no organisation where it must, or one that takes no record. */
export const requireSeedOrganization = async (
  app: Readonly<App>,
  run: { readonly tables: readonly string[]; readonly mode: SeedMode },
  organization: string | undefined
): Promise<void> => {
  const { seedOrganizationRefusal } = await import('@/cli/commands/seed/organization')
  const refusal = await seedOrganizationRefusal(app, run, organization)
  if (refusal !== undefined) refuse(`Error: ${refusal} Nothing was seeded.`)
}
