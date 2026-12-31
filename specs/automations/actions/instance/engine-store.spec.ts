/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { access, readFile, readlink, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  engineBinaryPath,
  engineReportedVersion,
  layOutLinkedInstance,
  releaseArchiveName,
  runningEngineVersion,
  seedEngine,
  startReleaseServer,
  storeEntries,
} from '@/specs/fixtures/engine-releases'
import {
  buildAppBundle,
  createHostStubs,
  generateSigningKey,
  installRelease,
  writeArchive,
  type AppBundle,
  type SigningKey,
} from '@/specs/fixtures/host-actions'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the engine store — instance/engineInstall, instance/enginePrune,
 * and the engine an instance/apply links
 *
 * User Story: US-AUTOMATIONS-ACTIONS-INSTANCE-ENGINE
 * Source: docs/user-stories/as-developer/automations/actions/instance.md
 *
 * The release a host installs comes from a loopback stand-in for GitHub
 * (`specs/fixtures/engine-releases.ts`), signed with a release key generated
 * here and trusted through `SOVRIUM_UPDATE_SIGNING_KEYS`, which the engine
 * honours for a loopback download host only. The engine store is a fresh
 * directory, `SOVRIUM_ENGINES_DIR`, for every spec; `systemctl` is the recording stub
 * of `specs/fixtures/host-actions.ts`.
 */

const GATE_SENTENCE =
  'instance/* is disabled; set SOVRIUM_HOST_ACTIONS=1 on a host dedicated to supervising other Sovrium apps'

/** The environment every release of the CRM app runs with. */
const RELEASE_ENV = { PORT: '5201', BASE_URL: 'https://crm.cloud.example.com' } as const

/** Install the engine version a request names. */
const installEngine = {
  name: 'install-engine',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'engine',
      type: 'instance' as const,
      operator: 'engineInstall' as const,
      props: { version: '{{trigger.data.version}}' },
    },
    respondWithStepOutput('{{steps.engine}}'),
  ],
}

/** Apply the bundle a request carries as a release of the CRM app, on the engine it names. */
const applyOnEngine = {
  name: 'apply-on-engine',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'release',
      type: 'instance' as const,
      operator: 'apply' as const,
      props: {
        slug: 'crm',
        bundle: { base64: '{{trigger.data.bundle}}' },
        signature: {
          keyId: 'cloud-2026',
          algorithm: 'ed25519' as const,
          value: '{{trigger.data.signature}}',
        },
        revision: '{{trigger.data.revision}}',
        env: RELEASE_ENV,
        engine: { version: '{{trigger.data.engineVersion}}' },
      },
    },
    respondWithStepOutput('{{steps.release}}'),
  ],
}

/** The same apply, naming no engine — the shape of an agent written before the engine store. */
const applyOnRunningEngine = {
  name: 'apply-on-running-engine',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'release',
      type: 'instance' as const,
      operator: 'apply' as const,
      props: {
        slug: 'crm',
        bundle: { base64: '{{trigger.data.bundle}}' },
        signature: {
          keyId: 'cloud-2026',
          algorithm: 'ed25519' as const,
          value: '{{trigger.data.signature}}',
        },
        revision: '{{trigger.data.revision}}',
        env: RELEASE_ENV,
      },
    },
    respondWithStepOutput('{{steps.release}}'),
  ],
}

/** Point the CRM app back at its previous release. */
const rollbackCrm = {
  name: 'rollback-crm',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'rollback',
      type: 'instance' as const,
      operator: 'rollback' as const,
      props: { slug: 'crm' },
    },
    respondWithStepOutput('{{steps.rollback}}'),
  ],
}

/** Read the state of the app a request names. */
const statusOfApp = {
  name: 'status-of-app',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'state',
      type: 'instance' as const,
      operator: 'status' as const,
      props: { slug: '{{trigger.data.slug}}' },
    },
    respondWithStepOutput('{{steps.state}}'),
  ],
}

/** Prune the store, keeping 0.34.0 whatever links it. */
const pruneEngines = {
  name: 'prune-engines',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'prune',
      type: 'instance' as const,
      operator: 'enginePrune' as const,
      props: { keep: ['0.34.0'] },
    },
    respondWithStepOutput('{{steps.prune}}'),
  ],
}

/**
 * Both engine-store operators called from code, each refusal caught — the path
 * that skips the config decoder, so an app with no instance step still reaches
 * the handlers.
 */
