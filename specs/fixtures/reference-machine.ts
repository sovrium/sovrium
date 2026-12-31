/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reference machine of the performance promise (DEC-1791 point 4): one server of 2
 * vCPU and 4 GB with its database ON THE SAME MACHINE. A timed figure is read only on
 * it, never on a developer's laptop.
 *
 * `bun run perf:check --reference-machine` confines the servers the specs boot
 * AND PostgreSQL to one container capped at 2 CPUs and 4 GiB, swap off:
 *
 * - PostgreSQL is the container's main process (the image the harness already
 *   uses, with the stock durability settings, NOT the harness's fsync-off list);
 * - every server the fixture boots runs INSIDE the same container, through
 *   `docker exec` (the shim `./reference-exec.ts`), so the two share one cgroup:
 *   `cpu.max` 200000/100000, `memory.max` 4 GiB, `memory.swap.max` 0, and a
 *   cpuset of exactly two cores, so no more than two threads ever run at once,
 *   as on a 2 vCPU box;
 * - the browser and the load generator run OUTSIDE it, pinned by perf-check to
 *   the other cores (`taskset`), so they never take the measured cores;
 * - the network is the host's (`--network host`): loopback, no proxy, and the
 *   SQLite file and the binary are the host's own files (bind mounts on the
 *   same kernel, so the same disk and coherent locks).
 *
 * It is Linux only, and refused elsewhere: on macOS (and Docker Desktop on any
 * OS) the container lives in a VM, so the browser would reach the server
 * through the VM's port forwarder, which runs inside the very CPUs being
 * measured, and the files through a shared mount. What the confinement does
 * not model is written in `docs/infrastructure/testing/performance-check.md`
 * (§ The reference machine).
 *
 * Pure helpers first (unit-tested in `reference-machine.test.ts`), then the
 * container's start, check and stop, used by `specs/global-setup.ts`.
 */

import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/** The run's machine, set by perf-check on every run and written into every row. */
export const PERF_MACHINE_ENV = 'SOVRIUM_PERF_MACHINE'

export const HOST_MACHINE = 'host'
export const REFERENCE_MACHINE = 'reference-2vcpu-4gb'
export type PerfMachine = typeof HOST_MACHINE | typeof REFERENCE_MACHINE

/** The cores the confined container may use (`2,3`), set by perf-check. */
export const REFERENCE_CPUSET_ENV = 'SOVRIUM_PERF_REFERENCE_CPUSET'

/** The running reference container's id, set by global setup for the workers. */
export const REFERENCE_CONTAINER_ENV = 'SOVRIUM_PERF_REFERENCE_CONTAINER'

export const REFERENCE_CPUS = 2
export const REFERENCE_MEMORY_BYTES = 4 * 1024 ** 3

/** Two cores for the confined pair, at least two more for the browser and the load generator. */
export const REFERENCE_MIN_HOST_CPUS = REFERENCE_CPUS + 2

/** The machine a run measures on; anything but the reference label is the host. */
export const perfMachine = (env: NodeJS.ProcessEnv = process.env): PerfMachine =>
  env[PERF_MACHINE_ENV] === REFERENCE_MACHINE ? REFERENCE_MACHINE : HOST_MACHINE

/** What perf-check learns of the host before it accepts `--reference-machine`. */
export interface ReferenceHostFacts {
  readonly platform: string
  readonly cpuCount: number
  /** `docker info`'s OperatingSystem, or undefined when docker did not answer. */
  readonly dockerOperatingSystem: string | undefined
  /** `docker info`'s CgroupVersion. */
  readonly dockerCgroupVersion: string | undefined
  readonly tasksetAvailable: boolean
}

/**
 * Why the confinement cannot be applied on this host, or undefined when it can.
 * A refusal is the honest answer: a run labelled `reference-2vcpu-4gb` that
 * was not confined is worse than no run.
 */
export const referenceMachineRefusal = (facts: ReferenceHostFacts): string | undefined => {
  if (facts.platform !== 'linux') {
    return `this host is ${facts.platform}: Docker runs in a VM here, so the browser would reach the confined server through the VM's port forwarder (which runs inside the measured CPUs) and its files through a shared mount. Run on a Linux host (docs/infrastructure/testing/performance-check.md, § The reference machine).`
  }
  if (facts.dockerOperatingSystem === undefined) {
    return 'docker did not answer `docker info`: the container that confines the server and PostgreSQL cannot be started.'
  }
  if (/docker desktop/i.test(facts.dockerOperatingSystem)) {
    return 'Docker Desktop runs its containers in a VM, even on Linux: use the native Docker Engine.'
  }
  if (facts.dockerCgroupVersion !== '2') {
    return `docker reports cgroup version ${facts.dockerCgroupVersion ?? 'unknown'}; the confinement is read back from cgroup v2 files.`
  }
  if (!facts.tasksetAvailable) {
    return '`taskset` (util-linux) is missing: the browser and the load generator could not be kept off the confined cores.'
  }
  if (facts.cpuCount < REFERENCE_MIN_HOST_CPUS) {
    return `this host has ${facts.cpuCount} CPUs; the reference run needs ${REFERENCE_MIN_HOST_CPUS}: ${REFERENCE_CPUS} for the server and PostgreSQL, the rest for the browser and the load generator.`
  }
  return undefined
}

