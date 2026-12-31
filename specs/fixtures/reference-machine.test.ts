/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  HOST_MACHINE,
  PERF_MACHINE_ENV,
  REFERENCE_CONTAINER_ENV,
  REFERENCE_EXEC_SHIM,
  REFERENCE_MACHINE,
  confinementProblems,
  perfMachine,
  referenceContainerArgs,
  referenceCpuSplit,
  referenceExecArgv,
  referenceMachineRefusal,
  referenceMounts,
  type ConfinementFacts,
  type ReferenceHostFacts,
} from './reference-machine'

const linux: ReferenceHostFacts = {
  platform: 'linux',
  cpuCount: 8,
  dockerOperatingSystem: 'Ubuntu 24.04.2 LTS',
  dockerCgroupVersion: '2',
  tasksetAvailable: true,
}

const confined: ConfinementFacts = {
  nanoCpus: '2000000000',
  memory: '4294967296',
  memorySwap: '4294967296',
  networkMode: 'host',
  cpuMax: '200000 100000\n',
  memoryMax: '4294967296\n',
  swapMax: '0\n',
  cpusetEffective: '6-7\n',
}

describe('referenceMachineRefusal', () => {
  test('a Linux host with docker on cgroup v2, taskset and four cores is accepted', () => {
    expect(referenceMachineRefusal(linux)).toBeUndefined()
  })

  test('macOS is refused: its containers live in a VM behind a port forwarder', () => {
    expect(referenceMachineRefusal({ ...linux, platform: 'darwin' })).toContain('port forwarder')
  })

  test('each missing condition is refused with its reason', () => {
    expect(referenceMachineRefusal({ ...linux, dockerOperatingSystem: undefined })).toContain(
      'docker did not answer'
    )
    expect(
      referenceMachineRefusal({ ...linux, dockerOperatingSystem: 'Docker Desktop' })
    ).toContain('Docker Desktop')
    expect(referenceMachineRefusal({ ...linux, dockerCgroupVersion: '1' })).toContain('cgroup v2')
    expect(referenceMachineRefusal({ ...linux, tasksetAvailable: false })).toContain('taskset')
    expect(referenceMachineRefusal({ ...linux, cpuCount: 3 })).toContain('needs 4')
  })
})

describe('the cores and the mounts', () => {
  test('the confined pair takes the last two cores, the run the others', () => {
    expect(referenceCpuSplit(8)).toEqual({ confined: '6,7', loadGenerator: '0-5' })
    expect(referenceCpuSplit(4)).toEqual({ confined: '2,3', loadGenerator: '0-1' })
    expect(referenceCpuSplit(3)).toEqual({ confined: '1,2', loadGenerator: '0' })
  })

  test('a directory inside another mounted one is not mounted twice', () => {
    expect(referenceMounts(['/home/ci/repo', '/tmp', '/home/ci', '/tmp'])).toEqual([
      '/home/ci',
      '/tmp',
    ])
  })

  test('the container is capped, swap off, on the host network, PostgreSQL durable', () => {
    const args = referenceContainerArgs({
      name: 'n',
      cpuset: '6,7',
      mounts: ['/home/ci'],
      image: 'pgvector/pgvector:pg16',
      port: 54_321,
    })
    const after = (flag: string) => args[args.indexOf(flag) + 1]
    expect(after('--cpus')).toBe('2')
    expect(after('--cpuset-cpus')).toBe('6,7')
    expect(after('--memory')).toBe('4294967296')
    expect(after('--memory-swap')).toBe('4294967296')
    expect(after('--network')).toBe('host')
    expect(after('--volume')).toBe('/home/ci:/home/ci')
    expect(args.join(' ')).toContain('port=54321')
    expect(args.join(' ')).not.toContain('fsync')
    expect(args.join(' ')).not.toContain('synchronous_commit')
  })
})

describe('confinementProblems', () => {
  test('the limits read back as set: confined', () => {
    expect(confinementProblems(confined, '6,7')).toEqual([])
  })

  test('every limit that did not take is named', () => {
    const problems = confinementProblems(
      {
        ...confined,
        nanoCpus: '0',
        memorySwap: '-1',
        networkMode: 'bridge',
        cpuMax: 'max 100000',
        memoryMax: 'max',
        swapMax: 'max',
        cpusetEffective: '0-7',
      },
      '6,7'
    )
    expect(problems).toHaveLength(7)
    expect(problems.join('\n')).toContain('swap must be off')
    expect(problems.join('\n')).toContain('cpuset.cpus.effective reads "0-7"')
  })
})

describe('where a server runs', () => {
  test('on the host, the command is unchanged', () => {
    expect(referenceExecArgv(['/repo/sovrium', ['start']], {})).toEqual([
      '/repo/sovrium',
      ['start'],
    ])
  })

  test('on the reference machine, the shim runs it inside the container', () => {
    const [command, args] = referenceExecArgv(['/repo/sovrium', ['start']], {
      [REFERENCE_CONTAINER_ENV]: 'abc123',
      DOCKER_HOST: 'tcp://127.0.0.1:2375',
    })
    expect(command).toBe(process.execPath)
    expect(args).toEqual([
      REFERENCE_EXEC_SHIM,
      'abc123',
      'tcp://127.0.0.1:2375',
      '--',
      '/repo/sovrium',
      'start',
    ])
  })

  test('a row names the reference machine only when perf-check said so', () => {
    expect(perfMachine({})).toBe(HOST_MACHINE)
    expect(perfMachine({ [PERF_MACHINE_ENV]: 'reference' })).toBe(HOST_MACHINE)
    expect(perfMachine({ [PERF_MACHINE_ENV]: REFERENCE_MACHINE })).toBe(REFERENCE_MACHINE)
  })
})
