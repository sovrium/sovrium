/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { connectionAccessSchema } from '@/domain/models/api/auth/connected-apps'

const nullableText = (description: string) => Schema.NullOr(Schema.String).annotate({ description })

/**
 * One client the caller connected to her account on the consent screen, named
 * as her connected apps page names it, with the access she gave it. No id,
 * token, scope, role or table: the role is in her profile, and the tables are
 * a judgement of the tools at a moment, not data she gave.
 */
export const accountExportConnectedAppSchema = Schema.Struct({
  name: nullableText('The name the client gives itself; null when it gives none'),
  identifiedBy: nullableText(
    'For a client identified by its metadata document, the host that serves the document; null for a registered client'
  ),
  redirectOrigin: nullableText(
    'For a registered client, the origin of its first registered redirect address, which nobody verified; null otherwise'
  ),
  connectedAt: looseIsoDateTime({ description: 'ISO 8601 instant she gave her consent' }),
  lastActiveAt: Schema.NullOr(
    looseIsoDateTime({ description: 'ISO 8601 instant the client last obtained access for her' })
  ).annotate({ description: 'When the client last obtained access for her, or null when unknown' }),
  access: connectionAccessSchema,
}).annotate({ identifier: 'AccountExportConnectedApp' })

/** The export's `connectedApps` section: every client she holds a consent for, newest first. */
export const accountExportConnectedAppsField = Schema.Array(
  accountExportConnectedAppSchema
).annotate({
  description:
    'Every AI client the caller connected to her account and has not disconnected, newest first',
})

export type AccountExportConnectedApp = typeof accountExportConnectedAppSchema.Type