/** The confined pair gets the last two cores; everything else of the run gets the others. */
export const referenceCpuSplit = (
  cpuCount: number
): { readonly confined: string; readonly loadGenerator: string } => ({
  confined: `${cpuCount - 2},${cpuCount - 1}`,
  loadGenerator: cpuCount - 3 === 0 ? '0' : `0-${cpuCount - 3}`,
})

/** The directories a server reads and writes, each mounted at its own path; nested ones folded. */
export const referenceMounts = (paths: readonly string[]): readonly string[] => {
  const unique = [...new Set(paths)].toSorted()
  return unique.filter(
    (path) => !unique.some((other) => other !== path && path.startsWith(`${other}/`))
  )
}

/**
 * The PostgreSQL settings of the reference run: the stock server, durable,
 * as an operator runs it. The harness's own list (`E2E_POSTGRES_SETTINGS`)
 * turns fsync off, which flatters every write; it is not used here. Only the
 * connection ceiling is raised, for the harness's per-test databases.
 */
export const referencePostgresArgs = (port: number): readonly string[] => [
  'postgres',
  '-c',
  `port=${port}`,
  '-c',
  'listen_addresses=127.0.0.1',
  '-c',
  'max_connections=400',
]

/** `docker run` for the confined container. */
export const referenceContainerArgs = (input: {
  readonly name: string
  readonly cpuset: string
  readonly mounts: readonly string[]
  readonly image: string
  readonly port: number
}): readonly string[] => [
  'run',
  '--detach',
  '--rm',
  '--name',
  input.name,
  '--label',
  'sovrium.perf=reference-machine',
  '--network',
  'host',
  '--cpus',
  String(REFERENCE_CPUS),
  '--cpuset-cpus',
  input.cpuset,
  '--memory',
  String(REFERENCE_MEMORY_BYTES),
  '--memory-swap',
  String(REFERENCE_MEMORY_BYTES),
  '--env',
  'POSTGRES_USER=test',
  '--env',
  'POSTGRES_PASSWORD=test',
  '--env',
  'POSTGRES_DB=test',
  ...input.mounts.flatMap((mount) => ['--volume', `${mount}:${mount}`]),
  input.image,
  ...referencePostgresArgs(input.port),
]

/** What the container's limits read back as, from docker and from inside the cgroup. */
export interface ConfinementFacts {
  readonly nanoCpus: string
  readonly memory: string
  readonly memorySwap: string
  readonly networkMode: string
  readonly cpuMax: string
  readonly memoryMax: string
  readonly swapMax: string
  readonly cpusetEffective: string
}

/** The cores a cpuset list names (`2,3`, `2-3`), sorted. */
const coresOf = (list: string): readonly number[] =>
  list
    .split(',')
    .filter((part) => part.trim() !== '')
    .flatMap((part) => {
      const [from, to] = part.split('-').map((value) => Number(value.trim()))
      if (from === undefined || !Number.isInteger(from)) return [Number.NaN]
      if (to === undefined) return [from]
      return Array.from({ length: to - from + 1 }, (_, index) => from + index)
    })
    .toSorted((a, b) => a - b)

/** Every way the read-back limits differ from the reference machine; empty when confined. */
export const confinementProblems = (
  facts: ConfinementFacts,
  expectedCpuset: string
): readonly string[] => {
  const problems: string[] = []
  const memory = String(REFERENCE_MEMORY_BYTES)
  if (facts.nanoCpus !== String(REFERENCE_CPUS * 1e9)) {
    problems.push(`docker NanoCpus is ${facts.nanoCpus}, not ${REFERENCE_CPUS * 1e9}`)
  }
  if (facts.memory !== memory) problems.push(`docker Memory is ${facts.memory}, not ${memory}`)
  if (facts.memorySwap !== memory) {
    problems.push(`docker MemorySwap is ${facts.memorySwap}, not ${memory} (swap must be off)`)
  }
  if (facts.networkMode !== 'host') {
    problems.push(`the network mode is ${facts.networkMode}, not host`)
  }
  if (facts.cpuMax.trim() !== `${REFERENCE_CPUS * 100_000} 100000`) {
    problems.push(
      `cpu.max reads "${facts.cpuMax.trim()}", not "${REFERENCE_CPUS * 100_000} 100000"`
    )
  }
  if (facts.memoryMax.trim() !== memory) {
    problems.push(`memory.max reads "${facts.memoryMax.trim()}", not "${memory}"`)
  }
  if (facts.swapMax.trim() !== '0') {
    problems.push(`memory.swap.max reads "${facts.swapMax.trim()}", not "0"`)
  }
  const effective = coresOf(facts.cpusetEffective)
  const expected = coresOf(expectedCpuset)
  if (effective.join(',') !== expected.join(',') || effective.length !== REFERENCE_CPUS) {
    problems.push(
      `cpuset.cpus.effective reads "${facts.cpusetEffective.trim()}", not the ${REFERENCE_CPUS} cores ${expectedCpuset}`
    )
  }
  return problems
}