const engineStoreFromCode = {
  name: 'engine-store-from-code',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'reachStore',
      type: 'code' as const,
      operator: 'runTypescript' as const,
      props: {
        code: `async function execute(context: CodeContext) {
          const attempt = async (call: () => Promise<unknown>) => {
            try {
              await call()
              return ''
            } catch (error) {
              return String((error as Error).message)
            }
          }
          return {
            install: await attempt(() => context.actions.instance.engineInstall({ version: '0.36.1' })),
            prune: await attempt(() => context.actions.instance.enginePrune({ keep: [] })),
          }
        }`,
      },
    },
    respondWithStepOutput('{{steps.reachStore}}'),
  ],
}

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

/** The run behind a failed webhook answer, for its error. */
async function failedRunError(
  request: APIRequestContext,
  response: Awaited<ReturnType<APIRequestContext['post']>>
): Promise<string> {
  expect(response.status()).toBe(500)
  const body = (await response.json()) as { readonly status?: string; readonly id?: string }
  expect(body.status).toBe('failed')
  const run = await (await request.get(`/api/automations/runs/${String(body.id)}`)).json()
  return String(run.error)
}

/** The request body that applies `bundle`, signed by `cloud`, as `revision` on `engineVersion`. */
const applyRequest = (
  bundle: AppBundle,
  cloud: SigningKey,
  revision: string,
  engineVersion?: string
) => ({
  bundle: bundle.archiveBase64,
  signature: cloud.sign(bundle.manifestBytes),
  revision,
  ...(engineVersion === undefined ? {} : { engineVersion }),
})

/**
 * `bundle` with one more entry, `.engine`, listed in its manifest with its
 * size and sha256 — so only the reserved NAME can refuse it once re-signed.
 */
async function withEngineEntry(
  bundle: AppBundle
): Promise<{ readonly archiveBase64: string; readonly manifestBytes: Uint8Array }> {
  const planted = new TextEncoder().encode('/usr/bin/env\n')
  const hasher = new Bun.CryptoHasher('sha256')
  hasher.update(planted)
  const manifest = JSON.parse(new TextDecoder().decode(bundle.manifestBytes)) as {
    readonly entries: readonly Readonly<Record<string, unknown>>[]
  }
  const manifestBytes = new TextEncoder().encode(
    JSON.stringify(
      {
        ...manifest,
        entries: [
          ...manifest.entries,
          { path: '.engine', sha256: hasher.digest('hex'), size: planted.byteLength },
        ],
      },
      undefined,
      2
    )
  )
  const entries = new Map(bundle.entries)
  entries.set('.engine', planted)
  entries.set('manifest.json', manifestBytes)
  return { archiveBase64: await writeArchive(entries), manifestBytes }
}

