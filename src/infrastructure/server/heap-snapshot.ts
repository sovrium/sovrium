/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Heap snapshots of a running server: `sovrium heap-snapshot`, or `SIGUSR2`
 * sent by a supervisor (`systemctl kill -s USR2 sovrium`).
 *
 * The server writes the snapshot itself, into `heap-snapshots/` in its data
 * directory: the directory `0700`, the file `0600`, written under a temporary
 * name and renamed, in the V8 format a browser's developer tools load. A
 * snapshot holds whatever was in memory (records, sessions, keys): nothing
 * serves it, and only its path is ever logged. One is written at a time.
 *
 * A signal carries no payload, so the command's options travel as a request
 * file beside the lock (like `sovrium reload --message`), and the server
 * answers in an outcome file there: the path written, or the refusal. A bare
 * `SIGUSR2` finds no request and takes a snapshot with the defaults, refusing
 * the same way when memory is short; its outcome is the server's log.
 */

import { readFileSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { freemem, platform } from 'node:os'
import { dirname, join } from 'node:path'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import {
  cgroupPathOf,
  cgroupDirsOf,
} from '@/domain/models/app/automations/actions/instance/host-resources-service'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import {
  cgroupMemoryLeft,
  heapSnapshotRefusalMessage,
  heapSnapshotVerdict,
  vmStatAvailableBytes,
} from '@/domain/models/process-env/heap-snapshot'
import {
  ensurePrivateDirectory,
  PRIVATE_FILE_MODE,
} from '@/infrastructure/filesystem/private-modes'
import { logError, logInfo, logWarning } from '@/infrastructure/logging/logger'
import { getLockFilePath } from './lock-file'

/** How old a request may be and still be believed: the command's own wait. */
const REQUEST_MAX_AGE_MS = 150_000

/** What `sovrium heap-snapshot` asks of the server. */
export interface HeapSnapshotRequest {
  readonly id: string
  readonly pid: number
  readonly at: number
  readonly force: boolean
  readonly memoryLimitBytes?: number | undefined
}

/** What the server answers: the snapshot's path, or why it took none. */
export type HeapSnapshotOutcome =
  { readonly id: string; readonly path: string } | { readonly id: string; readonly refusal: string }

const requestPath = (): string => join(dirname(getLockFilePath()), 'heap-snapshot-request.json')
const outcomePath = (): string => join(dirname(getLockFilePath()), 'heap-snapshot-outcome.json')

/** Write `content` to `target` privately, under a temporary name first. */
const writePrivately = async (target: string, content: string | Uint8Array): Promise<void> => {
  const temporary = `${target}.${String(process.pid)}.${Date.now().toString(36)}.tmp`
  await writeFile(temporary, content, { mode: PRIVATE_FILE_MODE, flag: 'wx' })
  await rename(temporary, target)
}

/**
 * Leave a request for the server, removing any earlier outcome first.
 *
 * @public
 */
export const writeHeapSnapshotRequest = async (request: HeapSnapshotRequest): Promise<void> => {
  await rm(outcomePath(), { force: true })
  await writePrivately(requestPath(), JSON.stringify(request))
}

/**
 * The outcome the server wrote for request `id`, taken (removed) once read;
 * `undefined` while there is none.
 *
 * @public
 */
export const takeHeapSnapshotOutcome = async (
  id: string
): Promise<HeapSnapshotOutcome | undefined> => {
  const record = parseJsonRecord((await readFile(outcomePath(), 'utf-8').catch(() => '')) || '{}')
  if (record?.['id'] !== id) return undefined
  await rm(outcomePath(), { force: true })
  return typeof record['path'] === 'string'
    ? { id, path: record['path'] }
    : { id, refusal: typeof record['refusal'] === 'string' ? record['refusal'] : '' }
}

/**
 * Remove a request the server never took (the command gave up waiting).
 *
 * @public
 */
export const withdrawHeapSnapshotRequest = async (): Promise<void> => {
  await rm(requestPath(), { force: true })
}

/** Take the request the command left for this process, removing it; `undefined` when there is none to believe. */
const takeRequest = async (): Promise<HeapSnapshotRequest | undefined> => {
  const content = await readFile(requestPath(), 'utf-8').catch(() => undefined)
  if (content === undefined) return undefined
  await rm(requestPath(), { force: true })
  const record = parseJsonRecord(content)
  const age = Date.now() - Number(record?.['at'])
  if (record?.['pid'] !== process.pid || !(age >= 0 && age <= REQUEST_MAX_AGE_MS)) return undefined
  if (typeof record['id'] !== 'string') return undefined
  const limit = record['memoryLimitBytes']
  return {
    id: record['id'],
    pid: process.pid,
    at: Number(record['at']),
    force: record['force'] === true,
    memoryLimitBytes: typeof limit === 'number' && limit > 0 ? limit : undefined,
  }
}

/** A file's text, or `undefined`. */
const textOf = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/** `vm_stat`'s output, or `''` when it cannot run (Bun throws on a missing binary). */
const vmStatOutput = (): string => {
  try {
    const run = Bun.spawnSync(['vm_stat'], { stdout: 'pipe', stderr: 'ignore', timeout: 2000 })
    return run.stdout.toString()
  } catch {
    return ''
  }
}

/**
 * The memory left for this process: under its cgroup's limits on Linux, else
 * the machine's available memory (`MemAvailable`; on macOS `vm_stat`'s
 * reclaimable pages). `undefined` when nothing could be read.
 */
const readMemoryLeft = (): number | undefined => {
  if (platform() === 'linux') return linuxMemoryLeft()
  if (platform() === 'darwin') {
    const reclaimable = vmStatAvailableBytes(vmStatOutput())
    if (reclaimable !== undefined) return reclaimable
  }
  return freemem()
}

/** Under the cgroup's limits when one is set, else the machine's `MemAvailable`. */
const linuxMemoryLeft = (): number | undefined => {
  const own = cgroupPathOf(textOf('/proc/self/cgroup') ?? '')
  const dirs = own === undefined ? [] : cgroupDirsOf(own, '/sys/fs/cgroup')
  const limits = dirs.flatMap((dir) => [textOf(`${dir}/memory.high`), textOf(`${dir}/memory.max`)])
  const leaf = dirs[0]
  const inCgroup = cgroupMemoryLeft(
    limits,
    leaf === undefined ? undefined : textOf(`${leaf}/memory.current`)
  )
  if (inCgroup !== undefined) return inCgroup
  const available = /^MemAvailable:\s+(\d+) kB/m.exec(textOf('/proc/meminfo') ?? '')?.[1]
  return available === undefined ? undefined : Number(available) * 1024
}

/** `2026-12-07T09-14-03.512Z-41822.heapsnapshot`: sortable, unique per process. */
const snapshotFileName = (): string =>
  `${new Date().toISOString().replaceAll(':', '-')}-${String(process.pid)}.heapsnapshot`

/** Write the snapshot and return its absolute path. */
const writeSnapshot = async (): Promise<string> => {
  const directory = join(parseDataDir(process.env), 'heap-snapshots')
  ensurePrivateDirectory(directory)
  const target = join(directory, snapshotFileName())
  const snapshot = Bun.generateHeapSnapshot('v8', 'arraybuffer')
  await writePrivately(target, new Uint8Array(snapshot))
  return target
}

/** Answer the command, when one asked. */
const answer = async (
  request: HeapSnapshotRequest | undefined,
  outcome: { readonly path: string } | { readonly refusal: string }
): Promise<void> => {
  if (request === undefined) return
  await writePrivately(outcomePath(), JSON.stringify({ id: request.id, ...outcome }))
}

const inFlight = new Set<'snapshot'>()

/**
 * Take a heap snapshot now, as `SIGUSR2` asks: with the request the command
 * left, or the defaults. Never throws: a failure is logged and answered.
 */
export const takeHeapSnapshotOnSignal = async (): Promise<void> => {
  if (inFlight.has('snapshot')) return
  inFlight.add('snapshot')
  const request = await takeRequest().catch(() => undefined)
  try {
    const memory = process.memoryUsage()
    const verdict = heapSnapshotVerdict({
      heapBytes: memory.heapUsed,
      rssBytes: memory.rss,
      readLeftBytes: readMemoryLeft(),
      statedLimitBytes: request?.memoryLimitBytes,
      force: request?.force === true,
    })
    if (!verdict.take) {
      const refusal = heapSnapshotRefusalMessage(verdict, request?.memoryLimitBytes)
      logWarning(`[server] ${refusal}`)
      await answer(request, { refusal })
      return
    }
    const path = await writeSnapshot()
    logInfo(`[server] Heap snapshot written: ${path}`)
    await answer(request, { path })
  } catch (error) {
    logError('[server] The heap snapshot could not be written', error)
    await answer(request, { refusal: 'The server could not write the heap snapshot; see its log.' })
      // effect-swallow: the command reports its own timeout when no outcome arrives
      .catch(() => undefined)
  } finally {
    inFlight.delete('snapshot')
  }
}
