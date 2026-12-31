/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A SECOND server process beside the one `startServerWithSchema` runs, on the
 * same PostgreSQL database, started and stopped when the spec says so.
 *
 * `startProcessGroup` (`./process-group.ts`) boots N processes together and
 * owns their database. This fixture is for the other shape: a spec that has
 * already booted its app the ordinary way, seeded it, signed its users in and
 * measured it alone, and now needs to see what changes while a second server
 * of the same deployment is up, and again once it is gone (a second container,
 * the old and the new process while a deployment rolls).
 *
 * ## What it guarantees
 *
 * - **A separate process.** The peer is a `spawn`ed child, from source or from
 *   the compiled binary by the same rule as every spawned server
 *   (`./spawn-sovrium`), whatever the first server's mode.
 * - **The same deployment.** Same app (the one the current server runs, harness
 *   auth policy included), same `DATABASE_URL`, same encryption key, and the
 *   first boot's `env` (minus what one process owns alone, see
 *   `PEER_ENV_NOT_INHERITED`), so a session minted by one is honoured by the
 *   other and an instrument switched on at boot holds on both.
 * - **Its own port, PID, lock directory and data directory.** Port 0, like
 *   every spawned server. Stopped or crashed BY ITS PID, never by a pattern.
 * - **Nothing left behind.** Every peer still running at the end of the test is
 *   stopped before the first server stops and before the database is dropped,
 *   whether the test passed, failed or threw half-way through a boot; its
 *   output is attached to the report when the test did not end as expected.
 * - **PostgreSQL only.** Refused before anything is spawned on SQLite, with no
 *   database, or with no first server (`peerServerRefusal`).
 *
 * ## What a spec must know
 *
 * - The peer never seeds the first admin and runs no `adminBootstrap`: that is
 *   the first server's boot.
 * - Both processes arm their schedulers, as two hosts of one deployment do.
 * - While two servers share a database neither keeps answers in memory, and
 *   each starts again only once it has heard no other for its trust window. A
 *   spec measuring that waits with a retried assertion, never a sleep.
 *
 * When to use which fixture:
 * `docs/architecture/testing-strategy/21-multi-process-and-reload-fixtures.md`.
 */

import { browserOriginOf, withBrowserOriginOnAuthPost } from './auth-origin'
import { spawnEngineProcess, type EngineProcess } from './engine-process'
import { peerEnvFrom, peerServerRefusal, type FirstServerRecord } from './peer-server-core'
import type { AiTestHelper } from './ai'
import type { ServerRuntime } from './spawn-sovrium'
import type { StorageTestHelper } from './storage'
import type {
  APIRequest,
  APIRequestContext,
  BrowserContext,
  Page,
  TestInfo,
} from '@playwright/test'

/** The key `startServerWithSchema` records its current boot under, on `testInfo`. */
export const FIRST_SERVER_RECORD = '_firstServerRecord'

/** What `startServerWithSchema` records of its current boot, for a peer to stand beside. */
export interface RecordedFirstServer extends FirstServerRecord {
  readonly useAi?: boolean | undefined
  readonly useStorage?: boolean | undefined
}

/** A second server on the first one's database. */
export interface PeerServer extends EngineProcess {
  /** The database both servers run on. */
  readonly databaseUrl: string
  /**
   * A request context on THIS server: `baseURL` is its URL, it holds no cookie
   * and follows no redirect (as the first server's `request` does not).
   * Disposed with the test.
   */
  readonly request: APIRequestContext
  /**
   * A request context on this server signed in as `source` is NOW: it carries
   * the cookies of that page's (or that context's) browser context, which the
   * peer honours because both servers read one database with one secret.
   * A later sign-in on `source` is not followed; ask again. Disposed with the test.
   */
  readonly requestAs: (source: Page | BrowserContext) => Promise<APIRequestContext>
}

