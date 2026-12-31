/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, readFile, statfs } from 'node:fs/promises'
import { availableParallelism, hostname, platform, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { createHostStubs } from '@/specs/fixtures/host-actions'

/**
 * E2E Tests for instance/hostResources
 *
 * User Story: US-AUTOMATIONS-ACTIONS-INSTANCE-HOST
 * Source: docs/user-stories/as-developer/automations/actions/instance.md
 *
 * The figures are checked against an oracle this file computes itself, on the
 * same machine and in the same cgroup as the server: `statfs` of the
 * directory, and on Linux the cgroup v2 limits on the process's own path.
 */

test.use({ serverMode: 'inprocess' })

/** The refusal every `instance/*` step meets on a host with the switch off. */
const GATE_SENTENCE =
  'instance/* is disabled; set SOVRIUM_HOST_ACTIONS=1 on a host dedicated to supervising other Sovrium apps'

/** One gibibyte: how far free space may move between the step's read and the oracle's. */
const GIB = 1024 * 1024 * 1024

interface DiskFigures {
  readonly totalBytes: number
  readonly freeBytes: number
  readonly usedBytes: number
  readonly usedPercent: number
}

interface HostReport {
  readonly measuredAt: string
  readonly disks: {
    readonly data: DiskFigures | null
    readonly instances: DiskFigures | null
    readonly engines: DiskFigures | null
  }
  readonly memory: {
    readonly scope: 'cgroup' | 'machine'
    readonly totalBytes: number
    readonly availableBytes: number
    readonly usedBytes: number
    readonly usedPercent: number
  } | null
  readonly cpus: { readonly scope: 'cgroup' | 'machine'; readonly count: number } | null
  readonly unmeasured: readonly { readonly figure: string; readonly reason: string }[]
}

/** The step as a run detail publishes it. */
interface PublishedStep {
  readonly name: string
  readonly status: string
  readonly output?: Partial<HostReport>
}

/** A fleet agent's report: read the machine, answer what was read. */
const hostReport = {
  name: 'host-report',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'host',
      type: 'instance' as const,
      operator: 'hostResources' as const,
      props: {},
    },
    respondWithStepOutput('{{steps.host}}'),
  ],
}

/** What `df` would report for the filesystem holding `dir`, from one `statfs`. */
async function diskOracle(dir: string): Promise<{ totalBytes: number; freeBytes: number }> {
  const fs = await statfs(dir)
  return { totalBytes: fs.blocks * fs.bsize, freeBytes: fs.bavail * fs.bsize }
}

/** The process's cgroup v2 directories, from its own leaf up to the root. */
async function cgroupPath(): Promise<readonly string[]> {
  const line = (await readFile('/proc/self/cgroup', 'utf8'))
    .split('\n')
    .find((entry) => entry.startsWith('0::'))
  if (line === undefined) return []
  const parts = line.slice(3).split('/').filter(Boolean)
  return parts
    .map((_, index) => join('/sys/fs/cgroup', ...parts.slice(0, parts.length - index)))
    .concat('/sys/fs/cgroup')
}

/** One cgroup file's text, or undefined when this cgroup has none. */
async function cgroupFile(dir: string, file: string): Promise<string | undefined> {
  return readFile(join(dir, file), 'utf8').then(
    (text) => text.trim(),
    () => undefined
  )
}

/**
 * The memory total and CPU count this process may use, and whose limit each
 * is: the smallest numeric cgroup v2 limit on its path when it is below the
 * machine's figure, the machine's otherwise (and on every platform but Linux).
 */
