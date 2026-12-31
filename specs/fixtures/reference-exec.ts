/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Runs one server INSIDE the reference container (`./reference-machine.ts`)
 * and stands for it on the host, so the server fixture treats it as the
 * process it spawned:
 *
 *   bun specs/fixtures/reference-exec.ts <container> <docker-host> -- <command> [args…]
 *
 * `<docker-host>` is the worker's `DOCKER_HOST` (empty for the default socket):
 * the server's environment, which this process is given, does not carry it.
 *
 * - The server gets this process's environment, by name (`docker exec -e NAME`:
 *   the values never travel on a command line), and runs as the host user, so
 *   every file it writes in the mounted directories stays the host user's.
 * - stdout and stderr are relayed, so the fixture reads the port banner as usual.
 * - `docker exec` does not pass a signal on, and its process is not the server:
 *   killing it would leave the server running inside the measured CPUs. The
 *   server's in-container PID is announced on stderr before it starts, and a
 *   SIGTERM, SIGINT or SIGHUP here is sent to that PID.
 * - A SIGKILL here cannot be relayed. Each confined server is therefore listed
 *   (`<tmpdir>/sovrium-reference-<container>/<pid>`) and every listed server
 *   left over from an earlier test is killed, by PID, before the next one
 *   starts, so a measured window never shares the two cores with a stray server.
 *   Removing the container at the end of the run ends any that remain.
 */

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PID_MARKER = 'sovrium-reference-pid:'

/** The host's own variables a Linux container must not take over. */
const NOT_PASSED = new Set(['PATH', 'HOSTNAME', 'PWD', 'OLDPWD', 'SHLVL', '_'])

const [container, dockerHost, separator, ...command] = process.argv.slice(2)
if (
  container === undefined ||
  dockerHost === undefined ||
  separator !== '--' ||
  command.length === 0
) {
  console.error(
    'usage: bun specs/fixtures/reference-exec.ts <container> <docker-host> -- <command> [args…]'
  )
  process.exit(2)
}

/** Where `docker` finds its daemon; never passed on to the server. */
const dockerEnv = { ...process.env, ...(dockerHost === '' ? {} : { DOCKER_HOST: dockerHost }) }

const registry = join(tmpdir(), `sovrium-reference-${container.slice(0, 12)}`)
mkdirSync(registry, { recursive: true })

/**
 * By PID, through the shell's own `kill`: the PostgreSQL image ships no
 * `/bin/kill` (procps), so `docker exec <c> kill` fails to start, silently.
 * `pid` and `signal` are digits and a signal name, never free text.
 */
const killInContainer = (pid: string, signal: string): void => {
  const result = spawnSync('docker', ['exec', container, 'sh', '-c', `kill -${signal} ${pid}`], {
    stdio: 'ignore',
    env: dockerEnv,
  })
  if (result.status !== 0) {
    console.error(
      `[reference-exec] could not send ${signal} to pid ${pid} in ${container.slice(0, 12)}`
    )
  }
}

// A server an earlier test could not stop (its stand-in was SIGKILLed).
for (const stale of readdirSync(registry)) {
  if (!/^\d+$/.test(stale)) continue
  killInContainer(stale, 'KILL')
  rmSync(join(registry, stale), { force: true })
  console.error(
    `[reference-exec] killed a server left by an earlier test (pid ${stale} in ${container.slice(0, 12)})`
  )
}

const names = Object.keys(process.env).filter(
  (name) => !NOT_PASSED.has(name) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
)
const user = `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`
const child = spawn(
  'docker',
  [
    'exec',
    '--interactive',
    '--user',
    user,
    ...names.flatMap((name) => ['--env', name]),
    container,
    'sh',
    '-c',
    `echo "${PID_MARKER}$$" >&2; exec "$@"`,
    'sh',
    ...command,
  ],
  { stdio: ['ignore', 'inherit', 'pipe'], env: dockerEnv }
)

let serverPid: string | undefined
let pendingSignal: string | undefined
let stderrHead = ''

child.stderr?.on('data', (chunk: Buffer) => {
  if (serverPid !== undefined) {
    process.stderr.write(chunk)
    return
  }
  stderrHead += chunk.toString('utf8')
  const match = new RegExp(`${PID_MARKER}(\\d+)\\r?\\n`).exec(stderrHead)
  if (match === null) return
  serverPid = match[1]
  writeFileSync(join(registry, serverPid ?? ''), '')
  const rest = stderrHead.slice(match.index + match[0].length)
  if (rest !== '') process.stderr.write(rest)
  if (pendingSignal !== undefined && serverPid !== undefined) {
    killInContainer(serverPid, pendingSignal)
  }
})

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(signal, () => {
    const name = signal.slice(3)
    if (serverPid === undefined) pendingSignal = name
    else killInContainer(serverPid, name)
  })
}

child.on('exit', (code, signal) => {
  if (serverPid !== undefined) rmSync(join(registry, serverPid), { force: true })
  process.exit(code ?? (signal === null ? 1 : 128))
})