/** The shim every confined server is started through. */
export const REFERENCE_EXEC_SHIM = join(import.meta.dir, 'reference-exec.ts')

/**
 * Whether a server is started inside the confined container, through the shim:
 * its spawned process is then the shim, not the server.
 */
export const startsInReferenceContainer = (env: NodeJS.ProcessEnv = process.env): boolean =>
  (env[REFERENCE_CONTAINER_ENV] ?? '').trim() !== ''

/**
 * The command that starts a server: unchanged on the host; on the reference
 * machine, the same command run inside the confined container by the shim.
 */
export const referenceExecArgv = (
  cli: readonly [command: string, args: readonly string[]],
  env: NodeJS.ProcessEnv = process.env
): [command: string, args: readonly string[]] => {
  if (!startsInReferenceContainer(env)) return [cli[0], cli[1]]
  const container = (env[REFERENCE_CONTAINER_ENV] ?? '').trim()
  const dockerHost = env['DOCKER_HOST'] ?? ''
  return [process.execPath, [REFERENCE_EXEC_SHIM, container, dockerHost, '--', cli[0], ...cli[1]]]
}

/** The running confined container, as global setup holds it. */
export interface ReferenceMachine {
  readonly containerId: string
  readonly connectionUri: string
  readonly stop: () => Promise<void>
}

const docker = (args: readonly string[]): string =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => resolve(port))
    })
  })

const realpathOrSelf = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** Read the limits back, from docker's view and from the cgroup files inside the container. */
const readConfinement = (containerId: string): ConfinementFacts => {
  const [nanoCpus = '', memory = '', memorySwap = '', networkMode = ''] = docker([
    'inspect',
    '--format',
    '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{.HostConfig.NetworkMode}}',
    containerId,
  ]).split(' ')
  const cgroup = (file: string): string =>
    docker(['exec', containerId, 'cat', `/sys/fs/cgroup/${file}`])
  return {
    nanoCpus,
    memory,
    memorySwap,
    networkMode,
    cpuMax: cgroup('cpu.max'),
    memoryMax: cgroup('memory.max'),
    swapMax: cgroup('memory.swap.max'),
    cpusetEffective: cgroup('cpuset.cpus.effective'),
  }
}

const isPostgresReady = (containerId: string, port: number): boolean => {
  try {
    docker(['exec', containerId, 'pg_isready', '-h', '127.0.0.1', '-p', String(port), '-U', 'test'])
    return true
  } catch {
    return false
  }
}

/** PostgreSQL's first start (initdb, then a restart) takes a few seconds; a minute is a broken container. */
const POSTGRES_READY_ATTEMPTS = 120
const POSTGRES_READY_INTERVAL_MS = 500

/**
 * Start the confined container, wait for PostgreSQL, read the limits back, and
 * refuse (throw, after removing the container) when any of them did not take.
 * Global setup throws in turn: no spec runs, so no row is ever labelled
 * `reference-2vcpu-4gb` without the confinement it names.
 */
export async function startReferenceMachine(input: {
  readonly projectRoot: string
  readonly image: string
  readonly cpuset: string
}): Promise<ReferenceMachine> {
  const port = await freePort()
  const mounts = referenceMounts(
    [input.projectRoot, tmpdir(), homedir()].map((path) => realpathOrSelf(path))
  )
  const name = `sovrium-perf-reference-${process.pid}-${Date.now()}`
  const containerId = docker(
    referenceContainerArgs({ name, cpuset: input.cpuset, mounts, image: input.image, port })
  )
  const remove = async (): Promise<void> => {
    try {
      docker(['rm', '--force', containerId])
    } catch {
      // Already gone (`--rm`): nothing to remove.
    }
  }
  try {
    let ready = false
    for (let attempt = 0; attempt < POSTGRES_READY_ATTEMPTS && !ready; attempt++) {
      ready = isPostgresReady(containerId, port)
      if (!ready) await new Promise((done) => setTimeout(done, POSTGRES_READY_INTERVAL_MS))
    }
    if (!ready) throw new Error('PostgreSQL never answered inside the reference container')
    const facts = readConfinement(containerId)
    const problems = confinementProblems(facts, input.cpuset)
    if (problems.length > 0) {
      throw new Error(`the confinement did not take:\n  - ${problems.join('\n  - ')}`)
    }
    console.log(
      `[reference-machine] confined: container ${containerId.slice(0, 12)}, cpu.max ${facts.cpuMax}, memory.max ${facts.memoryMax}, swap ${facts.swapMax}, cores ${facts.cpusetEffective}; PostgreSQL on 127.0.0.1:${port}; mounts ${mounts.join(', ')}`
    )
  } catch (error) {
    await remove()
    throw new Error(`[reference-machine] REFUSED: ${String(error)}`, { cause: error })
  }
  return {
    containerId,
    connectionUri: `postgresql://test:test@127.0.0.1:${port}/test`,
    stop: remove,
  }
}
