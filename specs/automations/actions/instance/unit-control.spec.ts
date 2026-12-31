/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { access, chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { createHostStubs, installRelease } from '@/specs/fixtures/host-actions'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for instance/* unit control (status, start, stop, restart, remove)
 *
 * User Story: US-AUTOMATIONS-ACTIONS-INSTANCE-CONTROL
 * Source: docs/user-stories/as-developer/automations/actions/instance.md
 *
 * `systemctl` is a stub that records each call and answers `show` with a canned
 * state (`specs/fixtures/host-actions.ts`), so each test asserts the exact
 * command line an operator produced — the contract with the host's polkit rule,
 * which allows start, stop and restart of these units and nothing else.
 *
 * A plain `restart` of an app whose proxy is running answers `Job for sovrium-app@<slug>.service
 * canceled.` on the real host, and the stub answers the same once `setProxyActive(true)`.
 *
 * And while a stop is pending, a request reaching a still-listening `sovrium-app@<slug>.socket`
 * wakes the proxy, which requires the app, so a start job replaces the app's pending stop and
 * `systemctl stop` exits 1 the same way. So the restart holds the socket too: one `stop` of the
 * socket, the proxy and the app (socket first, as `stop` does), then one `start` of the socket
 * and the app — the socket listens again and queues requests, and the app starts eagerly so the
 * restart reports whether the new release boots.
 */

/** One webhook-triggered automation running one instance step and answering its output. */
const singleStep = (
  name: string,
  operator: 'status' | 'start' | 'stop' | 'restart' | 'usage',
  slug: string
) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    { name: 'step', type: 'instance' as const, operator, props: { slug } },
    respondWithStepOutput('{{steps.step}}'),
  ],
})

/** One webhook-triggered automation removing one app, with or without purge. */
const removeStep = (name: string, slug: string, purge: boolean) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'step',
      type: 'instance' as const,
      operator: 'remove' as const,
      props: { slug, purge },
    },
    respondWithStepOutput('{{steps.step}}'),
  ],
})

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

