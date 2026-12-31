/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { startCliWithConfigFile } from '@/specs/fixtures/cli'
import {
  BUNDLED_APP_YAML,
  CRASH_JOURNAL_LINES,
  STUB_JOURNAL_LINES,
  buildAppBundle,
  createHostStubs,
  generateSigningKey,
  startSlowBootingApp,
} from '@/specs/fixtures/host-actions'

/**
 * E2E Tests for instance/health and instance/logs
 *
 * User Story: US-AUTOMATIONS-ACTIONS-INSTANCE-HEALTH
 * Source: docs/user-stories/as-developer/automations/actions/instance.md
 *
 * The health probe reaches a REAL second Sovrium server booted on loopback —
 * the supervised app — at the port the release recorded. `journalctl` is a stub
 * that records each call and prints three canned lines
 * (`specs/fixtures/host-actions.ts`).
 *
 * `health` waits for an app that is still booting, and the journal an unhealthy probe carries
 * opens with one line saying what systemd reports about the unit, then reads the lines of the
 * unit's CURRENT run only (`_SYSTEMD_INVOCATION_ID=`) — or says that no process started since the
 * release, instead of quoting the one that ran before it.
 */

/** Apply a signed release of the CRM app listening on the requested port, then probe it. */
const applyThenProbe = {
  name: 'apply-then-probe',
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
        revision: 'r1',
        env: { PORT: '{{trigger.data.port}}' },
      },
    },
    {
      name: 'probe',
      type: 'instance' as const,
      operator: 'health' as const,
      props: { slug: 'crm' },
    },
    respondWithStepOutput('{{steps.probe}}'),
  ],
}

/**
 * Pieces of the crash journal that carry no character JSON escapes, so a raw
 * answer that contains the line in any form contains them verbatim.
 */
const CRASH_FRAGMENTS = [
  'at loadConfig (/opt/sovrium/current/app.yaml:14:9)',
  'Main process exited, code=exited, status=1/FAILURE',
] as const

/** The operator's two-second wait for a health probe, so an app that never answers is reported quickly. */
const probeWait = { SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS: '2000' }

/** The refusal every `instance/*` step meets on a host with the switch off. */
const GATE_SENTENCE =
  'instance/* is disabled; set SOVRIUM_HOST_ACTIONS=1 on a host dedicated to supervising other Sovrium apps'

/** The invocation systemd gave the CRM app's run that crashed. */
const CRASHED_INVOCATION_ID = '6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b'

/** The `systemctl show` call the journal read of an unhealthy probe makes first. */
const CRASH_SHOW_CALL =
  'show --timestamp=unix --property=ActiveState,SubState,Result,ExecMainStatus,InvocationID,ExecMainStartTimestamp sovrium-app@crm.service'

/** The summary line that opens the journal of the crashed run below. */
const CRASHED_UNIT_SUMMARY =
  'sovrium-app@crm.service is failed (sub-state failed, result exit-code, main process exit status 1)'

/**
 * What systemd reports about the CRM app after its process, started at
 * `startedAtSeconds` (unix time), exited with status 1.
 */
const crashedUnitShow = (startedAtSeconds: number): string =>
  [
    'ActiveState=failed',
    'SubState=failed',
    'Result=exit-code',
    'ExecMainStatus=1',
    `InvocationID=${CRASHED_INVOCATION_ID}`,
    `ExecMainStartTimestamp=@${String(startedAtSeconds)}`,
    '',
  ].join('\n')

/** What systemd reports about an app it has not started since the host booted. */
const NEVER_STARTED_UNIT_SHOW =
  'ActiveState=inactive\nSubState=dead\nResult=success\nExecMainStatus=0\nInvocationID=\nExecMainStartTimestamp=\n'

/** The summary line that opens the journal of {@link NEVER_STARTED_UNIT_SHOW}. */
const NEVER_STARTED_UNIT_SUMMARY =
  'sovrium-app@crm.service is inactive (sub-state dead, result success, main process exit status 0)'

/** Any summary line of the CRM app's unit, whatever its state. */
const ANY_UNIT_SUMMARY = expect.stringMatching(/^sovrium-app@crm\.service is /)

/** Unix time, in whole seconds, `offsetSeconds` from now. */
const unixSecondsFromNow = (offsetSeconds: number): number =>
  Math.floor(Date.now() / 1000) + offsetSeconds

/** A webhook that probes the CRM app and answers the probe's output. */
const probeOnly = () => ({
  name: 'probe-only',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'probe',
      type: 'instance' as const,
      operator: 'health' as const,
      props: { slug: 'crm' },
    },
    respondWithStepOutput('{{steps.probe}}'),
  ],
})

/** The part of a recorded instance step this file reads from a run detail. */
interface PublishedInstanceStep {
  readonly name: string
  readonly status: string
  readonly output?: {
    readonly slug?: string
    readonly ok?: boolean
    readonly journal?: readonly string[]
    readonly lines?: readonly string[]
  }
}

/** A loopback port nothing listens on: bound once to reserve it, then released. */
async function closedLoopbackPort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

/**
 * What `sovrium-seed@crm.service` wrote when its run was refused: the seeder's
 * own message, then systemd's lines about the one-shot unit failing.
 */
const SEED_FAILURE_LINES = [
  'Oct 10 21:04:12 fleet-01 sovrium[48211]: seed: contacts.yaml upserts on email, but table contacts has no unique field email',
  'Oct 10 21:04:12 fleet-01 systemd[1]: sovrium-seed@crm.service: Main process exited, code=exited, status=1/FAILURE',
  "Oct 10 21:04:12 fleet-01 systemd[1]: sovrium-seed@crm.service: Failed with result 'exit-code'.",
] as const

