/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The name a runtime stamps on the automation runs it works on (`RunOwner`).
 *
 * Three parts, `<home>.<process>.<life>`:
 *
 *  - the HOME is the same for every life of one server: a digest of the host's
 *    name and the server's data directory (`SOVRIUM_DATA_DIR`, its SQLite file,
 *    its storage, its key, its lock). It tells an operator reading a run row
 *    which server it was; it proves nothing about liveness: two containers given
 *    the same `hostname:` over one shared volume have the same home and both run;
 *  - the PROCESS is drawn once per process: what tells the runs of another
 *    runtime of THIS process (the in-process E2E harness, a library embed), which
 *    may be alive, from those of an earlier process on a SQLite database, which
 *    cannot be (`automation-run-sweeps.ts`);
 *  - the LIFE is drawn for every runtime, so no two runtimes, of one server or of
 *    two, of one process or of two, ever carry the same name. Whether a run's
 *    owner is still there is told by its hold alone (`automation-run-lease.ts`).
 *
 * The name is drawn when a runtime's layer is built and carried by that layer
 * ({@link RunOwnerLive}), never kept in a module: several servers booted in one
 * process each keep their own, and a later boot renames nothing of an earlier
 * one. A `--watch` restart stops the old server (which closes its own runs) and
 * boots a new runtime, with a name of its own.
 *
 * The presence words servers exchange on PostgreSQL (`server-presence.ts`)
 * carry an id drawn per process (`<pid>_<random>`): it says "a server is
 * there", and a restart forgets it, so it cannot name a previous life.
 */

import { createHash, randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { Effect, Layer } from 'effect'
import { RunOwner } from '@/application/ports/services/run-owner'
import { parseDataDir } from '@/domain/models/process-env/data-dir'

/** Hex digits of the home: enough to tell servers apart in a run row. */
const HOME_DIGITS = 16

/** The home of a server on `host` with the environment `env`. */
export const serverHomeOf = (
  env: Readonly<Record<string, string | undefined>>,
  host: string
): string =>
  createHash('sha256')
    .update(`${host}\u0000${parseDataDir(env)}`)
    .digest('hex')
    .slice(0, HOME_DIGITS)

/** This process's part of every name its runtimes draw: drawn once, never changed. */
export const PROCESS_PART: string = randomBytes(8).toString('hex')

/**
 * A fresh name for a runtime of this process: its home, this process, and a life
 * of its own.
 */
export const drawRunOwnerName = (
  env: Readonly<Record<string, string | undefined>> = process.env
): string => `${serverHomeOf(env, hostname())}.${PROCESS_PART}.${randomBytes(8).toString('hex')}`

/**
 * Whether `name` was drawn by a runtime of this process (any runtime, this one
 * included); as a SQL `LIKE` pattern, {@link ofThisProcessPattern}.
 */
export const isOfThisProcess = (name: string): boolean => name.split('.')[1] === PROCESS_PART

/** The `LIKE` pattern of a name drawn in this process: hex digits only, no wildcard to escape. */
export const ofThisProcessPattern = (): string => `%.${PROCESS_PART}.%`

/**
 * The runtime's name, drawn when its layer is built: one per runtime, released
 * with it. Nothing to release: a name holds no resource, so no finalizer.
 */
export const RunOwnerLive = Layer.effect(
  RunOwner,
  Effect.sync(() => RunOwner.of({ name: drawRunOwnerName() }))
)