test.describe('US-AUTOMATIONS-ACTIONS-INSTANCE-CONTROL: Unit control', () => {
  test(
    "APP-AUTOMATION-ACTION-INSTANCE-CONTROL-001: status reads the unit's state, main process, restart count and memory use",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a supervising host where the CRM app runs, restarted once, using 240 MiB
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [singleStep('crm-status', 'status', 'crm')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads its status
        const response = await request.post('/api/automations/crm-status/webhook', { data: {} })

        // THEN: systemd's answer comes back by name, typed
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({
          slug: 'crm',
          active: 'active',
          sub: 'running',
          mainPid: 4242,
          restarts: 1,
          memoryBytes: 251_658_240,
        })
        // no release was ever applied on this host, so there is no current revision
        expect(body.output?.revision).toBeUndefined()

        // AND: exactly one read-only systemctl call was made, on the app's service
        expect(await host.systemctlCalls()).toEqual([
          'show --property=ActiveState,SubState,MainPID,NRestarts,MemoryCurrent,Result,ExecMainStatus,InvocationID sovrium-app@crm.service',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-CONTROL-002: status of an app that is not running reports it inactive, with no process and no memory figure',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a suspended app — systemd reports no main process and no memory
        // figure, and lists its properties in its own order, not the order asked for
        await host.setShowOutput(
          'MemoryCurrent=[not set]\nNRestarts=0\nMainPID=0\nSubState=dead\nActiveState=inactive\n'
        )
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [singleStep('crm-status', 'status', 'crm')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads its status
        const response = await request.post('/api/automations/crm-status/webhook', { data: {} })

        // THEN: it is inactive, and the absent figures are absent rather than zero
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({
          slug: 'crm',
          active: 'inactive',
          sub: 'dead',
          restarts: 0,
        })
        expect(body.output?.mainPid).toBeUndefined()
        expect(body.output?.memoryBytes).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-CONTROL-003: start starts only the app's socket",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a suspended CRM app on a supervising host
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [singleStep('crm-start', 'start', 'crm')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent starts it
        const response = await request.post('/api/automations/crm-start/webhook', { data: {} })

        // THEN: the step reports the verb it ran
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({
          slug: 'crm',
          verb: 'start',
          ok: true,
        })

        // AND: only the socket was started — the first request wakes the app
        expect(await host.systemctlCalls()).toEqual(['start sovrium-app@crm.socket'])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-CONTROL-004: stop suspends the app: its socket, its proxy and the app stop in one call',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a running CRM app on a supervising host
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [singleStep('crm-stop', 'stop', 'crm')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent stops it
        const response = await request.post('/api/automations/crm-stop/webhook', { data: {} })

        // THEN: the step reports the verb it ran
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({
          slug: 'crm',
          verb: 'stop',
          ok: true,
        })

        // AND: the socket goes first, so no request can wake the app while it stops —
        // stopping the service alone is not a suspend while its socket listens
        expect(await host.systemctlCalls()).toEqual([
          'stop sovrium-app@crm.socket sovrium-proxy@crm.service sovrium-app@crm.service',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-CONTROL-005: restart stops the app's socket, proxy and app in one call, then starts the socket and the app in one call",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a running CRM app that has served a request, so its idle-exit
        // proxy runs too — the proxy requires the app, and stopping the proxy
        // queues a stop of the app, which cancels a plain `restart` of the app;
        // and its socket listens, so a request arriving mid-stop would wake the
        // proxy and start the app over its own pending stop
        await host.setProxyActive(true)
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [singleStep('crm-restart', 'restart', 'crm')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent restarts it
        const response = await request.post('/api/automations/crm-restart/webhook', { data: {} })

        // THEN: the restart succeeds and the step reports the verb it ran
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({
          slug: 'crm',
          verb: 'restart',
          ok: true,
        })

        // AND: the socket, the proxy and the app stopped in ONE call, socket first —
        // one transaction, in which the proxy's own stop of the app merges instead
        // of cancelling anything, and no request can socket-activate the app while
        // it stops — then the socket and the app started in ONE call: the socket
        // queues requests again and the app boots eagerly, so the step reports
        // whether the new release starts
        expect(await host.systemctlCalls()).toEqual([
          'stop sovrium-app@crm.socket sovrium-proxy@crm.service sovrium-app@crm.service',
          'start sovrium-app@crm.socket sovrium-app@crm.service',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-CONTROL-006: remove stops the app and keeps its directory, and with purge deletes the directory',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: two apps with a release on this host
        for (const slug of ['crm', 'invoicing']) {
          await mkdir(join(host.instancesDir, slug, 'rev-r7', 'project'), { recursive: true })
          await writeFile(
            join(host.instancesDir, slug, 'rev-r7', 'project', 'app.json'),
            JSON.stringify({ name: slug })
          )
        }
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'purge-invoicing',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'step',
                    type: 'instance',
                    operator: 'remove',
                    props: { slug: 'invoicing', purge: true },
                  },
                  respondWithStepOutput('{{steps.step}}'),
                ],
              },
              {
                name: 'keep-crm-files',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'step',
                    type: 'instance',
                    operator: 'remove',
                    props: { slug: 'crm', purge: false },
                  },
                  respondWithStepOutput('{{steps.step}}'),
                ],
              },
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the CRM app is removed without purge
        const kept = await request.post('/api/automations/keep-crm-files/webhook', { data: {} })

        // THEN: its units are stopped and its releases stay on disk
        expect(kept.status()).toBe(200)
        expect((await kept.json()).output).toMatchObject({ slug: 'crm', removed: true })
        expect(await exists(join(host.instancesDir, 'crm', 'rev-r7', 'project', 'app.json'))).toBe(
          true
        )

        // WHEN: the invoicing app is removed with purge — the host half of erasing it
        const purged = await request.post('/api/automations/purge-invoicing/webhook', { data: {} })

        // THEN: its whole instance directory is gone, and the other app's is untouched
        expect(purged.status()).toBe(200)
        expect((await purged.json()).output).toMatchObject({ slug: 'invoicing', removed: true })
        expect(await exists(join(host.instancesDir, 'invoicing'))).toBe(false)
        expect(await exists(join(host.instancesDir, 'crm', 'rev-r7'))).toBe(true)

        // AND: both removals stopped the socket, the proxy and the app, as stop does
        expect(await host.systemctlCalls()).toEqual([
          'stop sovrium-app@crm.socket sovrium-proxy@crm.service sovrium-app@crm.service',
          'stop sovrium-app@invoicing.socket sovrium-proxy@invoicing.service sovrium-app@invoicing.service',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-CONTROL-007: a command the host refuses fails the step with the unit and the refusal',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a host whose policy refuses the agent the units of the app `broken`
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [singleStep('restart-broken', 'restart', 'broken')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent restarts it
        const response = await request.post('/api/automations/restart-broken/webhook', {
          data: {},
        })

        // THEN: the run fails, and its error carries the unit and systemctl's own refusal
        expect(response.status()).toBe(500)
        const body = await response.json()
        expect(body.status).toBe('failed')
        const run = await (await request.get(`/api/automations/runs/${body.id}`)).json()
        expect(run.error).toContain('sovrium-app@broken.service')
        expect(run.error).toContain('Access denied')

        // AND: the refused stop ended the step: the app was never started after it
        expect(await host.systemctlCalls()).toEqual([
          'stop sovrium-app@broken.socket sovrium-proxy@broken.service sovrium-app@broken.service',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-CONTROL-008: status reports how the unit's last run ended — systemd's result for it, the main process exit status and the invocation id — and omits the invocation of a unit that never ran",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a CRM app whose process exited with status 1 on its third start,
        // as systemd reports it after a configuration error
        await host.setShowOutput(
          [
            'ActiveState=failed',
            'SubState=failed',
            'MainPID=0',
            'NRestarts=3',
            'MemoryCurrent=[not set]',
            'Result=exit-code',
            'ExecMainStatus=1',
            'InvocationID=6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b',
            '',
          ].join('\n')
        )
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [singleStep('crm-status', 'status', 'crm')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads its status
        const failed = await request.post('/api/automations/crm-status/webhook', { data: {} })

        // THEN: the step carries why it stopped, and which run of the unit that was —
        // what a later step needs to read that run's journal and nothing older.
        // systemd's `Result` is `unitResult`: `{{steps.<name>.result}}` already
        // names every step's whole output
        expect(failed.status()).toBe(200)
        expect((await failed.json()).output).toMatchObject({
          slug: 'crm',
          active: 'failed',
          sub: 'failed',
          restarts: 3,
          unitResult: 'exit-code',
          execMainStatus: 1,
          invocationId: '6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b',
        })

        // AND: the three figures were asked of systemd by name, with the others
        expect(await host.systemctlCalls()).toEqual([
          'show --property=ActiveState,SubState,MainPID,NRestarts,MemoryCurrent,Result,ExecMainStatus,InvocationID sovrium-app@crm.service',
        ])

        // GIVEN: the same app on a host that rebooted and never started it since —
        // systemd prints an empty invocation id
        await host.setShowOutput(
          'ActiveState=inactive\nSubState=dead\nMainPID=0\nNRestarts=0\nMemoryCurrent=[not set]\nResult=success\nExecMainStatus=0\nInvocationID=\n'
        )

        // WHEN: the agent reads its status again
        const neverRan = await request.post('/api/automations/crm-status/webhook', { data: {} })

        // THEN: the result and exit status are reported, the empty invocation is absent
        const body = await neverRan.json()
        expect(body.output).toMatchObject({
          active: 'inactive',
          unitResult: 'success',
          execMainStatus: 0,
        })
        expect(body.output?.invocationId).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-CONTROL-009: usage runs the app's one-shot usage unit and answers what the app holds — its SQLite database with its write-ahead log, and its stored files — then deletes the report the unit left",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a supervising host where the CRM app runs its current release
        // on SQLite with local storage: a 12 KiB database whose write-ahead log
        // holds 4 200 bytes not yet checkpointed, and two stored files
        await installRelease(host.instancesDir, {
          slug: 'crm',
          revision: 'r7',
          config: { name: 'crm' },
          seedFiles: {},
        })
        const dataDir = host.appDataDir('crm')
        await mkdir(join(dataDir, 'storage', 'invoices', '2026'), { recursive: true })
        await writeFile(join(dataDir, 'database.db'), Buffer.alloc(12_288, 1))
        await writeFile(join(dataDir, 'database.db-wal'), Buffer.alloc(4200, 2))
        await writeFile(
          join(dataDir, 'storage', 'invoices', '2026', 'facture-0042.pdf'),
          Buffer.alloc(2500, 3)
        )
        await writeFile(join(dataDir, 'storage', 'logo-durand.webp'), Buffer.alloc(1000, 4))
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [singleStep('crm-usage', 'usage', 'crm')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent asks what the CRM app holds
        const response = await request.post('/api/automations/crm-usage/webhook', { data: {} })

        // THEN: the figures are the bytes on disk — the database file and its
        // log added up, every stored file added up — with what each was read from
        expect(response.status(), await response.text()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({
          slug: 'crm',
          database: 'sqlite',
          databaseBytes: 12_288 + 4200,
          storage: 'local',
          filesBytes: 2500 + 1000,
          unmeasured: [],
        })
        expect(Date.parse(String(body.output?.measuredAt))).not.toBeNaN()

        // AND: the only unit the agent asked for is the usage unit — the one
        // the host's policy lets it start — and the app's own data stayed
        // with the app: the agent read the unit's report, never the files
        expect(await host.systemctlCalls()).toEqual(['start sovrium-usage@crm.service'])

        // AND: the report the unit left was deleted once read
        expect(await exists(join(host.instancesDir, 'crm', 'usage', 'report.json'))).toBe(false)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-CONTROL-010: when the usage unit is refused the step fails with the unit and the refusal, and when it leaves no report the step fails saying so — a report an earlier run left behind is never answered',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a host whose policy refuses the agent the units of the app
        // `broken`, and an app `silent` whose usage unit exits without writing
        // a report — with last week's report still in its folder
        await mkdir(join(host.instancesDir, 'silent', 'usage'), { recursive: true })
        await writeFile(
          join(host.instancesDir, 'silent', 'usage', 'report.json'),
          JSON.stringify({
            database: 'sqlite',
            databaseBytes: 77_777,
            storage: 'local',
            filesBytes: 0,
            unmeasured: [],
          })
        )
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              singleStep('broken-usage', 'usage', 'broken'),
              singleStep('silent-usage', 'usage', 'silent'),
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()
        const failedRun = async (automation: string) => {
          const response = await request.post(`/api/automations/${automation}/webhook`, {
            data: {},
          })
          expect(response.status()).toBe(500)
          const body = await response.json()
          expect(body.status).toBe('failed')
          return (await request.get(`/api/automations/runs/${body.id}`)).json()
        }

        // WHEN: the agent asks what `broken` holds
        const refused = await failedRun('broken-usage')

        // THEN: the run fails, naming the unit and systemctl's refusal
        expect(refused.error).toContain('sovrium-usage@broken.service')
        expect(refused.error).toContain('Access denied')

        // WHEN: the agent asks what `silent` holds
        const silent = await failedRun('silent-usage')

        // THEN: the run fails saying the unit left no report — last week's
        // figure is not handed back as this run's answer
        expect(silent.error).toContain('sovrium-usage@silent.service')
        expect(silent.error).toMatch(/no report|left no|did not write/i)
        expect(JSON.stringify(silent)).not.toContain('77777')
        expect(await host.systemctlCalls()).toEqual([
          'start sovrium-usage@broken.service',
          'start sovrium-usage@silent.service',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-CONTROL-011: a purge that cannot remove an entry of the app directory fails the step naming that entry and its owner, and once the entry can be removed the same purge removes the whole directory',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      // A folder the agent may not write into: its entries cannot be unlinked by the agent
      const extracted = join(host.instancesDir, 'invoicing', 'restore', 'extracted')
      const blocked = join(extracted, 'invoicing.db')
      try {
        // GIVEN: the invoicing app, whose restore left a database file in a
        // folder the agent may not write into (as a unit running under its own
        // user leaves it)
        await mkdir(join(host.instancesDir, 'invoicing', 'rev-r7', 'project'), { recursive: true })
        await mkdir(extracted, { recursive: true })
        await writeFile(blocked, 'SQLite format 3')
        await chmod(extracted, 0o555)
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [removeStep('purge-invoicing', 'invoicing', true)],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent removes the app with purge
        const response = await request.post('/api/automations/purge-invoicing/webhook', {
          data: {},
        })

        // THEN: the run fails, and its error names the entry it could not
        // remove and who owns it, so the operator knows what to hand back
        expect(response.status()).toBe(500)
        const body = await response.json()
        expect(body.status).toBe('failed')
        const run = await (await request.get(`/api/automations/runs/${body.id}`)).json()
        expect(run.error).toContain(blocked)
        expect(run.error).toContain(`uid ${String(process.getuid?.())}`)
        // AND: the app was stopped first, and the entry is still there
        expect(await host.systemctlCalls()).toEqual([
          'stop sovrium-app@invoicing.socket sovrium-proxy@invoicing.service sovrium-app@invoicing.service',
        ])
        expect(await exists(blocked)).toBe(true)

        // WHEN: the folder is handed back to the agent and the purge runs again
        await chmod(extracted, 0o755)
        const again = await request.post('/api/automations/purge-invoicing/webhook', { data: {} })

        // THEN: the whole directory is gone
        expect(again.status()).toBe(200)
        expect((await again.json()).output).toMatchObject({ slug: 'invoicing', removed: true })
        expect(await exists(join(host.instancesDir, 'invoicing'))).toBe(false)
      } finally {
        await chmod(extracted, 0o755).catch(() => undefined)
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-CONTROL-012: purging an app whose directory is already gone succeeds, so a removal that is repeated converges',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the invoicing app with one release on this host
        await mkdir(join(host.instancesDir, 'invoicing', 'rev-r7', 'project'), { recursive: true })
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [removeStep('purge-invoicing', 'invoicing', true)],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()
        const first = await request.post('/api/automations/purge-invoicing/webhook', { data: {} })
        expect(first.status()).toBe(200)
        expect(await exists(join(host.instancesDir, 'invoicing'))).toBe(false)

        // WHEN: the same purge runs again, as a reconcile pass repeats it
        const second = await request.post('/api/automations/purge-invoicing/webhook', { data: {} })

        // THEN: it succeeds, saying the app is removed
        expect(second.status()).toBe(200)
        expect((await second.json()).output).toMatchObject({ slug: 'invoicing', removed: true })
      } finally {
        await host.cleanup()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 10 @spec tests - covers: status (incl. how the last run ended), usage,
  // start, stop, restart onto a serving proxy, remove, refusal
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-CONTROL-REGRESSION: fleet agent can read and drive a supervised app',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const lastCall = async (): Promise<string | undefined> =>
        (await host.systemctlCalls())?.at(-1)
      try {
        await test.step('Setup: Start a fleet agent with one automation per operator', async () => {
          await mkdir(join(host.instancesDir, 'invoicing', 'rev-r7'), { recursive: true })
          await mkdir(join(host.instancesDir, 'crm', 'rev-r7'), { recursive: true })
          // -009/-010: an app the usage unit measures, and two whose unit fails
          await installRelease(host.instancesDir, {
            slug: 'shop',
            revision: 'r7',
            config: { name: 'shop' },
            seedFiles: {},
          })
          await mkdir(join(host.appDataDir('shop'), 'storage'), { recursive: true })
          await writeFile(join(host.appDataDir('shop'), 'database.db'), Buffer.alloc(12_288, 1))
          await writeFile(join(host.appDataDir('shop'), 'database.db-wal'), Buffer.alloc(4200, 2))
          await writeFile(
            join(host.appDataDir('shop'), 'storage', 'facture.pdf'),
            Buffer.alloc(2500, 3)
          )
          await mkdir(join(host.instancesDir, 'silent', 'usage'), { recursive: true })
          await writeFile(
            join(host.instancesDir, 'silent', 'usage', 'report.json'),
            JSON.stringify({
              database: 'sqlite',
              databaseBytes: 77_777,
              storage: 'local',
              filesBytes: 0,
              unmeasured: [],
            })
          )
          await startServerWithSchema(
            {
              name: 'fleet-node',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                singleStep('crm-status', 'status', 'crm'),
                singleStep('crm-start', 'start', 'crm'),
                singleStep('crm-stop', 'stop', 'crm'),
                singleStep('crm-restart', 'restart', 'crm'),
                singleStep('restart-broken', 'restart', 'broken'),
                removeStep('keep-crm-files', 'crm', false),
                removeStep('purge-invoicing', 'invoicing', true),
                singleStep('shop-usage', 'usage', 'shop'),
                singleStep('broken-usage', 'usage', 'broken'),
                singleStep('silent-usage', 'usage', 'silent'),
              ],
            },
            { env: host.env() }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-001: Read a running unit', async () => {
          const response = await request.post('/api/automations/crm-status/webhook', { data: {} })
          expect((await response.json()).output).toMatchObject({
            slug: 'crm',
            active: 'active',
            mainPid: 4242,
            restarts: 1,
            memoryBytes: 251_658_240,
          })
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-002: Read an inactive unit', async () => {
          await host.setShowOutput(
            'MemoryCurrent=[not set]\nNRestarts=0\nMainPID=0\nSubState=dead\nActiveState=inactive\n'
          )
          const response = await request.post('/api/automations/crm-status/webhook', { data: {} })
          const body = await response.json()
          expect(body.output).toMatchObject({ active: 'inactive', sub: 'dead' })
          expect(body.output?.mainPid).toBeUndefined()
          expect(body.output?.memoryBytes).toBeUndefined()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-008: Report how the last run ended', async () => {
          await host.setShowOutput(
            'ActiveState=failed\nSubState=failed\nNRestarts=3\nResult=exit-code\nExecMainStatus=1\nInvocationID=6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b\n'
          )
          const response = await request.post('/api/automations/crm-status/webhook', { data: {} })
          expect((await response.json()).output).toMatchObject({
            active: 'failed',
            unitResult: 'exit-code',
            execMainStatus: 1,
            invocationId: '6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b',
          })
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-009: Measure an app through its usage unit, the report deleted once read', async () => {
          const response = await request.post('/api/automations/shop-usage/webhook', { data: {} })
          expect(response.status(), await response.text()).toBe(200)
          expect((await response.json()).output).toMatchObject({
            slug: 'shop',
            database: 'sqlite',
            databaseBytes: 12_288 + 4200,
            storage: 'local',
            filesBytes: 2500,
            unmeasured: [],
          })
          expect(await lastCall()).toBe('start sovrium-usage@shop.service')
          expect(await exists(join(host.instancesDir, 'shop', 'usage', 'report.json'))).toBe(false)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-010: Fail on a refused usage unit and on one that leaves no report, never answering a stale one', async () => {
          const failedRun = async (automation: string) => {
            const response = await request.post(`/api/automations/${automation}/webhook`, {
              data: {},
            })
            expect(response.status()).toBe(500)
            const body = await response.json()
            return (await request.get(`/api/automations/runs/${body.id}`)).json()
          }
          const refused = await failedRun('broken-usage')
          expect(refused.error).toContain('sovrium-usage@broken.service')
          expect(refused.error).toContain('Access denied')
          const silent = await failedRun('silent-usage')
          expect(silent.error).toMatch(/no report|left no|did not write/i)
          expect(JSON.stringify(silent)).not.toContain('77777')
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-003: Start only the socket', async () => {
          await request.post('/api/automations/crm-start/webhook', { data: {} })
          expect(await lastCall()).toBe('start sovrium-app@crm.socket')
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-004: Suspend socket, proxy and app', async () => {
          await request.post('/api/automations/crm-stop/webhook', { data: {} })
          expect(await lastCall()).toBe(
            'stop sovrium-app@crm.socket sovrium-proxy@crm.service sovrium-app@crm.service'
          )
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-005: Restart the app while its proxy serves it', async () => {
          await host.setProxyActive(true)
          const before = (await host.systemctlCalls())?.length ?? 0
          const response = await request.post('/api/automations/crm-restart/webhook', { data: {} })
          expect(response.status()).toBe(200)
          expect((await host.systemctlCalls())?.slice(before)).toEqual([
            'stop sovrium-app@crm.socket sovrium-proxy@crm.service sovrium-app@crm.service',
            'start sovrium-app@crm.socket sovrium-app@crm.service',
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-006: Remove with and without purge', async () => {
          const kept = await request.post('/api/automations/keep-crm-files/webhook', { data: {} })
          expect((await kept.json()).output).toMatchObject({ slug: 'crm', removed: true })
          expect(await exists(join(host.instancesDir, 'crm', 'rev-r7'))).toBe(true)
          const purged = await request.post('/api/automations/purge-invoicing/webhook', {
            data: {},
          })
          expect((await purged.json()).output).toMatchObject({ slug: 'invoicing', removed: true })
          expect(await exists(join(host.instancesDir, 'invoicing'))).toBe(false)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-012: A repeated purge of a removed app succeeds', async () => {
          const again = await request.post('/api/automations/purge-invoicing/webhook', {
            data: {},
          })
          expect(again.status()).toBe(200)
          expect((await again.json()).output).toMatchObject({ slug: 'invoicing', removed: true })
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-011: A purge that cannot remove an entry names it and its owner, and succeeds once the entry is removable', async () => {
          const extracted = join(host.instancesDir, 'invoicing', 'restore', 'extracted')
          const blocked = join(extracted, 'invoicing.db')
          try {
            await mkdir(join(host.instancesDir, 'invoicing', 'rev-r7', 'project'), {
              recursive: true,
            })
            await mkdir(extracted, { recursive: true })
            await writeFile(blocked, 'SQLite format 3')
            await chmod(extracted, 0o555)
            const response = await request.post('/api/automations/purge-invoicing/webhook', {
              data: {},
            })
            expect(response.status()).toBe(500)
            const body = await response.json()
            expect(body.status).toBe('failed')
            const run = await (await request.get(`/api/automations/runs/${body.id}`)).json()
            expect(run.error).toContain(blocked)
            expect(run.error).toContain(`uid ${String(process.getuid?.())}`)
            expect(await lastCall()).toBe(
              'stop sovrium-app@invoicing.socket sovrium-proxy@invoicing.service sovrium-app@invoicing.service'
            )
            expect(await exists(blocked)).toBe(true)
            await chmod(extracted, 0o755)
            const again = await request.post('/api/automations/purge-invoicing/webhook', {
              data: {},
            })
            expect(again.status()).toBe(200)
            expect((await again.json()).output).toMatchObject({ slug: 'invoicing', removed: true })
            expect(await exists(join(host.instancesDir, 'invoicing'))).toBe(false)
          } finally {
            await chmod(extracted, 0o755).catch(() => undefined)
          }
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-CONTROL-007: Fail on a refused unit', async () => {
          const response = await request.post('/api/automations/restart-broken/webhook', {
            data: {},
          })
          expect(response.status()).toBe(500)
          const body = await response.json()
          const run = await (await request.get(`/api/automations/runs/${body.id}`)).json()
          expect(run.error).toContain('Access denied')
        })
      } finally {
        await host.cleanup()
      }
    }
  )
})