export interface PeerServerOptions {
  /**
   * The peer's config, in place of the first server's: two configurations over
   * one database, as during a rolling deploy. Booted as written (the harness
   * auth policy is the caller's to apply).
   */
  readonly app?: object
  /** Merged over the first boot's `env`. `DATABASE_URL` is refused: the fixture owns it. */
  readonly env?: Readonly<Record<string, string>>
  /** `false`: boot with `env` alone, not the first boot's. Default `true`. */
  readonly inheritEnv?: boolean
  /** Boot budget, in 100 ms attempts. */
  readonly serverStartMaxAttempts?: number
  /** Overrides the test's `serverRuntime` pin for this process. */
  readonly runtime?: ServerRuntime
}

/** What the fixture hands {@link bootPeerServer} besides the spec's options. */
export interface PeerServerContext {
  readonly testInfo: TestInfo
  readonly serverRuntime: ServerRuntime
  /** Playwright's `request` factory (`playwright.request`). */
  readonly apiRequest: APIRequest
  readonly storage: StorageTestHelper
  readonly ai: AiTestHelper
  /** Teardowns, run last-first by {@link stopPeerServers}. */
  readonly cleanups: (() => Promise<void>)[]
  /** How many peers this test has booted so far; names the next one. */
  readonly booted: { count: number }
}

const isPage = (source: Page | BrowserContext): source is Page =>
  typeof (source as Page).context === 'function'

/** Boot one peer beside the test's current server. */
export async function bootPeerServer(
  options: PeerServerOptions,
  context: PeerServerContext
): Promise<PeerServer> {
  const { testInfo, cleanups } = context
  const first = (testInfo as unknown as Record<string, unknown>)[FIRST_SERVER_RECORD] as
    RecordedFirstServer | undefined
  const refusal = peerServerRefusal(first, options.env)
  if (refusal !== undefined) throw new Error(refusal)
  // Narrowed by the refusal above; restated for the compiler.
  if (first?.app === undefined || first.databaseUrl === undefined) throw new Error(refusal)
  const { databaseUrl } = first

  context.booted.count += 1
  const env = peerEnvFrom(first.env, options.env, options.inheritEnv ?? true)
  const engine = await spawnEngineProcess({
    app: options.app ?? first.app,
    databaseUrl,
    name: String(context.booted.count),
    attachmentPrefix: 'peer',
    env,
    useStorage: first.useStorage,
    useAi: first.useAi,
    storage: context.storage,
    ai: context.ai,
    serverStartMaxAttempts: options.serverStartMaxAttempts,
    runtime: options.runtime ?? context.serverRuntime,
    testInfo,
    cleanups,
  })

  const newRequest = async (
    storageState?: Awaited<ReturnType<BrowserContext['storageState']>>
  ): Promise<APIRequestContext> => {
    const request = await context.apiRequest.newContext({
      baseURL: engine.url,
      maxRedirects: 0,
      ...(storageState ? { storageState } : {}),
    })
    cleanups.push(() => request.dispose())
    // Its auth `POST`s name the origin a browser on the peer's app is on, as
    // the test server's `page.request` does (`./auth-origin`).
    const server = { url: engine.url, origin: browserOriginOf(engine.url, env) }
    const post = request.post.bind(request)
    request.post = (url, postOptions) =>
      post(
        url,
        withBrowserOriginOnAuthPost(
          url.startsWith('/') ? `${engine.url}${url}` : url,
          postOptions,
          server
        )
      )
    return request
  }

  return {
    ...engine,
    databaseUrl,
    request: await newRequest(),
    requestAs: async (source) =>
      newRequest(await (isPage(source) ? source.context() : source).storageState()),
  }
}

/**
 * Run the peers' teardowns last-first: request contexts, then each process (by
 * PID), then its data directory. Never throws: a teardown that fails is told
 * and the next one still runs, so one stuck peer cannot leave another alive.
 */
export async function stopPeerServers(cleanups: readonly (() => Promise<void>)[]): Promise<void> {
  for (const cleanup of cleanups.toReversed()) {
    await cleanup().catch((error: unknown) => {
      console.warn(`[e2e-fixture] peer server teardown: ${String(error)}`)
    })
  }
}