async function instanceLimitsOracle(): Promise<{
  memory: { scope: 'cgroup' | 'machine'; totalBytes: number }
  cpus: { scope: 'cgroup' | 'machine'; count: number }
}> {
  const machineCpus = availableParallelism()
  if (platform() !== 'linux') {
    return {
      memory: { scope: 'machine', totalBytes: totalmem() },
      cpus: { scope: 'machine', count: machineCpus },
    }
  }
  const memInfo = await readFile('/proc/meminfo', 'utf8')
  const machineMemory = Number(/^MemTotal:\s+(\d+) kB/m.exec(memInfo)?.[1] ?? '0') * 1024
  const dirs = await cgroupPath()
  const memoryLimits: number[] = []
  const cpuLimits: number[] = []
  for (const dir of dirs) {
    const memoryMax = await cgroupFile(dir, 'memory.max')
    if (memoryMax !== undefined && /^\d+$/.test(memoryMax)) memoryLimits.push(Number(memoryMax))
    const cpuMax = await cgroupFile(dir, 'cpu.max')
    const [quota, period] = cpuMax?.split(' ') ?? []
    if (quota !== undefined && /^\d+$/.test(quota) && period !== undefined) {
      cpuLimits.push(Number(quota) / Number(period))
    }
  }
  const memoryLimit = Math.min(...memoryLimits)
  const cpuLimit = Math.min(...cpuLimits)
  return {
    memory:
      memoryLimit < machineMemory
        ? { scope: 'cgroup', totalBytes: memoryLimit }
        : { scope: 'machine', totalBytes: machineMemory },
    cpus:
      cpuLimit < machineCpus
        ? { scope: 'cgroup', count: cpuLimit }
        : { scope: 'machine', count: machineCpus },
  }
}

/** A disk's figures agree with each other the way `df` makes them agree. */
function expectConsistentDisk(disk: DiskFigures | null | undefined): asserts disk is DiskFigures {
  expect(disk).toEqual({
    totalBytes: expect.any(Number),
    freeBytes: expect.any(Number),
    usedBytes: expect.any(Number),
    usedPercent: expect.any(Number),
  })
  if (disk === null || disk === undefined) return
  expect(disk.freeBytes).toBeGreaterThanOrEqual(0)
  expect(disk.usedBytes).toBeGreaterThanOrEqual(0)
  expect(disk.usedBytes + disk.freeBytes).toBeLessThanOrEqual(disk.totalBytes)
  expect(disk.usedPercent).toBeGreaterThanOrEqual(0)
  expect(disk.usedPercent).toBeLessThanOrEqual(100)
  expect(disk.usedPercent).toBeCloseTo(
    (disk.usedBytes / (disk.usedBytes + disk.freeBytes)) * 100,
    1
  )
}