/** A webhook automation whose one step reads the CRM app's journal with `props`, answering its output. */
const readLogs = (name: string, props: Record<string, unknown>) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'recent',
      type: 'instance' as const,
      operator: 'logs' as const,
      props: { slug: 'crm', ...props },
    },
    respondWithStepOutput('{{steps.recent}}'),
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-INSTANCE-HEALTH: Health and logs', () => {
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-001: health probes the app on its recorded loopback port and reports it healthy',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const siblingDir = await mkdtemp(join(tmpdir(), 'sovrium-supervised-crm-'))
      const siblingConfig = join(siblingDir, 'app.yaml')
      await writeFile(siblingConfig, BUNDLED_APP_YAML)
      const sibling = await startCliWithConfigFile(siblingConfig)
      try {
        // GIVEN: the CRM app running on this host, on its own loopback port, and a
        // fleet agent that applies its release (recording that port) then probes it
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyThenProbe],
          },
          { env: { ...host.env({ publicKeys: cloud.publicKeysEntry }), ...probeWait } }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent applies the release and probes the app
        const response = await request.post('/api/automations/apply-then-probe/webhook', {
          data: {
            bundle: bundle.archiveBase64,
            signature: cloud.sign(bundle.manifestBytes),
            port: String(sibling.port),
          },
        })

        // THEN: the probe reached the app's health endpoint and reports it healthy
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({ slug: 'crm', ok: true, status: 200 })
        expect(body.output?.latencyMs).toBeGreaterThanOrEqual(0)
        expect(body.output?.latencyMs).toBeLessThan(2000)

        // AND: a healthy app's journal is not read, so its output carries none
        expect(body.output?.journal).toBeUndefined()
        expect(await host.journalctlCalls()).toBeUndefined()
      } finally {
        await sibling.cleanup()
        await rm(siblingDir, { recursive: true, force: true })
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-002: health of an app that does not answer is a successful step reporting it unhealthy',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a release recording a port on which nothing listens — the app crashed
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        const deadPort = await closedLoopbackPort()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyThenProbe],
          },
          { env: { ...host.env({ publicKeys: cloud.publicKeysEntry }), ...probeWait } }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent applies the release and probes the app
        const response = await request.post('/api/automations/apply-then-probe/webhook', {
          data: {
            bundle: bundle.archiveBase64,
            signature: cloud.sign(bundle.manifestBytes),
            port: String(deadPort),
          },
        })

        // THEN: the run succeeds — an unhealthy app is something the workflow
        // branches on, not a fault — and the probe says it is not healthy
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({ slug: 'crm', ok: false })

        // AND: no HTTP status was answered. `{{steps.probe}}` also carries the
        // step's own outcome under `status` (`completed`) when the action wrote
        // none, so "no HTTP status" reads as "not a number" here
        expect(typeof body.output?.status).not.toBe('number')
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-HEALTH-003: logs returns the app's last journal lines, read with a bounded, checked command line",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent that reads the CRM app's journal since this morning,
        // and one that reads it with the default bound
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'logs-since',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'recent',
                    type: 'instance',
                    operator: 'logs',
                    props: { slug: 'crm', lines: 50, since: '2026-10-08T09:00:00' },
                  },
                  respondWithStepOutput('{{steps.recent}}'),
                ],
              },
              {
                name: 'logs-default',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  { name: 'recent', type: 'instance', operator: 'logs', props: { slug: 'crm' } },
                  respondWithStepOutput('{{steps.recent}}'),
                ],
              },
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads the lines since 09:00
        const since = await request.post('/api/automations/logs-since/webhook', { data: {} })

        // THEN: the journal's lines come back, one string each, in order
        expect(since.status()).toBe(200)
        expect((await since.json()).output).toMatchObject({
          slug: 'crm',
          lines: [...STUB_JOURNAL_LINES],
        })

        // WHEN: it reads without a bound
        const byDefault = await request.post('/api/automations/logs-default/webhook', { data: {} })
        expect(byDefault.status()).toBe(200)

        // THEN: journalctl was asked for the app's unit only, never paged, bounded
        // to the requested count or to 100 by default
        expect(await host.journalctlCalls()).toEqual([
          '-u sovrium-app@crm.service --no-pager -n 50 --since=2026-10-08T09:00:00',
          '-u sovrium-app@crm.service --no-pager -n 100',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-004: asking for more than 1000 log lines is refused when the config is read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: an automation asking for 5000 journal lines at once
        // WHEN: the server reads the config
        // THEN: it refuses on the lines bound
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            {
              name: 'fleet-node',
              automations: [
                {
                  name: 'all-the-logs',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'everything',
                      type: 'instance',
                      operator: 'logs',
                      props: { slug: 'crm', lines: 5000 },
                    },
                  ],
                },
              ],
            },
            { env: host.env() }
          )
        ).rejects.toThrow(/lines/)
        expect(await host.journalctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-HEALTH-005: health of an app that does not answer carries a line saying what systemd reports about its unit, then the journal of the unit's current run only, read with a bounded command line",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a release of the CRM app whose process, started after the release
        // was applied, crashed on its configuration — nothing listens on its port,
        // systemd reports the unit failed with exit status 1, and the journal holds
        // the configuration error that killed it
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        const deadPort = await closedLoopbackPort()
        await host.setShowOutput(crashedUnitShow(unixSecondsFromNow(30)))
        await host.setJournalLines(CRASH_JOURNAL_LINES)
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyThenProbe],
          },
          { env: { ...host.env({ publicKeys: cloud.publicKeysEntry }), ...probeWait } }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent applies the release and probes the app, with no
        // `instance/logs` step in the workflow
        const response = await request.post('/api/automations/apply-then-probe/webhook', {
          data: {
            bundle: bundle.archiveBase64,
            signature: cloud.sign(bundle.manifestBytes),
            port: String(deadPort),
          },
        })

        // THEN: the probe still succeeds as a step reporting the app unhealthy…
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({ slug: 'crm', ok: false })

        // …and its journal opens with what systemd says about the unit, then the
        // crash output, so the run history says why without another step
        expect(body.output?.journal).toEqual([CRASHED_UNIT_SUMMARY, ...CRASH_JOURNAL_LINES])

        // AND: the unit was read once, by name, timestamps as unix seconds
        expect((await host.systemctlCalls())?.at(-1)).toBe(CRASH_SHOW_CALL)

        // AND: the journal was read once, for that run of the unit only — the
        // lines its process printed and the lines systemd wrote about it — never
        // paged, at most 50 lines, so nothing an older process printed is quoted
        expect(await host.journalctlCalls()).toEqual([
          `_SYSTEMD_INVOCATION_ID=${CRASHED_INVOCATION_ID} + INVOCATION_ID=${CRASHED_INVOCATION_ID} --no-pager -n 50`,
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-006: health of an app with no recorded release time reads its journal over the last five minutes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app's status file records its revision and port but no
        // release time — the shape a release recorded before that field existed
        // leaves behind — the app crashed: nothing listens on its port, and systemd
        // has no run of it to name since the host booted
        const deadPort = await closedLoopbackPort()
        await host.setShowOutput(NEVER_STARTED_UNIT_SHOW)
        await mkdir(join(host.instancesDir, 'crm'), { recursive: true })
        await writeFile(
          join(host.instancesDir, 'crm', 'status.json'),
          JSON.stringify({ revision: 'r0', port: deadPort })
        )
        await host.setJournalLines(CRASH_JOURNAL_LINES)
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'probe-only',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'probe',
                    type: 'instance',
                    operator: 'health',
                    props: { slug: 'crm' },
                  },
                  respondWithStepOutput('{{steps.probe}}'),
                ],
              },
            ],
          },
          { env: { ...host.env(), ...probeWait } }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent probes the app
        const response = await request.post('/api/automations/probe-only/webhook', { data: {} })

        // THEN: the probe reports the app unhealthy and carries the unit's state,
        // then its crash output
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({ slug: 'crm', ok: false })
        expect(body.output?.journal).toEqual([NEVER_STARTED_UNIT_SUMMARY, ...CRASH_JOURNAL_LINES])

        // AND: with no run to scope the read to and no release time to anchor on,
        // the window falls back to the last five minutes — a fixed value, never
        // one the caller supplied
        expect(await host.journalctlCalls()).toEqual([
          '-u sovrium-app@crm.service --no-pager -n 50 --since=-5min',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-007: a member who started a check by hand reads its health and logs steps without the journal lines, while an admin reads them',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app crashed on a bad configuration — nothing listens on
        // its recorded port, and its journal holds the stack trace — and a check
        // that members may start by hand: probe the app, then read its logs
        const deadPort = await closedLoopbackPort()
        await mkdir(join(host.instancesDir, 'crm'), { recursive: true })
        await writeFile(
          join(host.instancesDir, 'crm', 'status.json'),
          JSON.stringify({ revision: 'r0', port: deadPort })
        )
        await host.setJournalLines(CRASH_JOURNAL_LINES)
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'check-crm',
                trigger: { type: 'manual', requiredRole: 'member' },
                actions: [
                  {
                    name: 'probe',
                    type: 'instance',
                    operator: 'health',
                    props: { slug: 'crm' },
                  },
                  {
                    name: 'recent',
                    type: 'instance',
                    operator: 'logs',
                    props: { slug: 'crm', lines: 20 },
                  },
                ],
              },
            ],
          },
          { env: { ...host.env(), ...probeWait } }
        )
        await createAuthenticatedAdmin({
          email: 'ines@fleet.test',
          name: 'Inès Garnier',
          password: 'TestPassword123!',
        })
        await createAuthenticatedMember({
          email: 'nadia@fleet.test',
          name: 'Nadia Benali',
          password: 'TestPassword123!',
        })

        // WHEN: Nadia, a member, starts the check by hand and reads her run
        const started = await request.post('/api/automations/check-crm/trigger', { data: {} })
        expect(started.status()).toBe(200)
        const startedRaw = await started.text()
        const runId = (JSON.parse(startedRaw) as { id: string }).id
        const own = await request.get(`/api/automations/runs/${runId}`)

        // THEN: she reads both steps — the app is unhealthy and the logs were read…
        expect(own.status()).toBe(200)
        const ownRaw = await own.text()
        const ownSteps = (JSON.parse(ownRaw) as { steps: PublishedInstanceStep[] }).steps
        const ownProbe = ownSteps.find((step) => step.name === 'probe')
        const ownRecent = ownSteps.find((step) => step.name === 'recent')
        expect(ownProbe).toMatchObject({ status: 'completed', output: { slug: 'crm', ok: false } })
        expect(ownRecent?.status).toBe('completed')

        // …but neither the health journal nor the log lines, which can carry a
        // secret a crashing app printed: no crash line reaches her on any answer
        expect(ownProbe?.output?.journal).toBeUndefined()
        expect(ownRecent?.output?.lines).toBeUndefined()
        for (const line of CRASH_JOURNAL_LINES) {
          expect(ownRaw).not.toContain(line)
          expect(startedRaw).not.toContain(line)
        }

        // WHEN: Inès, an admin, reads the same run (control)
        await signIn({ email: 'ines@fleet.test', password: 'TestPassword123!' })
        const admin = await request.get(`/api/automations/runs/${runId}`)

        // THEN: she reads the journal on the health step and the lines on the logs step
        expect(admin.status()).toBe(200)
        const adminSteps = ((await admin.json()) as { steps: PublishedInstanceStep[] }).steps
        expect(adminSteps.find((step) => step.name === 'probe')?.output?.journal).toEqual([
          ANY_UNIT_SUMMARY,
          ...CRASH_JOURNAL_LINES,
        ])
        expect(adminSteps.find((step) => step.name === 'recent')?.output?.lines).toEqual([
          ...CRASH_JOURNAL_LINES,
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-008: journal text a later step copies stays admin-only, so a member who started the check reads the later step without it while an admin reads it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app crashed on a bad configuration — nothing listens on
        // its recorded port, and its journal holds the stack trace — and a check
        // members may start by hand that probes the app, then writes an alert
        // message built from the probe's journal
        const deadPort = await closedLoopbackPort()
        await mkdir(join(host.instancesDir, 'crm'), { recursive: true })
        await writeFile(
          join(host.instancesDir, 'crm', 'status.json'),
          JSON.stringify({ revision: 'r0', port: deadPort })
        )
        await host.setJournalLines(CRASH_JOURNAL_LINES)
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'check-crm-and-alert',
                trigger: { type: 'manual', requiredRole: 'member' },
                actions: [
                  {
                    name: 'probe',
                    type: 'instance',
                    operator: 'health',
                    props: { slug: 'crm' },
                  },
                  {
                    name: 'alert',
                    type: 'data',
                    operator: 'set',
                    props: { value: 'CRM is down. Last lines: {{steps.probe.journal}}' },
                  },
                ],
              },
            ],
          },
          { env: { ...host.env(), ...probeWait } }
        )
        await createAuthenticatedAdmin({
          email: 'ines@fleet.test',
          name: 'Inès Garnier',
          password: 'TestPassword123!',
        })
        await createAuthenticatedMember({
          email: 'nadia@fleet.test',
          name: 'Nadia Benali',
          password: 'TestPassword123!',
        })

        // WHEN: Nadia, a member, starts the check by hand and reads her run
        const started = await request.post('/api/automations/check-crm-and-alert/trigger', {
          data: {},
        })
        expect(started.status()).toBe(200)
        const startedRaw = await started.text()
        const runId = (JSON.parse(startedRaw) as { id: string }).id
        const own = await request.get(`/api/automations/runs/${runId}`)

        // THEN: she reads both steps — the app is unhealthy and the alert step ran…
        expect(own.status()).toBe(200)
        const ownRaw = await own.text()
        const ownSteps = (JSON.parse(ownRaw) as { steps: PublishedInstanceStep[] }).steps
        expect(ownSteps.find((step) => step.name === 'probe')).toMatchObject({
          status: 'completed',
          output: { slug: 'crm', ok: false },
        })
        expect(ownSteps.find((step) => step.name === 'alert')?.status).toBe('completed')

        // …but no crash line reaches her, neither in the alert step that copied
        // the journal nor in the run's answer: the copy is as admin-only as the
        // journal it came from
        for (const fragment of CRASH_FRAGMENTS) {
          expect(ownRaw).not.toContain(fragment)
          expect(startedRaw).not.toContain(fragment)
        }

        // WHEN: Inès, an admin, reads the same run (control)
        await signIn({ email: 'ines@fleet.test', password: 'TestPassword123!' })
        const admin = await request.get(`/api/automations/runs/${runId}`)

        // THEN: she reads the crash lines in the alert step's output — the copy
        // happened, so the member's answers above are not empty by accident
        expect(admin.status()).toBe(200)
        const adminSteps = (
          (await admin.json()) as {
            steps: { readonly name: string; readonly output?: { readonly value?: unknown } }[]
          }
        ).steps
        const alertText = String(adminSteps.find((step) => step.name === 'alert')?.output?.value)
        expect(alertText).toContain('CRM is down. Last lines:')
        for (const fragment of CRASH_FRAGMENTS) {
          expect(alertText).toContain(fragment)
        }
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-009: health of an app still booting waits for it, up to the probe wait the operator sets, and reports it healthy once it answers',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      let app: Awaited<ReturnType<typeof startSlowBootingApp>> | undefined
      try {
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [probeOnly()],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // GIVEN: the CRM app just restarted onto a release: its port refuses
        // connections for its first 2.5 seconds, while it boots, then answers
        app = await startSlowBootingApp(2500)
        await mkdir(join(host.instancesDir, 'crm'), { recursive: true })
        await writeFile(
          join(host.instancesDir, 'crm', 'status.json'),
          JSON.stringify({ revision: 'r1', appliedAt: new Date().toISOString(), port: app.port })
        )

        // WHEN: the agent probes it with a ten-second budget
        const response = await request.post('/api/automations/probe-only/webhook', { data: {} })

        // THEN: the probe kept asking until the app answered, and reports it healthy —
        // a refused connection while it boots is not the answer
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({ slug: 'crm', ok: true, status: 200 })

        // AND: the latency is the whole wait, from the first attempt to the answer
        expect(body.output?.latencyMs).toBeGreaterThanOrEqual(1000)
        expect(body.output?.latencyMs).toBeLessThan(10_000)

        // AND: a healthy app is never asked about, and its journal never read
        expect(body.output?.journal).toBeUndefined()
        expect(await host.systemctlCalls()).toBeUndefined()
        expect(await host.journalctlCalls()).toBeUndefined()
      } finally {
        await app?.stop()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-010: health of an app whose process has not started since its release says so, instead of quoting the process that ran before it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a release of the CRM app applied while the host never started a
        // new process for it — its unit is stopped, and the last run systemd knows
        // started an hour ago, before the release; the journal of that old run
        // ends with its orderly shutdown
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        const deadPort = await closedLoopbackPort()
        await host.setShowOutput(
          [
            'ActiveState=inactive',
            'SubState=dead',
            'Result=success',
            'ExecMainStatus=0',
            `InvocationID=${CRASHED_INVOCATION_ID}`,
            `ExecMainStartTimestamp=@${String(unixSecondsFromNow(-3600))}`,
            '',
          ].join('\n')
        )
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyThenProbe],
          },
          { env: { ...host.env({ publicKeys: cloud.publicKeysEntry }), ...probeWait } }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent applies the release and probes the app
        const response = await request.post('/api/automations/apply-then-probe/webhook', {
          data: {
            bundle: bundle.archiveBase64,
            signature: cloud.sign(bundle.manifestBytes),
            port: String(deadPort),
          },
        })

        // THEN: the probe reports the app unhealthy, and its journal says what
        // systemd reports and that nothing ran since the release — the time
        // `apply` recorded — rather than the old process's last words
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({ slug: 'crm', ok: false })
        const status = JSON.parse(
          await readFile(join(host.instancesDir, 'crm', 'status.json'), 'utf8')
        ) as { readonly appliedAt: string }
        expect(body.output?.journal).toEqual([
          'sovrium-app@crm.service is inactive (sub-state dead, result success, main process exit status 0)',
          `no process of sovrium-app@crm.service has started since ${status.appliedAt}`,
        ])

        // AND: the journal was not read at all: every line in it predates the release
        expect(await host.journalctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-011: health of an app with no run systemd can name reads its journal since its last release',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a release of the CRM app on a host that rebooted since, where
        // systemd has not started the app — it names no run — and the journal
        // holds the crash from before the reboot
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        const deadPort = await closedLoopbackPort()
        await host.setShowOutput(NEVER_STARTED_UNIT_SHOW)
        await host.setJournalLines(CRASH_JOURNAL_LINES)
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyThenProbe],
          },
          { env: { ...host.env({ publicKeys: cloud.publicKeysEntry }), ...probeWait } }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent applies the release and probes the app
        const response = await request.post('/api/automations/apply-then-probe/webhook', {
          data: {
            bundle: bundle.archiveBase64,
            signature: cloud.sign(bundle.manifestBytes),
            port: String(deadPort),
          },
        })

        // THEN: the journal opens with the unit's state, then its lines since the release
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({ slug: 'crm', ok: false })
        expect(body.output?.journal).toEqual([NEVER_STARTED_UNIT_SUMMARY, ...CRASH_JOURNAL_LINES])

        // AND: with no run to scope to, the read is the app's unit since the time `apply`
        // recorded, with the same bound
        const status = JSON.parse(
          await readFile(join(host.instancesDir, 'crm', 'status.json'), 'utf8')
        ) as { readonly appliedAt: string }
        expect(status.appliedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/)
        expect(await host.journalctlCalls()).toEqual([
          `-u sovrium-app@crm.service --no-pager -n 50 --since=${status.appliedAt}`,
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-HEALTH-012: logs reads the app's unit when no unit is named and when unit is app, so an existing step is unchanged",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent with two journal reads of the CRM app — one written
        // before units could be named, one naming the app's unit explicitly
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              readLogs('logs-unnamed', { lines: 30 }),
              readLogs('logs-app', { unit: 'app', lines: 30 }),
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent runs both reads
        const unnamed = await request.post('/api/automations/logs-unnamed/webhook', { data: {} })
        const named = await request.post('/api/automations/logs-app/webhook', { data: {} })

        // THEN: both answer the same output shape, the journal's lines in order
        expect(unnamed.status()).toBe(200)
        expect(named.status()).toBe(200)
        expect((await unnamed.json()).output).toMatchObject({
          slug: 'crm',
          lines: [...STUB_JOURNAL_LINES],
        })
        expect((await named.json()).output).toMatchObject({
          slug: 'crm',
          lines: [...STUB_JOURNAL_LINES],
        })

        // AND: both read the app's own unit, with the same command line
        expect(await host.journalctlCalls()).toEqual([
          '-u sovrium-app@crm.service --no-pager -n 30',
          '-u sovrium-app@crm.service --no-pager -n 30',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-HEALTH-013: logs with unit seed reads the seed unit's journal, with the same lines bound and since window",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a seed run of the CRM app that the seeder refused, and a fleet agent
        // that reports it with the seed unit's last 20 lines since the run started
        await host.setJournalLines(SEED_FAILURE_LINES)
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              readLogs('seed-journal', { unit: 'seed', lines: 20, since: '2026-10-10T21:04:00' }),
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads the journal of the failed seed run
        const response = await request.post('/api/automations/seed-journal/webhook', { data: {} })

        // THEN: the seeder's refusal comes back, in the same output shape as the app's
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({
          slug: 'crm',
          lines: [...SEED_FAILURE_LINES],
        })

        // AND: journalctl was asked for the seed unit — never the app's — bounded and
        // windowed exactly as an app read is
        expect(await host.journalctlCalls()).toEqual([
          '-u sovrium-seed@crm.service --no-pager -n 20 --since=2026-10-10T21:04:00',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-HEALTH-014: logs with unit backup, restore or proxy reads that unit's journal",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent that reads the journal of the CRM app's backup run,
        // its restore run and its idle-exit proxy
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              readLogs('backup-journal', { unit: 'backup', lines: 40 }),
              readLogs('restore-journal', { unit: 'restore' }),
              readLogs('proxy-journal', { unit: 'proxy', lines: 10 }),
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads each of them in turn
        for (const name of ['backup-journal', 'restore-journal', 'proxy-journal']) {
          const response = await request.post(`/api/automations/${name}/webhook`, { data: {} })
          // THEN: each read answers the unit's lines
          expect(response.status()).toBe(200)
          expect((await response.json()).output).toMatchObject({
            slug: 'crm',
            lines: [...STUB_JOURNAL_LINES],
          })
        }

        // AND: each read named its own unit, with its own bound or the default of 100
        expect(await host.journalctlCalls()).toEqual([
          '-u sovrium-backup@crm.service --no-pager -n 40',
          '-u sovrium-restore@crm.service --no-pager -n 100',
          '-u sovrium-proxy@crm.service --no-pager -n 10',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-015: a unit that is not one of the five words, a unit name or a template included, is refused when the config is read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: three agents each naming a unit the step must not read — a word
        // that is not one of the five, another app's unit by name, and a template
        // WHEN: the server reads each config
        // THEN: it refuses each, listing the five words the unit accepts
        // Startup rejection IS the readback
        for (const unit of ['socket', 'sovrium-app@billing.service', '{{trigger.data.unit}}']) {
          await expect(
            startServerWithSchema(
              { name: 'fleet-node', automations: [readLogs('read-unit', { unit })] },
              { env: host.env() }
            )
          ).rejects.toThrow(/"app" \| "seed" \| "backup" \| "restore" \| "proxy"/)
        }

        // AND: no journal was read
        expect(await host.journalctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-HEALTH-016: with the host switch off, an app reading the seed unit's logs does not boot, refused by the gate",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: an app that reads the seed unit's journal, on a host with the switch off
        // WHEN: the server starts
        // THEN: it refuses with the gate sentence — the step is a valid one, so the
        // refusal is the switch's and names nothing about the unit
        // Startup rejection IS the readback
        const refusal = await startServerWithSchema(
          { name: 'fleet-node', automations: [readLogs('seed-journal', { unit: 'seed' })] },
          { env: host.env({ hostActions: false }) }
        ).then(
          () => undefined,
          (error: unknown) => String(error)
        )
        expect(refusal).toContain(GATE_SENTENCE)
        expect(refusal).not.toMatch(/Unknown property|"unit"/)

        // AND: no journal was read
        expect(await host.journalctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-017: the operator bounds how long a health probe waits with SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS, and a value outside 100 to 60000 refuses the boot naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const fleetNode = {
        name: 'fleet-node',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        automations: [
          {
            name: 'probe-crm',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'probe',
                type: 'instance' as const,
                operator: 'health' as const,
                props: { slug: 'crm' },
              },
              respondWithStepOutput('{{steps.probe}}'),
            ],
          },
        ],
      }
      try {
        // GIVEN: a fleet node whose operator gives a health probe 1.5 seconds, and a
        // CRM app whose recorded port nothing answers on
        await startServerWithSchema(fleetNode, {
          env: { ...host.env(), SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS: '1500' },
        })
        await createAuthenticatedAdmin()
        const deadPort = await closedLoopbackPort()
        await mkdir(join(host.instancesDir, 'crm'), { recursive: true })
        await writeFile(
          join(host.instancesDir, 'crm', 'status.json'),
          JSON.stringify({ revision: 'r1', appliedAt: new Date().toISOString(), port: deadPort })
        )

        // WHEN: the agent probes it
        const response = await request.post('/api/automations/probe-crm/webhook', {
          data: {},
          timeout: 30_000,
        })

        // THEN: the app is reported unhealthy after the operator's 1.5 seconds,
        // not after the ten-second default
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({ slug: 'crm', ok: false })
        expect(body.output?.latencyMs).toBeGreaterThanOrEqual(1000)
        expect(body.output?.latencyMs).toBeLessThan(4000)

        // AND: a value outside 100 to 60000 refuses the boot, naming the variable
        for (const value of ['50', '120000', 'ten seconds']) {
          await expect(
            startServerWithSchema(fleetNode, {
              env: { ...host.env(), SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS: value },
            }),
            value
          ).rejects.toThrow(/SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS/)
        }
      } finally {
        await host.cleanup()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 17 @spec tests - covers: healthy probe, a probe waiting for a booting app,
  // the operator's probe wait and its refused values,
  // unhealthy probe + its unit summary and current-run journal, no process since the release,
  // logs, lines bound, journal window fallbacks, journal lines shown to an admin only,
  // logs of the unit a step names (app, seed, backup, restore, proxy) and its refusals
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HEALTH-REGRESSION: fleet agent can probe a supervised app and read its logs',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      const host = await createHostStubs()
      const siblingDir = await mkdtemp(join(tmpdir(), 'sovrium-supervised-crm-'))
      const siblingConfig = join(siblingDir, 'app.yaml')
      await writeFile(siblingConfig, BUNDLED_APP_YAML)
      const sibling = await startCliWithConfigFile(siblingConfig)
      try {
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        const probeRelease = {
          ...applyThenProbe,
          actions: applyThenProbe.actions.map((action) =>
            action.name === 'release' && 'revision' in action.props
              ? { ...action, props: { ...action.props, revision: '{{trigger.data.revision}}' } }
              : action
          ),
        }

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-004: Refuse more than 1000 log lines', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'fleet-node',
                automations: [
                  {
                    name: 'all-the-logs',
                    trigger: { type: 'webhook', method: 'POST' },
                    actions: [
                      {
                        name: 'everything',
                        type: 'instance',
                        operator: 'logs',
                        props: { slug: 'crm', lines: 5000 },
                      },
                    ],
                  },
                ],
              },
              { env: host.env() }
            )
          ).rejects.toThrow(/lines/)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-015: Refuse a unit that is not one of the five words', async () => {
          for (const unit of ['socket', 'sovrium-app@billing.service', '{{trigger.data.unit}}']) {
            await expect(
              startServerWithSchema(
                { name: 'fleet-node', automations: [readLogs('read-unit', { unit })] },
                { env: host.env() }
              )
            ).rejects.toThrow(/"app" \| "seed" \| "backup" \| "restore" \| "proxy"/)
          }
        })

        await test.step("APP-AUTOMATION-ACTION-INSTANCE-HEALTH-016: Refuse the seed unit's logs with the switch off", async () => {
          const refusal = await startServerWithSchema(
            { name: 'fleet-node', automations: [readLogs('seed-journal', { unit: 'seed' })] },
            { env: host.env({ hostActions: false }) }
          ).then(
            () => undefined,
            (error: unknown) => String(error)
          )
          expect(refusal).toContain(GATE_SENTENCE)
          expect(refusal).not.toMatch(/Unknown property|"unit"/)
          // Neither refused boot read any journal
          expect(await host.journalctlCalls()).toBeUndefined()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-017: Refuse a probe wait outside 100 to 60000', async () => {
          for (const value of ['50', '120000', 'ten seconds']) {
            await expect(
              startServerWithSchema(
                { name: 'fleet-node', automations: [probeOnly()] },
                { env: { ...host.env(), SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS: value } }
              ),
              value
            ).rejects.toThrow(/SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS/)
          }
        })

        await test.step('Setup: Start a fleet agent that applies, probes and reads logs', async () => {
          await startServerWithSchema(
            {
              name: 'fleet-node',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                probeRelease,
                readLogs('logs-app', { unit: 'app', lines: 30 }),
                readLogs('seed-journal', { unit: 'seed', lines: 20, since: '2026-10-10T21:04:00' }),
                readLogs('backup-journal', { unit: 'backup', lines: 40 }),
                readLogs('restore-journal', { unit: 'restore' }),
                readLogs('proxy-journal', { unit: 'proxy', lines: 10 }),
                {
                  name: 'logs-since',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'recent',
                      type: 'instance',
                      operator: 'logs',
                      props: { slug: 'crm', lines: 50, since: '2026-10-08T09:00:00' },
                    },
                    respondWithStepOutput('{{steps.recent}}'),
                  ],
                },
                {
                  name: 'probe-only',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'probe',
                      type: 'instance',
                      operator: 'health',
                      props: { slug: 'crm' },
                    },
                    respondWithStepOutput('{{steps.probe}}'),
                  ],
                },
                {
                  name: 'check-crm',
                  trigger: { type: 'manual', requiredRole: 'member' },
                  actions: [
                    {
                      name: 'probe',
                      type: 'instance',
                      operator: 'health',
                      props: { slug: 'crm' },
                    },
                    {
                      name: 'recent',
                      type: 'instance',
                      operator: 'logs',
                      props: { slug: 'crm', lines: 20 },
                    },
                  ],
                },
                {
                  name: 'check-crm-and-alert',
                  trigger: { type: 'manual', requiredRole: 'member' },
                  actions: [
                    {
                      name: 'probe',
                      type: 'instance',
                      operator: 'health',
                      props: { slug: 'crm' },
                    },
                    {
                      name: 'alert',
                      type: 'data',
                      operator: 'set',
                      props: { value: 'CRM is down. Last lines: {{steps.probe.journal}}' },
                    },
                  ],
                },
              ],
            },
            { env: { ...host.env({ publicKeys: cloud.publicKeysEntry }), ...probeWait } }
          )
          await createAuthenticatedAdmin({
            email: 'ines@fleet.test',
            name: 'Inès Garnier',
            password: 'TestPassword123!',
          })
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-001: Probe a healthy app on loopback', async () => {
          const response = await request.post('/api/automations/apply-then-probe/webhook', {
            data: {
              bundle: bundle.archiveBase64,
              signature: cloud.sign(bundle.manifestBytes),
              port: String(sibling.port),
              revision: 'r1',
            },
          })
          expect((await response.json()).output).toMatchObject({ ok: true, status: 200 })
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-002: Report an app that does not answer', async () => {
          const response = await request.post('/api/automations/apply-then-probe/webhook', {
            data: {
              bundle: bundle.archiveBase64,
              signature: cloud.sign(bundle.manifestBytes),
              port: String(await closedLoopbackPort()),
              revision: 'r2',
            },
          })
          expect(response.status()).toBe(200)
          expect((await response.json()).output).toMatchObject({ ok: false })
        })

        await test.step("APP-AUTOMATION-ACTION-INSTANCE-HEALTH-005: Carry the unit's state and its current run's journal", async () => {
          await host.setShowOutput(crashedUnitShow(unixSecondsFromNow(30)))
          await host.setJournalLines(CRASH_JOURNAL_LINES)
          const response = await request.post('/api/automations/apply-then-probe/webhook', {
            data: {
              bundle: bundle.archiveBase64,
              signature: cloud.sign(bundle.manifestBytes),
              port: String(await closedLoopbackPort()),
              revision: 'r3',
            },
          })
          const output = (await response.json()).output
          expect(output).toMatchObject({ slug: 'crm', ok: false })
          expect(output?.journal).toEqual([CRASHED_UNIT_SUMMARY, ...CRASH_JOURNAL_LINES])
          expect((await host.systemctlCalls())?.at(-1)).toBe(CRASH_SHOW_CALL)
          expect((await host.journalctlCalls())?.at(-1)).toBe(
            `_SYSTEMD_INVOCATION_ID=${CRASHED_INVOCATION_ID} + INVOCATION_ID=${CRASHED_INVOCATION_ID} --no-pager -n 50`
          )
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-010: Say no process started since the release', async () => {
          await host.setShowOutput(
            `ActiveState=inactive\nSubState=dead\nResult=success\nExecMainStatus=0\nInvocationID=${CRASHED_INVOCATION_ID}\nExecMainStartTimestamp=@${String(unixSecondsFromNow(-3600))}\n`
          )
          const before = (await host.journalctlCalls())?.length ?? 0
          const response = await request.post('/api/automations/apply-then-probe/webhook', {
            data: {
              bundle: bundle.archiveBase64,
              signature: cloud.sign(bundle.manifestBytes),
              port: String(await closedLoopbackPort()),
              revision: 'r4',
            },
          })
          const status = JSON.parse(
            await readFile(join(host.instancesDir, 'crm', 'status.json'), 'utf8')
          ) as { readonly appliedAt: string }
          expect((await response.json()).output?.journal).toEqual([
            'sovrium-app@crm.service is inactive (sub-state dead, result success, main process exit status 0)',
            `no process of sovrium-app@crm.service has started since ${status.appliedAt}`,
          ])
          expect((await host.journalctlCalls())?.length ?? 0).toBe(before)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-011: Read since the release when no run is named', async () => {
          await host.setShowOutput(NEVER_STARTED_UNIT_SHOW)
          const response = await request.post('/api/automations/apply-then-probe/webhook', {
            data: {
              bundle: bundle.archiveBase64,
              signature: cloud.sign(bundle.manifestBytes),
              port: String(await closedLoopbackPort()),
              revision: 'r5',
            },
          })
          expect((await response.json()).output?.journal).toEqual([
            NEVER_STARTED_UNIT_SUMMARY,
            ...CRASH_JOURNAL_LINES,
          ])
          const status = JSON.parse(
            await readFile(join(host.instancesDir, 'crm', 'status.json'), 'utf8')
          ) as { readonly appliedAt: string }
          expect((await host.journalctlCalls())?.at(-1)).toBe(
            `-u sovrium-app@crm.service --no-pager -n 50 --since=${status.appliedAt}`
          )
          await host.setJournalLines(STUB_JOURNAL_LINES)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-003: Read the last journal lines', async () => {
          const response = await request.post('/api/automations/logs-since/webhook', { data: {} })
          expect((await response.json()).output).toMatchObject({
            slug: 'crm',
            lines: [...STUB_JOURNAL_LINES],
          })
          // The unhealthy probe above may read the journal too (-005), so this
          // step asserts its own call, not the whole list
          expect(await host.journalctlCalls()).toContain(
            '-u sovrium-app@crm.service --no-pager -n 50 --since=2026-10-08T09:00:00'
          )
        })

        await test.step("APP-AUTOMATION-ACTION-INSTANCE-HEALTH-012: Read the app's unit when unit is app", async () => {
          const response = await request.post('/api/automations/logs-app/webhook', { data: {} })
          expect((await response.json()).output).toMatchObject({
            slug: 'crm',
            lines: [...STUB_JOURNAL_LINES],
          })
          expect((await host.journalctlCalls())?.at(-1)).toBe(
            '-u sovrium-app@crm.service --no-pager -n 30'
          )
        })

        await test.step("APP-AUTOMATION-ACTION-INSTANCE-HEALTH-013: Read the seed unit's journal", async () => {
          await host.setJournalLines(SEED_FAILURE_LINES)
          const response = await request.post('/api/automations/seed-journal/webhook', { data: {} })
          expect((await response.json()).output).toMatchObject({
            slug: 'crm',
            lines: [...SEED_FAILURE_LINES],
          })
          expect((await host.journalctlCalls())?.at(-1)).toBe(
            '-u sovrium-seed@crm.service --no-pager -n 20 --since=2026-10-10T21:04:00'
          )
          await host.setJournalLines(STUB_JOURNAL_LINES)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-014: Read the backup, restore and proxy units', async () => {
          for (const name of ['backup-journal', 'restore-journal', 'proxy-journal']) {
            const response = await request.post(`/api/automations/${name}/webhook`, { data: {} })
            expect((await response.json()).output).toMatchObject({
              slug: 'crm',
              lines: [...STUB_JOURNAL_LINES],
            })
          }
          expect((await host.journalctlCalls())?.slice(-3)).toEqual([
            '-u sovrium-backup@crm.service --no-pager -n 40',
            '-u sovrium-restore@crm.service --no-pager -n 100',
            '-u sovrium-proxy@crm.service --no-pager -n 10',
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-006: Fall back to five minutes with no release time', async () => {
          await writeFile(
            join(host.instancesDir, 'crm', 'status.json'),
            JSON.stringify({ revision: 'r0', port: await closedLoopbackPort() })
          )
          const response = await request.post('/api/automations/probe-only/webhook', { data: {} })
          expect((await response.json()).output).toMatchObject({
            slug: 'crm',
            ok: false,
            journal: [NEVER_STARTED_UNIT_SUMMARY, ...STUB_JOURNAL_LINES],
          })
          expect((await host.journalctlCalls())?.at(-1)).toBe(
            '-u sovrium-app@crm.service --no-pager -n 50 --since=-5min'
          )
        })

        await test.step("APP-AUTOMATION-ACTION-INSTANCE-HEALTH-017: Wait the operator's time, not the default", async () => {
          await writeFile(
            join(host.instancesDir, 'crm', 'status.json'),
            JSON.stringify({
              revision: 'r1',
              appliedAt: new Date().toISOString(),
              port: await closedLoopbackPort(),
            })
          )
          const response = await request.post('/api/automations/probe-only/webhook', {
            data: {},
            timeout: 30_000,
          })
          const output = (await response.json()).output
          expect(output).toMatchObject({ slug: 'crm', ok: false })
          expect(output?.latencyMs).toBeGreaterThanOrEqual(1000)
          expect(output?.latencyMs).toBeLessThan(4000)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-009: Wait for an app still booting', async () => {
          const booting = await startSlowBootingApp(1000)
          try {
            await writeFile(
              join(host.instancesDir, 'crm', 'status.json'),
              JSON.stringify({
                revision: 'r6',
                appliedAt: new Date().toISOString(),
                port: booting.port,
              })
            )
            const response = await request.post('/api/automations/probe-only/webhook', {
              data: {},
            })
            expect((await response.json()).output).toMatchObject({ ok: true, status: 200 })
          } finally {
            await booting.stop()
          }
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-007: Show the journal lines to an admin only', async () => {
          await writeFile(
            join(host.instancesDir, 'crm', 'status.json'),
            JSON.stringify({ revision: 'r0', port: await closedLoopbackPort() })
          )
          await host.setJournalLines(CRASH_JOURNAL_LINES)
          await createAuthenticatedMember({
            email: 'nadia@fleet.test',
            name: 'Nadia Benali',
            password: 'TestPassword123!',
          })
          const started = await request.post('/api/automations/check-crm/trigger', { data: {} })
          expect(started.status()).toBe(200)
          const startedRaw = await started.text()
          const runId = (JSON.parse(startedRaw) as { id: string }).id
          const own = await request.get(`/api/automations/runs/${runId}`)
          expect(own.status()).toBe(200)
          const ownRaw = await own.text()
          const ownSteps = (JSON.parse(ownRaw) as { steps: PublishedInstanceStep[] }).steps
          expect(ownSteps.find((step) => step.name === 'probe')).toMatchObject({
            status: 'completed',
            output: { slug: 'crm', ok: false },
          })
          expect(ownSteps.find((step) => step.name === 'probe')?.output?.journal).toBeUndefined()
          expect(ownSteps.find((step) => step.name === 'recent')?.output?.lines).toBeUndefined()
          for (const line of CRASH_JOURNAL_LINES) {
            expect(ownRaw).not.toContain(line)
            expect(startedRaw).not.toContain(line)
          }

          await signIn({ email: 'ines@fleet.test', password: 'TestPassword123!' })
          const admin = await request.get(`/api/automations/runs/${runId}`)
          const adminSteps = ((await admin.json()) as { steps: PublishedInstanceStep[] }).steps
          expect(adminSteps.find((step) => step.name === 'probe')?.output?.journal).toEqual([
            ANY_UNIT_SUMMARY,
            ...CRASH_JOURNAL_LINES,
          ])
          expect(adminSteps.find((step) => step.name === 'recent')?.output?.lines).toEqual([
            ...CRASH_JOURNAL_LINES,
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HEALTH-008: Keep journal text a later step copies admin-only', async () => {
          await signIn({ email: 'nadia@fleet.test', password: 'TestPassword123!' })
          const started = await request.post('/api/automations/check-crm-and-alert/trigger', {
            data: {},
          })
          expect(started.status()).toBe(200)
          const startedRaw = await started.text()
          const runId = (JSON.parse(startedRaw) as { id: string }).id
          const ownRaw = await (await request.get(`/api/automations/runs/${runId}`)).text()
          for (const fragment of CRASH_FRAGMENTS) {
            expect(ownRaw).not.toContain(fragment)
            expect(startedRaw).not.toContain(fragment)
          }

          await signIn({ email: 'ines@fleet.test', password: 'TestPassword123!' })
          const adminRaw = await (await request.get(`/api/automations/runs/${runId}`)).text()
          for (const fragment of CRASH_FRAGMENTS) {
            expect(adminRaw).toContain(fragment)
          }
        })
      } finally {
        await sibling.cleanup()
        await rm(siblingDir, { recursive: true, force: true })
        await host.cleanup()
      }
    }
  )
})
