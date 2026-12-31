/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of `startPeerServer` (`./peer-server.ts`): when a second server
 * may be started beside the test's first one, and under which environment.
 * Free of Playwright so a Bun unit test pins every refusal without a boot.
 */

import { postgresOnlyRefusal } from './process-group-core'

/** What the test's first server was booted with, as `startServerWithSchema` recorded it. */
export interface FirstServerRecord {
  /** The app it runs, already under the harness auth policy. */
  readonly app: object | undefined
  /** The `DATABASE_URL` it received. */
  readonly databaseUrl: string | undefined
  /** The `env` its boot was given, if any. */
  readonly env?: Readonly<Record<string, string>> | undefined
}

/**
 * Why a peer server cannot start, or `undefined` when it may.
 *
 * A peer is a second process of the SAME deployment: it needs a first server
 * to stand beside, on PostgreSQL (two processes on one SQLite file are not a
 * deployment Sovrium supports), and it never chooses its own database.
 */
export function peerServerRefusal(
  first: FirstServerRecord | undefined,
  ownEnv: Readonly<Record<string, string>> | undefined
): string | undefined {
  if (first === undefined || first.app === undefined) {
    return (
      'startPeerServer needs a first server: call startServerWithSchema(app, …) before it. ' +
      'The peer boots the same app on the database that server runs on.'
    )
  }
  if (ownEnv?.['DATABASE_URL'] !== undefined) {
    return (
      'startPeerServer owns DATABASE_URL (the first server’s); do not pass it in `env`. ' +
      'Two servers on two databases are two startServerWithSchema boots, not a peer.'
    )
  }
  const refusal = postgresOnlyRefusal(first.databaseUrl)
  if (refusal !== undefined) {
    return `startPeerServer: the first server does not run on PostgreSQL. ${refusal}`
  }
  return undefined
}

/**
 * The keys of the first server's `env` a peer never inherits: each names
 * something one process owns alone (its port, its lock and data directories,
 * the database the fixture passes itself) or a boot-time action that must run
 * once per deployment (the first admin).
 */
export const PEER_ENV_NOT_INHERITED: readonly string[] = [
  'DATABASE_URL',
  'PORT',
  'SOVRIUM_LOCK_DIR',
  'SOVRIUM_DATA_DIR',
  'AUTH_ADMIN_EMAIL',
  'AUTH_ADMIN_PASSWORD',
  'AUTH_ADMIN_NAME',
]

/**
 * The `env` a peer boots with: the first server's (so an instrument switched on
 * at boot, such as `SOVRIUM_DB_QUERY_HEADER`, or an overridden
 * `SOVRIUM_ENCRYPTION_KEY`, holds on both), minus what one process owns alone,
 * with the peer's own entries on top.
 */
export function peerEnvFrom(
  firstEnv: Readonly<Record<string, string>> | undefined,
  ownEnv: Readonly<Record<string, string>> | undefined,
  inherit: boolean = true
): Record<string, string> {
  const inherited = Object.fromEntries(
    Object.entries(inherit ? (firstEnv ?? {}) : {}).filter(
      ([key]) => !PEER_ENV_NOT_INHERITED.includes(key)
    )
  )
  return { ...inherited, ...ownEnv }
}
