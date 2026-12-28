/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { answerHashedScript } from '@/presentation/api/runtime/hashed-script'
import { ORGANIZATION_CHANGED_ASSET_PATH } from '@/presentation/render/scripts/organization-changed-asset'
import { ORGANIZATION_CHANGED_SCRIPT } from '@/presentation/render/scripts/organization-changed-script'
import type { App } from '@/domain/models/app'
import type { Hono } from 'hono'

/**
 * `GET /assets/organization-changed-<hash>.js` — what a page of an app serving
 * customer organisations loads when what it sent is refused for having been
 * drawn in another one; no other app has it. Engine code only: what it shows
 * comes in the refusal.
 */
export function setupOrganizationChangedAssetRoutes(
  honoApp: Readonly<Hono>,
  app: Pick<App, 'auth'>
): Readonly<Hono> {
  if (!servesOrganizations(app)) return honoApp
  return (honoApp as Hono).get(ORGANIZATION_CHANGED_ASSET_PATH, (c) =>
    answerHashedScript(c, ORGANIZATION_CHANGED_SCRIPT)
  )
}
