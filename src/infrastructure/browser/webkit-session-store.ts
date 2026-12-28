/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rmSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Where WebKit keeps the cookies of the named browser sessions: one directory
 * per session under the data dir. A session of a customer organisation has its
 * own under the organisation's, so erasing the organisation is removing one
 * directory; a session of none keeps the place it has always had.
 */

/** Whose named session: the organisation it was opened for, or none. */
export interface NamedSession {
  readonly name: string
  readonly organizationId?: string | undefined
}

const SESSIONS = 'browser-sessions'

const digestOf = (text: string): string =>
  new Bun.CryptoHasher('sha256').update(text).digest('hex').slice(0, 32)

/** Beside the sessions of no organisation, whose names are digests: none can be called this. */
const organizationDir = (dataDir: string, organizationId: string): string =>
  join(dataDir, SESSIONS, 'organizations', digestOf(organizationId))

/** The directory `session` keeps its cookies in. */
export const webkitStoreDir = (dataDir: string, session: NamedSession): string =>
  session.organizationId === undefined
    ? join(dataDir, SESSIONS, digestOf(session.name))
    : join(organizationDir(dataDir, session.organizationId), digestOf(session.name))

/** Remove every session kept for `organizationId`; nothing when it has none. */
export const removeWebkitSessionsOf = (dataDir: string, organizationId: string): void => {
  rmSync(organizationDir(dataDir, organizationId), { recursive: true, force: true })
}