test.describe('US-AUTOMATIONS-ACTIONS-INSTANCE-ENGINE: Engine store', () => {
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-001: engineInstall downloads a release, checks its sha256, its signature and its version, and installs it read-only in the store',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const releaseKey = generateSigningKey('sovrium-release-test')
      const releases = await startReleaseServer({
        releases: [{ version: '0.36.1', signWith: releaseKey }],
      })
      try {
        // GIVEN: a supervising host whose engine store is empty, and a release of
        // 0.36.1 published with its checksum and its signature by a release key the
        // host trusts
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [installEngine],
          },
          {
            env: host.env({
              releaseHost: releases.host,
              releaseKeys: releaseKey.publicKeysEntry,
            }),
          }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent installs 0.36.1
        const response = await request.post('/api/automations/install-engine/webhook', {
          data: { version: '0.36.1' },
        })

        // THEN: the step reports a fresh install at its place in the store
        expect(response.status()).toBe(200)
        const binary = engineBinaryPath(host.enginesDir, '0.36.1')
        expect((await response.json()).output).toMatchObject({
          version: '0.36.1',
          installed: true,
          path: binary,
        })

        // AND: the archive, its checksum and its signature were each fetched once
        const archive = `/sovrium/sovrium/releases/download/v0.36.1/${releaseArchiveName('0.36.1')}`
        expect([...releases.requests()].sort()).toEqual(
          [archive.replace(/\.tar\.gz$/, '.sha256'), archive, `${archive}.sig`].sort()
        )

        // AND: the binary is runnable by every user and writable by none, in a 0755 directory
        expect((await stat(binary)).mode & 0o777).toBe(0o555)
        expect((await stat(join(host.enginesDir, '0.36.1'))).mode & 0o777).toBe(0o755)
        expect(engineReportedVersion(binary)).toBe('0.36.1')

        // AND: nothing else is left in the store — no temporary copy, no lock
        expect(await storeEntries(host.enginesDir)).toEqual(['0.36.1'])
      } finally {
        await releases.close()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-002: a release signed by a key the running engine does not ship is refused, and nothing is installed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const releaseKey = generateSigningKey('sovrium-release-test')
      const stranger = generateSigningKey('sovrium-release-test')
      const releases = await startReleaseServer({
        releases: [{ version: '0.36.1', signWith: stranger }],
      })
      try {
        // GIVEN: a host trusting the release key, and a 0.36.1 whose checksum is
        // right but whose signature was made by a stranger under the same key name
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [installEngine],
          },
          {
            env: host.env({
              releaseHost: releases.host,
              releaseKeys: releaseKey.publicKeysEntry,
            }),
          }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent installs it
        const response = await request.post('/api/automations/install-engine/webhook', {
          data: { version: '0.36.1' },
        })

        // THEN: the run fails on the signature, naming the version
        const error = await failedRunError(request, response)
        expect(error).toMatch(/signature/i)
        expect(error).toContain('0.36.1')

        // AND: the store holds nothing — not the binary, not a temporary copy
        expect(await storeEntries(host.enginesDir)).toEqual([])
      } finally {
        await releases.close()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-003: a release whose archive does not match its published sha256 is refused, and nothing is installed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const releaseKey = generateSigningKey('sovrium-release-test')
      const releases = await startReleaseServer({
        releases: [{ version: '0.36.1', signWith: releaseKey, wrongChecksum: true }],
      })
      try {
        // GIVEN: a 0.36.1 correctly signed, but whose published sha256 is that of
        // other bytes — a release page edited after the build
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [installEngine],
          },
          {
            env: host.env({
              releaseHost: releases.host,
              releaseKeys: releaseKey.publicKeysEntry,
            }),
          }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent installs it
        const response = await request.post('/api/automations/install-engine/webhook', {
          data: { version: '0.36.1' },
        })

        // THEN: the run fails on the checksum, naming the version
        const error = await failedRunError(request, response)
        expect(error).toMatch(/sha256|checksum/i)
        expect(error).toContain('0.36.1')

        // AND: nothing was installed
        expect(await storeEntries(host.enginesDir)).toEqual([])
      } finally {
        await releases.close()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-004: a release whose binary reports another version is refused, and nothing is installed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const releaseKey = generateSigningKey('sovrium-release-test')
      const releases = await startReleaseServer({
        releases: [{ version: '0.36.1', reportsVersion: '0.36.0', signWith: releaseKey }],
      })
      try {
        // GIVEN: an archive published as 0.36.1, checksummed and signed, whose
        // binary answers --version with 0.36.0 — an asset uploaded to the wrong release
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [installEngine],
          },
          {
            env: host.env({
              releaseHost: releases.host,
              releaseKeys: releaseKey.publicKeysEntry,
            }),
          }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent installs 0.36.1
        const response = await request.post('/api/automations/install-engine/webhook', {
          data: { version: '0.36.1' },
        })

        // THEN: the run fails on the version, naming both
        const error = await failedRunError(request, response)
        expect(error).toMatch(/version/i)
        expect(error).toContain('0.36.1')
        expect(error).toContain('0.36.0')

        // AND: neither version is in the store
        expect(await storeEntries(host.enginesDir)).toEqual([])
      } finally {
        await releases.close()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-005: installing a version already in the store downloads nothing and reports it was not installed again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const releaseKey = generateSigningKey('sovrium-release-test')
      const releases = await startReleaseServer({
        releases: [{ version: '0.36.1', signWith: releaseKey }],
      })
      try {
        // GIVEN: a store that already holds 0.36.1
        const binary = await seedEngine(host.enginesDir, '0.36.1')
        const before = await readFile(binary, 'utf8')
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [installEngine],
          },
          {
            env: host.env({
              releaseHost: releases.host,
              releaseKeys: releaseKey.publicKeysEntry,
            }),
          }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent installs 0.36.1 again, as a reconcile loop does on every deploy
        const response = await request.post('/api/automations/install-engine/webhook', {
          data: { version: '0.36.1' },
        })

        // THEN: the step succeeds, reporting the version was already there
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({
          version: '0.36.1',
          installed: false,
          path: binary,
        })

        // AND: nothing was requested from the release host, and the binary is untouched
        expect(releases.requests()).toEqual([])
        expect(await readFile(binary, 'utf8')).toBe(before)
      } finally {
        await releases.close()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-006: two installs of the same version at once download it once, and both succeed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const releaseKey = generateSigningKey('sovrium-release-test')
      // The archive takes 1.5 s to arrive, so the second install starts while the
      // first is still downloading.
      const releases = await startReleaseServer({
        releases: [{ version: '0.36.1', signWith: releaseKey }],
        archiveDelayMs: 1500,
      })
      try {
        // GIVEN: an empty store, and two deploys about to ask for the same engine
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [installEngine],
          },
          {
            env: host.env({
              releaseHost: releases.host,
              releaseKeys: releaseKey.publicKeysEntry,
            }),
          }
        )
        await createAuthenticatedAdmin()

        // WHEN: both install 0.36.1 at the same time
        const [first, second] = await Promise.all([
          request.post('/api/automations/install-engine/webhook', { data: { version: '0.36.1' } }),
          request.post('/api/automations/install-engine/webhook', { data: { version: '0.36.1' } }),
        ])

        // THEN: both steps succeed, exactly one of them having installed it
        expect(first.status()).toBe(200)
        expect(second.status()).toBe(200)
        const installed = [
          (await first.json()).output?.installed,
          (await second.json()).output?.installed,
        ]
        expect([...installed].sort()).toEqual([false, true])

        // AND: the archive was downloaded once
        expect(releases.archiveDownloads('0.36.1')).toBe(1)

        // AND: the store holds one whole, runnable 0.36.1 and nothing else
        const binary = engineBinaryPath(host.enginesDir, '0.36.1')
        expect((await stat(binary)).mode & 0o777).toBe(0o555)
        expect(engineReportedVersion(binary)).toBe('0.36.1')
        expect(await storeEntries(host.enginesDir)).toEqual(['0.36.1'])
      } finally {
        await releases.close()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-007: a templated version that is not a release number is refused before anything is downloaded',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const releaseKey = generateSigningKey('sovrium-release-test')
      const releases = await startReleaseServer({
        releases: [{ version: '0.36.1', signWith: releaseKey }],
      })
      try {
        // GIVEN: an agent whose engine version comes from the request
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [installEngine],
          },
          {
            env: host.env({
              releaseHost: releases.host,
              releaseKeys: releaseKey.publicKeysEntry,
            }),
          }
        )
        await createAuthenticatedAdmin()

        // WHEN: the request names a moving name, then a release candidate
        for (const version of ['latest', '0.36.1-rc.1']) {
          const response = await request.post('/api/automations/install-engine/webhook', {
            data: { version },
          })

          // THEN: each run fails naming the value and the rule it breaks
          const error = await failedRunError(request, response)
          expect(error).toContain(version)
          expect(error).toMatch(/release number/i)
        }

        // AND: nothing was requested from the release host, and the store is empty
        expect(releases.requests()).toEqual([])
        expect(await storeEntries(host.enginesDir)).toEqual([])
      } finally {
        await releases.close()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-008: apply with an engine links the release to that engine, and reports when the new release raises it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a store holding 0.36.9 and 0.36.10 — two versions a text
        // comparison would put in the wrong order — and a signed bundle of the CRM app
        const older = await seedEngine(host.enginesDir, '0.36.9')
        const newer = await seedEngine(host.enginesDir, '0.36.10')
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyOnEngine],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        const crmDir = join(host.instancesDir, 'crm')

        // WHEN: the first release is applied on 0.36.9
        const first = await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r1', '0.36.9'),
        })

        // THEN: it reports the engine, and an app first release raises nothing
        expect(first.status()).toBe(200)
        expect((await first.json()).output).toMatchObject({
          revision: 'r1',
          applied: true,
          engine: '0.36.9',
          engineRaised: false,
        })

        // AND: the release links that binary, by its absolute path
        expect(await readlink(join(crmDir, 'rev-r1', '.engine'))).toBe(older)

        // WHEN: the next release is applied on 0.36.10
        const second = await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r2', '0.36.10'),
        })

        // THEN: it reports the engine raised, and the current release links the newer binary
        expect((await second.json()).output).toMatchObject({
          revision: 'r2',
          applied: true,
          engine: '0.36.10',
          engineRaised: true,
        })
        expect(await readlink(join(crmDir, 'rev-r2', '.engine'))).toBe(newer)
        expect(await realpath(join(crmDir, 'current', '.engine'))).toBe(await realpath(newer))

        // WHEN: a third release is applied on the same 0.36.10
        const third = await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r3', '0.36.10'),
        })

        // THEN: the engine did not move, so it is not raised
        expect((await third.json()).output).toMatchObject({
          revision: 'r3',
          applied: true,
          engine: '0.36.10',
          engineRaised: false,
        })
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-009: apply naming an engine that is not installed fails naming the version, and nothing is written or restarted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a store holding 0.36.1 only
        await seedEngine(host.enginesDir, '0.36.1')
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyOnEngine],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: a release is applied on 0.36.3, which nothing installed
        const response = await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r1', '0.36.3'),
        })

        // THEN: the run fails naming the missing version
        expect(await failedRunError(request, response)).toContain('0.36.3')

        // AND: no release was written and no unit was touched
        expect(await exists(join(host.instancesDir, 'crm'))).toBe(false)
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-010: apply without an engine links the running engine, copying it into the store when its version is missing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: an empty store, and an agent that names no engine — written
        // before the store existed
        const running = await runningEngineVersion()
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyOnRunningEngine],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: it applies a release
        const response = await request.post('/api/automations/apply-on-running-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r1'),
        })

        // THEN: the release applies on the version of the engine running the step
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({
          revision: 'r1',
          applied: true,
          engine: running,
          engineRaised: false,
        })

        // AND: that version is now in the store, read-only, and the release links it
        const binary = engineBinaryPath(host.enginesDir, running)
        expect((await stat(binary)).mode & 0o777).toBe(0o555)
        expect(await readlink(join(host.instancesDir, 'crm', 'rev-r1', '.engine'))).toBe(binary)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-011: re-applying the current revision on its own engine changes nothing, and on another engine is refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app on its release r1, linked to 0.36.1, and 0.36.2 also in the store
        const linked = await seedEngine(host.enginesDir, '0.36.1')
        await seedEngine(host.enginesDir, '0.36.2')
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyOnEngine, applyOnRunningEngine],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r1', '0.36.1'),
        })
        const callsAfterApply = await host.systemctlCalls()
        const linkPath = join(host.instancesDir, 'crm', 'rev-r1', '.engine')

        // WHEN: the reconcile loop applies r1 on 0.36.1 again
        const same = await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r1', '0.36.1'),
        })

        // THEN: nothing changes and nothing restarts
        expect((await same.json()).output).toMatchObject({
          revision: 'r1',
          applied: false,
          engine: '0.36.1',
          engineRaised: false,
        })
        expect(await host.systemctlCalls()).toEqual(callsAfterApply)

        // WHEN: an agent naming no engine applies r1 again
        const unnamed = await request.post('/api/automations/apply-on-running-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r1'),
        })

        // THEN: it is the same no-op, the release keeping the engine it links
        expect((await unnamed.json()).output).toMatchObject({ revision: 'r1', applied: false })
        expect(await readlink(linkPath)).toBe(linked)

        // WHEN: r1 is applied on 0.36.2
        const other = await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r1', '0.36.2'),
        })

        // THEN: the run fails naming the revision and the engine it already runs
        const error = await failedRunError(request, other)
        expect(error).toContain('r1')
        expect(error).toContain('0.36.1')

        // AND: the link, and the units, are as they were
        expect(await readlink(linkPath)).toBe(linked)
        expect(await host.systemctlCalls()).toEqual(callsAfterApply)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-012: a bundle holding an entry named .engine is refused even when signed, and nothing is written or restarted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a bundle carrying its own .engine entry — listed in its manifest
        // with the right size and sha256, and the manifest signed by the control
        // plane key the host trusts
        await seedEngine(host.enginesDir, '0.36.1')
        const cloud = generateSigningKey('cloud-2026')
        const planted = await withEngineEntry(await buildAppBundle())
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyOnEngine],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent is asked to apply it
        const response = await request.post('/api/automations/apply-on-engine/webhook', {
          data: {
            bundle: planted.archiveBase64,
            signature: cloud.sign(planted.manifestBytes),
            revision: 'r1',
            engineVersion: '0.36.1',
          },
        })

        // THEN: the run fails naming the reserved entry
        expect(await failedRunError(request, response)).toContain('.engine')

        // AND: nothing reached the host
        expect(await exists(join(host.instancesDir, 'crm'))).toBe(false)
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-013: rollback brings the previous release back on the engine it linked, and rolling back again returns to the newer one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app moved from r1 on 0.36.1 to r2 on 0.36.2
        const older = await seedEngine(host.enginesDir, '0.36.1')
        const newer = await seedEngine(host.enginesDir, '0.36.2')
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyOnEngine, rollbackCrm],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r1', '0.36.1'),
        })
        await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r2', '0.36.2'),
        })
        const engineOfCurrent = join(host.instancesDir, 'crm', 'current', '.engine')

        // WHEN: the agent rolls the app back
        const back = await request.post('/api/automations/rollback-crm/webhook', { data: {} })

        // THEN: r1 is current again, with the engine it linked, and the step says which
        expect(back.status()).toBe(200)
        expect((await back.json()).output).toMatchObject({ revision: 'r1', engine: '0.36.1' })
        expect(await realpath(engineOfCurrent)).toBe(await realpath(older))

        // WHEN: it rolls back again
        const forth = await request.post('/api/automations/rollback-crm/webhook', { data: {} })

        // THEN: r2 is current again, on 0.36.2
        expect((await forth.json()).output).toMatchObject({ revision: 'r2', engine: '0.36.2' })
        expect(await realpath(engineOfCurrent)).toBe(await realpath(newer))
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-014: status reports the engine the current release runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app applied on 0.36.2, and a second app, shop, whose
        // release was written before engines were linked
        await seedEngine(host.enginesDir, '0.36.2')
        await installRelease(host.instancesDir, {
          slug: 'shop',
          revision: 'r7',
          config: { name: 'shop' },
          seedFiles: {},
        })
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyOnEngine, statusOfApp],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        await request.post('/api/automations/apply-on-engine/webhook', {
          data: applyRequest(bundle, cloud, 'r1', '0.36.2'),
        })

        // WHEN: the agent reads the state of each app
        const crm = await request.post('/api/automations/status-of-app/webhook', {
          data: { slug: 'crm' },
        })
        const shop = await request.post('/api/automations/status-of-app/webhook', {
          data: { slug: 'shop' },
        })

        // THEN: the CRM app reports its revision and the engine it runs
        expect((await crm.json()).output).toMatchObject({
          slug: 'crm',
          revision: 'r1',
          engine: '0.36.2',
        })

        // AND: the app with no link reports its revision and no engine
        const shopOutput = (await shop.json()).output
        expect(shopOutput).toMatchObject({ slug: 'shop', revision: 'r7' })
        expect(shopOutput?.engine).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-015: enginePrune removes the versions nothing links, keeping those listed and those of every current and previous release',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a store of five versions; the CRM app runs 0.36.2 and could roll
        // back to 0.36.1, the shop app runs 0.35.0; nothing links 0.34.0 or 0.34.2
        for (const version of ['0.34.0', '0.34.2']) await seedEngine(host.enginesDir, version)
        await layOutLinkedInstance(host.instancesDir, {
          slug: 'crm',
          current: { revision: 'r2', engine: await seedEngine(host.enginesDir, '0.36.2') },
          previous: { revision: 'r1', engine: await seedEngine(host.enginesDir, '0.36.1') },
        })
        await layOutLinkedInstance(host.instancesDir, {
          slug: 'shop',
          current: { revision: 'r7', engine: await seedEngine(host.enginesDir, '0.35.0') },
        })
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [pruneEngines],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the nightly prune runs, asked to keep 0.34.0
        const response = await request.post('/api/automations/prune-engines/webhook', {
          data: {},
        })

        // THEN: it removed the one version nothing needs, and says what it kept
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({
          removed: ['0.34.2'],
          kept: ['0.34.0', '0.35.0', '0.36.1', '0.36.2'],
        })

        // AND: the store holds exactly the kept versions, each still runnable
        expect(await storeEntries(host.enginesDir)).toEqual([
          '0.34.0',
          '0.35.0',
          '0.36.1',
          '0.36.2',
        ])
        expect(engineReportedVersion(engineBinaryPath(host.enginesDir, '0.36.1'))).toBe('0.36.1')
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-016: with the host switch off, engineInstall and enginePrune are refused with the gate sentence, nothing downloaded or removed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const releaseKey = generateSigningKey('sovrium-release-test')
      const releases = await startReleaseServer({
        releases: [{ version: '0.36.1', signWith: releaseKey }],
      })
      try {
        // GIVEN: a store holding 0.34.2, which no release links, and an app with no
        // instance step — so the boot has nothing to refuse — whose code step
        // reaches the engine store; the host switch is off
        await seedEngine(host.enginesDir, '0.34.2')
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [engineStoreFromCode],
          },
          {
            env: host.env({
              hostActions: false,
              releaseHost: releases.host,
              releaseKeys: releaseKey.publicKeysEntry,
            }),
          }
        )
        await createAuthenticatedAdmin()

        // WHEN: the code step installs 0.36.1, then prunes the store
        const response = await request.post('/api/automations/engine-store-from-code/webhook', {
          data: {},
        })

        // THEN: both calls are refused with the sentence that tells the operator what to do
        expect(response.status()).toBe(200)
        const output = (await response.json()).output
        expect(output?.install).toContain(GATE_SENTENCE)
        expect(output?.prune).toContain(GATE_SENTENCE)

        // AND: nothing was downloaded, and the unlinked version is still there
        expect(releases.requests()).toEqual([])
        expect(await storeEntries(host.enginesDir)).toEqual(['0.34.2'])
      } finally {
        await releases.close()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-017: a templated slug resolving to engines, the name of the store, is refused as reserved before anything runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a store holding 0.36.1, and an agent whose slug comes from the request
        await seedEngine(host.enginesDir, '0.36.1')
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [statusOfApp],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the request names engines, the folder the host keeps the store in
        const response = await request.post('/api/automations/status-of-app/webhook', {
          data: { slug: 'engines' },
        })

        // THEN: the run fails naming the slug as reserved
        const error = await failedRunError(request, response)
        expect(error).toContain('engines')
        expect(error).toMatch(/reserved/i)

        // AND: no unit was asked about, and the store is untouched
        expect(await host.systemctlCalls()).toBeUndefined()
        expect(await storeEntries(host.enginesDir)).toEqual(['0.36.1'])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-ENGINE-REGRESSION: a fleet agent installs two engines, moves an app onto the newer one, rolls it back, prunes the store, and every refusal holds',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // Versions far above any real release, so the engine running the spec
      // (its own version) never collides with one the stand-in serves.
      const V1 = '0.99.1'
      const V2 = '0.99.2'
      const host = await createHostStubs()
      const releaseKey = generateSigningKey('sovrium-release-test')
      const stranger = generateSigningKey('sovrium-release-test')
      const releases = await startReleaseServer({
        releases: [
          { version: V1, signWith: releaseKey },
          { version: V2, signWith: releaseKey },
          { version: '0.99.3', signWith: stranger },
          { version: '0.99.4', signWith: releaseKey, wrongChecksum: true },
          { version: '0.99.5', reportsVersion: '0.99.0', signWith: releaseKey },
        ],
        archiveDelayMs: 1000,
      })
      try {
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        const running = await runningEngineVersion()
        const crmDir = join(host.instancesDir, 'crm')
        const install = (version: string) =>
          request.post('/api/automations/install-engine/webhook', { data: { version } })
        const apply = (revision: string, engineVersion: string) =>
          request.post('/api/automations/apply-on-engine/webhook', {
            data: applyRequest(bundle, cloud, revision, engineVersion),
          })
        await installRelease(host.instancesDir, {
          slug: 'shop',
          revision: 'r7',
          config: { name: 'shop' },
          seedFiles: {},
        })

        await test.step('Setup: Boot a supervising host with an empty engine store', async () => {
          await startServerWithSchema(
            {
              name: 'fleet-node',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                installEngine,
                applyOnEngine,
                applyOnRunningEngine,
                rollbackCrm,
                statusOfApp,
                pruneEngines,
              ],
            },
            {
              env: host.env({
                publicKeys: cloud.publicKeysEntry,
                releaseHost: releases.host,
                releaseKeys: releaseKey.publicKeysEntry,
              }),
            }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-001: Install a verified release read-only', async () => {
          const response = await install(V1)
          expect((await response.json()).output).toMatchObject({ version: V1, installed: true })
          const binary = engineBinaryPath(host.enginesDir, V1)
          expect((await stat(binary)).mode & 0o777).toBe(0o555)
          expect(engineReportedVersion(binary)).toBe(V1)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-006: Download a version once for two concurrent installs', async () => {
          const both = await Promise.all([install(V2), install(V2)])
          const installed = await Promise.all(
            both.map(async (r) => (await r.json()).output?.installed)
          )
          expect([...installed].sort()).toEqual([false, true])
          expect(releases.archiveDownloads(V2)).toBe(1)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-005: Download nothing for a version already installed', async () => {
          const response = await install(V1)
          expect((await response.json()).output).toMatchObject({ version: V1, installed: false })
          expect(releases.archiveDownloads(V1)).toBe(1)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-002: Refuse a release signed by an untrusted key', async () => {
          expect(await failedRunError(request, await install('0.99.3'))).toMatch(/signature/i)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-003: Refuse an archive that does not match its sha256', async () => {
          expect(await failedRunError(request, await install('0.99.4'))).toMatch(/sha256|checksum/i)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-004: Refuse a binary reporting another version', async () => {
          expect(await failedRunError(request, await install('0.99.5'))).toContain('0.99.0')
          expect(await storeEntries(host.enginesDir)).toEqual([V1, V2])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-007: Refuse a version that is not a release number', async () => {
          const before = releases.requests().length
          expect(await failedRunError(request, await install('latest'))).toMatch(/release number/i)
          expect(releases.requests()).toHaveLength(before)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-009: Refuse an apply on an engine not installed', async () => {
          expect(await failedRunError(request, await apply('r1', '0.99.9'))).toContain('0.99.9')
          expect(await exists(crmDir)).toBe(false)
          expect(await host.systemctlCalls()).toBeUndefined()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-012: Refuse a bundle holding a .engine entry', async () => {
          const planted = await withEngineEntry(bundle)
          const response = await request.post('/api/automations/apply-on-engine/webhook', {
            data: {
              bundle: planted.archiveBase64,
              signature: cloud.sign(planted.manifestBytes),
              revision: 'r1',
              engineVersion: V1,
            },
          })
          expect(await failedRunError(request, response)).toContain('.engine')
          expect(await exists(crmDir)).toBe(false)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-008: Link each release to its engine and report the raise', async () => {
          expect((await (await apply('r1', V1)).json()).output).toMatchObject({
            applied: true,
            engine: V1,
            engineRaised: false,
          })
          expect((await (await apply('r2', V2)).json()).output).toMatchObject({
            applied: true,
            engine: V2,
            engineRaised: true,
          })
          expect(await readlink(join(crmDir, 'rev-r2', '.engine'))).toBe(
            engineBinaryPath(host.enginesDir, V2)
          )
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-011: Keep the current revision a no-op on its own engine only', async () => {
          const calls = await host.systemctlCalls()
          expect((await (await apply('r2', V2)).json()).output).toMatchObject({ applied: false })
          expect(await failedRunError(request, await apply('r2', V1))).toContain(V2)
          expect(await host.systemctlCalls()).toEqual(calls)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-014: Report the engine of the current release', async () => {
          const crm = await request.post('/api/automations/status-of-app/webhook', {
            data: { slug: 'crm' },
          })
          expect((await crm.json()).output).toMatchObject({ revision: 'r2', engine: V2 })
          const shop = await request.post('/api/automations/status-of-app/webhook', {
            data: { slug: 'shop' },
          })
          expect((await shop.json()).output?.engine).toBeUndefined()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-013: Roll back onto the engine the previous release linked', async () => {
          const back = await request.post('/api/automations/rollback-crm/webhook', { data: {} })
          expect((await back.json()).output).toMatchObject({ revision: 'r1', engine: V1 })
          const forth = await request.post('/api/automations/rollback-crm/webhook', { data: {} })
          expect((await forth.json()).output).toMatchObject({ revision: 'r2', engine: V2 })
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-010: Link the running engine when none is named', async () => {
          const response = await request.post('/api/automations/apply-on-running-engine/webhook', {
            data: applyRequest(bundle, cloud, 'r3'),
          })
          expect((await response.json()).output).toMatchObject({
            revision: 'r3',
            applied: true,
            engine: running,
            engineRaised: false,
          })
          expect(await readlink(join(crmDir, 'rev-r3', '.engine'))).toBe(
            engineBinaryPath(host.enginesDir, running)
          )
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-015: Prune what no current or previous release links', async () => {
          await seedEngine(host.enginesDir, '0.34.0')
          await seedEngine(host.enginesDir, '0.34.2')
          const response = await request.post('/api/automations/prune-engines/webhook', {
            data: {},
          })
          const output = (await response.json()).output
          expect([...(output?.removed ?? [])].sort()).toEqual(['0.34.2', V1].sort())
          expect([...(output?.kept ?? [])].sort()).toEqual(['0.34.0', running, V2].sort())
          expect(await storeEntries(host.enginesDir)).toEqual(['0.34.0', running, V2].sort())
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-017: Refuse the reserved slug engines', async () => {
          const response = await request.post('/api/automations/status-of-app/webhook', {
            data: { slug: 'engines' },
          })
          expect(await failedRunError(request, response)).toMatch(/reserved/i)
        })

        await test.step('Setup: Reboot the host with the switch off, the store unchanged', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [engineStoreFromCode],
            },
            {
              freshDatabase: true,
              env: host.env({
                hostActions: false,
                releaseHost: releases.host,
                releaseKeys: releaseKey.publicKeysEntry,
              }),
            }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-ENGINE-016: Refuse both engine operators with the switch off', async () => {
          const before = releases.requests().length
          const entries = await storeEntries(host.enginesDir)
          const response = await request.post('/api/automations/engine-store-from-code/webhook', {
            data: {},
          })
          const output = (await response.json()).output
          expect(output?.install).toContain(GATE_SENTENCE)
          expect(output?.prune).toContain(GATE_SENTENCE)
          expect(releases.requests()).toHaveLength(before)
          expect(await storeEntries(host.enginesDir)).toEqual(entries)
        })
      } finally {
        await releases.close()
        await host.cleanup()
      }
    }
  )
})