test.describe('US-AUTOMATIONS-ACTIONS-INSTANCE-HOST: Host resources', () => {
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-001: with the host switch off, an app declaring a host resources step does not boot, refused with the gate sentence',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent that reads the machine's figures, on a host with the switch off
        // WHEN: the server starts
        // THEN: it refuses with the gate sentence, naming the step, and nothing else
        // Startup rejection IS the readback
        const refusal = await startServerWithSchema(
          { name: 'fleet-node', automations: [hostReport] },
          { env: host.env({ hostActions: false }), mode: 'spawn' }
        ).then(
          () => undefined,
          (error: unknown) => String(error)
        )
        expect(refusal).toContain(GATE_SENTENCE)
        expect(refusal).toContain("step 'host' is instance/hostResources")
        expect(refusal).not.toMatch(/Unknown property|Expected "/)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-002: with the host switch off, a host resources read called from code is refused with the gate sentence',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: an app with no instance step, so the boot has nothing to refuse,
        // whose code step reaches the family through context.actions; switch off
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'read-host-from-code',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'reachHost',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: `async function execute(context: CodeContext) {
                        try {
                          const figures = await context.actions.instance.hostResources({})
                          return { refused: false, error: '', figures: JSON.stringify(figures) }
                        } catch (error) {
                          return { refused: true, error: String((error as Error).message), figures: '' }
                        }
                      }`,
                    },
                  },
                  respondWithStepOutput('{{steps.reachHost}}'),
                ],
              },
            ],
          },
          { env: host.env({ hostActions: false }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the code step asks for the machine's figures
        const response = await request.post('/api/automations/read-host-from-code/webhook', {
          data: {},
        })

        // THEN: the call is refused with the sentence that tells the operator what to do,
        // and no figure came back
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.refused).toBe(true)
        expect(body.output?.error).toContain(GATE_SENTENCE)
        expect(body.output?.figures).toBe('')
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-003: the step reports the size, free space, use and used percent of the filesystem holding the app data directory, as numbers, and no path or name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent on a host with the switch on; its data directory,
        // like every test install's, lives under the temp directory
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [hostReport],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads the machine
        const response = await request.post('/api/automations/host-report/webhook', { data: {} })
        const oracle = await diskOracle(tmpdir())

        // THEN: the run succeeds and the data disk is the filesystem's own figures:
        // its exact size, and free space within what the machine wrote meanwhile
        expect(response.status(), await response.text()).toBe(200)
        const raw = await response.text()
        const report = (JSON.parse(raw) as { output: HostReport }).output
        expectConsistentDisk(report.disks.data)
        expect(report.disks.data.totalBytes).toBe(oracle.totalBytes)
        expect(Math.abs(report.disks.data.freeBytes - oracle.freeBytes)).toBeLessThan(GIB)

        // AND: it says when it measured, in ISO 8601
        expect(Number.isNaN(Date.parse(report.measuredAt))).toBe(false)

        // AND: the report holds exactly the documented keys and numbers only:
        // no path, mount point, device or host name anywhere in it
        // (`{{steps.<name>}}` also carries every step's status, durationMs and result)
        const stepMetadata = new Set(['durationMs', 'result', 'status'])
        expect(
          Object.keys(report)
            .filter((key) => !stepMetadata.has(key))
            .toSorted()
        ).toEqual(['cpus', 'disks', 'measuredAt', 'memory', 'unmeasured'].toSorted())
        expect(Object.keys(report.disks).toSorted()).toEqual(['data', 'engines', 'instances'])
        expect(raw).not.toContain(tmpdir())
        expect(raw).not.toContain(host.instancesDir)
        expect(raw).not.toContain(hostname())
        expect(raw).not.toMatch(/\/dev\/|"mount|"path"|loadavg|uptime/i)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-004: the supervised apps and the engine store filesystems are reported when their directories exist, and null with a reason when they do not',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a host whose instances directory exists and whose engine store
        // has not been created yet, which is how a new fleet machine starts
        await mkdir(host.instancesDir, { recursive: true })
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [hostReport],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads the machine
        const fresh = await request.post('/api/automations/host-report/webhook', { data: {} })

        // THEN: the step succeeds, the instances disk is the filesystem holding that
        // directory, and the engine store is null, listed with a reason naming no path
        expect(fresh.status(), await fresh.text()).toBe(200)
        const freshRaw = await fresh.text()
        const freshReport = (JSON.parse(freshRaw) as { output: HostReport }).output
        expectConsistentDisk(freshReport.disks.instances)
        expect(freshReport.disks.instances.totalBytes).toBe(
          (await diskOracle(host.instancesDir)).totalBytes
        )
        expect(freshReport.disks.engines).toBeNull()
        expect(freshReport.unmeasured).toEqual([
          { figure: 'disks.engines', reason: expect.any(String) },
        ])
        expect(freshRaw).not.toContain(host.enginesDir)

        // GIVEN: the engine store now exists, and the operator unset the instances directory
        await mkdir(host.enginesDir, { recursive: true })
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [hostReport],
          },
          { env: { ...host.env(), SOVRIUM_INSTANCES_DIR: '' } }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads the machine again
        const later = await request.post('/api/automations/host-report/webhook', { data: {} })

        // THEN: the engine store is measured, and the instances disk is null with a
        // reason naming the variable that is not set
        expect(later.status(), await later.text()).toBe(200)
        const laterReport = ((await later.json()) as { output: HostReport }).output
        expectConsistentDisk(laterReport.disks.engines)
        expect(laterReport.disks.engines.totalBytes).toBe(
          (await diskOracle(host.enginesDir)).totalBytes
        )
        expect(laterReport.disks.instances).toBeNull()
        expect(laterReport.unmeasured).toEqual([
          { figure: 'disks.instances', reason: expect.stringContaining('SOVRIUM_INSTANCES_DIR') },
        ])
        expectConsistentDisk(laterReport.disks.data)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-005: memory and CPUs are the instance own limits when a cgroup sets them, the machine figures otherwise, and say which',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent running in this process's cgroup — a container's or a
        // unit's limits on Linux, none elsewhere
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [hostReport],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent reads the machine
        const response = await request.post('/api/automations/host-report/webhook', { data: {} })
        const limits = await instanceLimitsOracle()

        // THEN: the memory total and the CPU count are the limits this instance
        // lives under, and each says whose limit it is
        expect(response.status(), await response.text()).toBe(200)
        const { memory, cpus } = ((await response.json()) as { output: HostReport }).output
        expect(memory).toMatchObject(limits.memory)
        expect(cpus).toEqual(limits.cpus)

        // AND: what is available and in use add up to that total
        expect(memory?.availableBytes).toBeGreaterThan(0)
        expect(memory?.availableBytes).toBeLessThanOrEqual(limits.memory.totalBytes)
        expect(memory?.usedBytes).toBe(limits.memory.totalBytes - (memory?.availableBytes ?? 0))
        expect(memory?.usedPercent).toBeCloseTo(
          ((memory?.usedBytes ?? 0) / limits.memory.totalBytes) * 100,
          1
        )
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-006: a later http post step sends the used percent it names as a number',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, webhook }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent that reads the machine, then posts the data disk's
        // used percent and free bytes to its control plane
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'report-host',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  { name: 'host', type: 'instance', operator: 'hostResources', props: {} },
                  {
                    name: 'send',
                    type: 'http',
                    operator: 'post',
                    props: {
                      url: webhook.getEndpointUrl(),
                      body: {
                        node: 'fleet-01',
                        diskUsedPercent: '{{steps.host.disks.data.usedPercent}}',
                        diskFreeBytes: '{{steps.host.disks.data.freeBytes}}',
                      },
                    },
                  },
                  respondWithStepOutput('{{steps.host}}'),
                ],
              },
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the report runs
        const response = await request.post('/api/automations/report-host/webhook', { data: {} })

        // THEN: the control plane received one request whose figures are numbers,
        // the very ones the step read
        expect(response.status(), await response.text()).toBe(200)
        const report = ((await response.json()) as { output: HostReport }).output
        const received = await webhook.getReceivedPayloads()
        expect(received).toHaveLength(1)
        expect(received[0]?.body).toEqual({
          node: 'fleet-01',
          diskUsedPercent: report.disks.data?.usedPercent,
          diskFreeBytes: report.disks.data?.freeBytes,
        })
        expect(typeof (received[0]?.body as { diskUsedPercent?: unknown })?.diskUsedPercent).toBe(
          'number'
        )
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-007: the figures reach admin readers only: a webhook caller and a member who started the run by hand do not receive them',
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
        // GIVEN: a fleet agent whose host check anyone may call over a webhook with
        // no response step, and members may start by hand
        const readHost = {
          name: 'host',
          type: 'instance' as const,
          operator: 'hostResources' as const,
          props: {},
        }
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'ping-host',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [readHost],
              },
              {
                name: 'check-host',
                trigger: { type: 'manual', requiredRole: 'member' },
                actions: [readHost],
              },
            ],
          },
          { env: host.env() }
        )

        // WHEN: an anonymous caller calls the webhook
        const pinged = await request.post('/api/automations/ping-host/webhook', { data: {} })

        // THEN: it is answered with the run's id and status only
        expect(pinged.status()).toBe(200)
        const pingedRaw = await pinged.text()
        const pingedId = (JSON.parse(pingedRaw) as { id: string }).id
        expect(pingedRaw).not.toMatch(/totalBytes|freeBytes|availableBytes|usedPercent/)

        // WHEN: Nadia, a member, starts the check by hand and reads her run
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
        const started = await request.post('/api/automations/check-host/trigger', { data: {} })
        expect(started.status()).toBe(200)
        const startedRaw = await started.text()
        const runId = (JSON.parse(startedRaw) as { id: string }).id
        const own = await request.get(`/api/automations/runs/${runId}`)

        // THEN: she reads that the step completed, without any of its figures
        expect(own.status()).toBe(200)
        const ownRaw = await own.text()
        const ownStep = (JSON.parse(ownRaw) as { steps: PublishedStep[] }).steps.find(
          (step) => step.name === 'host'
        )
        expect(ownStep?.status).toBe('completed')
        expect(ownStep?.output?.disks).toBeUndefined()
        expect(ownStep?.output?.memory).toBeUndefined()
        expect(ownStep?.output?.cpus).toBeUndefined()
        for (const raw of [ownRaw, startedRaw]) {
          expect(raw).not.toMatch(/totalBytes|freeBytes|availableBytes|usedPercent/)
        }

        // WHEN: Inès, an admin, reads both runs (control)
        await signIn({ email: 'ines@fleet.test', password: 'TestPassword123!' })
        for (const id of [pingedId, runId]) {
          const admin = await request.get(`/api/automations/runs/${id}`)

          // THEN: she reads the figures on the step
          expect(admin.status()).toBe(200)
          const adminStep = ((await admin.json()) as { steps: PublishedStep[] }).steps.find(
            (step) => step.name === 'host'
          )
          expect(adminStep?.status).toBe('completed')
          expectConsistentDisk(adminStep?.output?.disks?.data)
        }
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-008: the run writes none of the figures to the server output',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, serverOutput }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent in a spawned server, so its output can be read
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [hostReport],
          },
          { env: host.env(), mode: 'spawn' }
        )
        await createAuthenticatedAdmin()
        const before = serverOutput().length

        // WHEN: the agent reads the machine
        const response = await request.post('/api/automations/host-report/webhook', { data: {} })
        expect(response.status(), await response.text()).toBe(200)
        const report = ((await response.json()) as { output: HostReport }).output

        // THEN: the run read real figures (control: the channel is live and the step ran)
        expectConsistentDisk(report.disks.data)
        expect(serverOutput().length).toBeGreaterThan(0)

        // AND: none of them was written to the server's output, before or during the run
        const output = serverOutput()
        const figures = [
          report.disks.data.totalBytes,
          report.disks.data.freeBytes,
          report.disks.data.usedBytes,
          report.memory?.totalBytes,
          report.memory?.availableBytes,
        ].filter((value): value is number => typeof value === 'number')
        expect(figures.length).toBeGreaterThanOrEqual(4)
        for (const figure of figures) {
          expect(output).not.toContain(String(figure))
        }
        expect(output.slice(before)).not.toMatch(/totalBytes|freeBytes|availableBytes/)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-009: a host resources step naming any prop, a path included, is refused when the config is read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent that tries to point the step at a path of its choosing,
        // on a host with the switch on
        // WHEN: the server reads the config
        // THEN: it refuses the prop where it was written
        // Startup rejection IS the readback
        const refusal = await startServerWithSchema(
          {
            name: 'fleet-node',
            automations: [
              {
                ...hostReport,
                actions: [
                  {
                    name: 'host',
                    type: 'instance',
                    operator: 'hostResources',
                    props: { path: '/etc' } as unknown as Record<string, never>,
                  },
                ],
              },
            ],
          },
          { env: host.env(), mode: 'spawn' }
        ).then(
          () => undefined,
          (error: unknown) => String(error)
        )
        expect(refusal).toMatch(/\["props"\]\["path"\]|props\.path/)

        // AND: the same step with no props boots (control: the refusal is the prop's)
        await startServerWithSchema(
          { name: 'fleet-node', automations: [hostReport] },
          { env: host.env() }
        )
      } finally {
        await host.cleanup()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test for the file, walking every criterion. Six boots: the three spawned
  // ones first (two refusals and the server whose output is read), then one
  // fleet agent the readings share, then the two that need another environment.
  // ============================================================================

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-HOST-REGRESSION: a fleet agent reads the machine figures and reports them, and every refusal holds',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      webhook,
      serverOutput,
    }) => {
      const host = await createHostStubs()
      const readHost = {
        name: 'host',
        type: 'instance' as const,
        operator: 'hostResources' as const,
        props: {},
      }
      const readReport = async (
        automation: string
      ): Promise<{ raw: string; report: HostReport }> => {
        const response = await request.post(`/api/automations/${automation}/webhook`, { data: {} })
        const raw = await response.text()
        expect(response.status(), raw).toBe(200)
        return { raw, report: (JSON.parse(raw) as { output: HostReport }).output }
      }
      try {
        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-001: Refuse the boot with the switch off', async () => {
          const refusal = await startServerWithSchema(
            { name: 'fleet-node', automations: [hostReport] },
            { env: host.env({ hostActions: false }), mode: 'spawn' }
          ).then(
            () => undefined,
            (error: unknown) => String(error)
          )
          expect(refusal).toContain(GATE_SENTENCE)
          expect(refusal).toContain("step 'host' is instance/hostResources")
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-009: Refuse any prop when the config is read', async () => {
          const refusal = await startServerWithSchema(
            {
              name: 'fleet-node',
              automations: [
                {
                  ...hostReport,
                  actions: [
                    {
                      name: 'host',
                      type: 'instance',
                      operator: 'hostResources',
                      props: { path: '/etc' } as unknown as Record<string, never>,
                    },
                  ],
                },
              ],
            },
            { env: host.env(), mode: 'spawn' }
          ).then(
            () => undefined,
            (error: unknown) => String(error)
          )
          expect(refusal).toMatch(/\["props"\]\["path"\]|props\.path/)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-008: Write none of the figures to the server output', async () => {
          await startServerWithSchema(
            {
              name: 'fleet-node',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [hostReport],
            },
            { env: host.env(), mode: 'spawn' }
          )
          await createAuthenticatedAdmin()
          const before = serverOutput().length
          const { report } = await readReport('host-report')
          expectConsistentDisk(report.disks.data)
          const output = serverOutput()
          const figures = [
            report.disks.data.totalBytes,
            report.disks.data.freeBytes,
            report.disks.data.usedBytes,
            report.memory?.totalBytes,
            report.memory?.availableBytes,
          ].filter((value): value is number => typeof value === 'number')
          expect(figures.length).toBeGreaterThanOrEqual(4)
          for (const figure of figures) {
            expect(output).not.toContain(String(figure))
          }
          expect(output.slice(before)).not.toMatch(/totalBytes|freeBytes|availableBytes/)
        })

        await test.step('Setup: Boot a fleet agent that reads the machine, reports it and lets members check it', async () => {
          await mkdir(host.instancesDir, { recursive: true })
          await startServerWithSchema(
            {
              name: 'fleet-node',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                hostReport,
                {
                  name: 'report-host',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    readHost,
                    {
                      name: 'send',
                      type: 'http',
                      operator: 'post',
                      props: {
                        url: webhook.getEndpointUrl(),
                        body: {
                          node: 'fleet-01',
                          diskUsedPercent: '{{steps.host.disks.data.usedPercent}}',
                          diskFreeBytes: '{{steps.host.disks.data.freeBytes}}',
                        },
                      },
                    },
                    respondWithStepOutput('{{steps.host}}'),
                  ],
                },
                {
                  name: 'ping-host',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [readHost],
                },
                {
                  name: 'check-host',
                  trigger: { type: 'manual', requiredRole: 'member' },
                  actions: [readHost],
                },
              ],
            },
            { env: host.env() }
          )
          await createAuthenticatedAdmin({
            email: 'ines@fleet.test',
            name: 'Inès Garnier',
            password: 'TestPassword123!',
          })
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-003: Report the data disk as numbers, and no path or name', async () => {
          const oracle = await diskOracle(tmpdir())
          const { raw, report } = await readReport('host-report')
          expectConsistentDisk(report.disks.data)
          expect(report.disks.data.totalBytes).toBe(oracle.totalBytes)
          expect(Math.abs(report.disks.data.freeBytes - oracle.freeBytes)).toBeLessThan(GIB)
          expect(Number.isNaN(Date.parse(report.measuredAt))).toBe(false)
          expect(Object.keys(report.disks).toSorted()).toEqual(['data', 'engines', 'instances'])
          expect(raw).not.toContain(tmpdir())
          expect(raw).not.toContain(host.instancesDir)
          expect(raw).not.toContain(hostname())
          expect(raw).not.toMatch(/\/dev\/|"mount|"path"|loadavg|uptime/i)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-004: Report the instances disk, and the missing engine store as null with a reason', async () => {
          const { raw, report } = await readReport('host-report')
          expectConsistentDisk(report.disks.instances)
          expect(report.disks.instances.totalBytes).toBe(
            (await diskOracle(host.instancesDir)).totalBytes
          )
          expect(report.disks.engines).toBeNull()
          expect(report.unmeasured).toEqual([
            { figure: 'disks.engines', reason: expect.any(String) },
          ])
          expect(raw).not.toContain(host.enginesDir)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-005: Report the instance own memory and CPUs, and whose limits they are', async () => {
          const { report } = await readReport('host-report')
          const limits = await instanceLimitsOracle()
          expect(report.memory).toMatchObject(limits.memory)
          expect(report.cpus).toEqual(limits.cpus)
          expect(report.memory?.availableBytes).toBeGreaterThan(0)
          expect(report.memory?.usedBytes).toBe(
            limits.memory.totalBytes - (report.memory?.availableBytes ?? 0)
          )
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-006: Send the used percent to a control plane as a number', async () => {
          const { report } = await readReport('report-host')
          const received = await webhook.getReceivedPayloads()
          expect(received).toHaveLength(1)
          expect(received[0]?.body).toEqual({
            node: 'fleet-01',
            diskUsedPercent: report.disks.data?.usedPercent,
            diskFreeBytes: report.disks.data?.freeBytes,
          })
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-007: Show the figures to admin readers only', async () => {
          const pinged = await request.post('/api/automations/ping-host/webhook', { data: {} })
          expect(pinged.status()).toBe(200)
          const pingedRaw = await pinged.text()
          const pingedId = (JSON.parse(pingedRaw) as { id: string }).id
          expect(pingedRaw).not.toMatch(/totalBytes|freeBytes|availableBytes|usedPercent/)

          await createAuthenticatedMember({
            email: 'nadia@fleet.test',
            name: 'Nadia Benali',
            password: 'TestPassword123!',
          })
          const started = await request.post('/api/automations/check-host/trigger', { data: {} })
          expect(started.status()).toBe(200)
          const startedRaw = await started.text()
          const runId = (JSON.parse(startedRaw) as { id: string }).id
          const own = await request.get(`/api/automations/runs/${runId}`)
          expect(own.status()).toBe(200)
          const ownRaw = await own.text()
          const ownStep = (JSON.parse(ownRaw) as { steps: PublishedStep[] }).steps.find(
            (step) => step.name === 'host'
          )
          expect(ownStep?.status).toBe('completed')
          expect(ownStep?.output?.disks).toBeUndefined()
          expect(ownStep?.output?.memory).toBeUndefined()
          expect(ownStep?.output?.cpus).toBeUndefined()
          for (const raw of [ownRaw, startedRaw]) {
            expect(raw).not.toMatch(/totalBytes|freeBytes|availableBytes|usedPercent/)
          }

          await signIn({ email: 'ines@fleet.test', password: 'TestPassword123!' })
          for (const id of [pingedId, runId]) {
            const admin = await request.get(`/api/automations/runs/${id}`)
            expect(admin.status()).toBe(200)
            const adminStep = ((await admin.json()) as { steps: PublishedStep[] }).steps.find(
              (step) => step.name === 'host'
            )
            expect(adminStep?.status).toBe('completed')
            expectConsistentDisk(adminStep?.output?.disks?.data)
          }
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-004: Report the engine store once created, and an unset instances directory as null naming the variable', async () => {
          await mkdir(host.enginesDir, { recursive: true })
          await startServerWithSchema(
            {
              name: 'fleet-node',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [hostReport],
            },
            { env: { ...host.env(), SOVRIUM_INSTANCES_DIR: '' } }
          )
          await createAuthenticatedAdmin()
          const { report } = await readReport('host-report')
          expectConsistentDisk(report.disks.engines)
          expect(report.disks.engines.totalBytes).toBe(
            (await diskOracle(host.enginesDir)).totalBytes
          )
          expect(report.disks.instances).toBeNull()
          expect(report.unmeasured).toEqual([
            { figure: 'disks.instances', reason: expect.stringContaining('SOVRIUM_INSTANCES_DIR') },
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-HOST-002: Refuse a read called from code with the switch off', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'read-host-from-code',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'reachHost',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code: `async function execute(context: CodeContext) {
                          try {
                            const figures = await context.actions.instance.hostResources({})
                            return { refused: false, error: '', figures: JSON.stringify(figures) }
                          } catch (error) {
                            return { refused: true, error: String((error as Error).message), figures: '' }
                          }
                        }`,
                      },
                    },
                    respondWithStepOutput('{{steps.reachHost}}'),
                  ],
                },
              ],
            },
            { env: host.env({ hostActions: false }) }
          )
          await createAuthenticatedAdmin()
          const response = await request.post('/api/automations/read-host-from-code/webhook', {
            data: {},
          })
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.output?.refused).toBe(true)
          expect(body.output?.error).toContain(GATE_SENTENCE)
          expect(body.output?.figures).toBe('')
        })
      } finally {
        await host.cleanup()
      }
    }
  )
})
