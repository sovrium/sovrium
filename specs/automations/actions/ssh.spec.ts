/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { Server, utils } from 'ssh2'
import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import {
  REFUSED_ON_MAIL,
  callsOnHook,
  callsOnMail,
  scriptBothWays,
  scriptRelayEnv,
  scriptRelayEnvKey,
} from '@/specs/helpers/script-on-received-mail'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the `ssh/command` step: a command fixed in the config, run on
 * a declared host over SSH.
 *
 * User Story: US-AUTOMATIONS-ACTIONS-SSH
 *   (docs/user-stories/as-developer/automations/actions/ssh.md)
 * Source: src/domain/models/app/automations/actions/ssh/command.ts
 *         src/domain/models/app/connections/ssh.ts
 *
 * A furniture maker archives each approved invoice with a script on its own file server. The
 * server is an SSH server written here on `ssh2`'s `Server`, started per test with a fresh host
 * key: it runs nothing, it records every command line, input, signal and closed session it
 * receives and answers from a script. ssh2's `Server` drops a signal request on a session whose
 * input is already closed, and the engine closes the input at once, so the double also reads
 * signal requests off the wire from ssh2's debug output, which ssh2 writes before it drops the
 * request. The SFTP double of the harness has no command half.
 *
 * It stays on spawned servers: the private-network lift and the disabled-actions switch are
 * environment variables the server reads at boot, one criterion is a boot refusal and one reads
 * the server's output.
 */

const ARCHIVER = 'archiver'
const COMMAND = '/opt/archive/store-invoice.sh --compress'

// ─── The in-spec SSH command host ───────────────────────────────────────────

interface Reply {
  readonly stdout?: string
  readonly stderr?: string
  readonly exitCode?: number
  /** Never exit: the session stays open until the client closes it. */
  readonly hang?: boolean
}

interface RecordedCommand {
  readonly command: string
  stdin: string
  readonly signals: string[]
  closed: boolean
}

interface CommandHost {
  readonly host: string
  readonly port: number
  readonly hostKeyFingerprint: string
  /** A fingerprint of another key: what a host that is not the declared one presents. */
  readonly otherFingerprint: string
  readonly clientPrivateKey: string
  readonly allowListEntry: string
  readonly commands: RecordedCommand[]
  readonly authAttempts: string[]
  connections(): number
  stop(): Promise<void>
}

const fingerprintOf = (publicKeyLine: string): string => {
  const parsed = utils.parseKey(publicKeyLine)
  if (parsed instanceof Error) throw parsed
  const key = Array.isArray(parsed) ? parsed[0]! : parsed
  return `SHA256:${createHash('sha256').update(key.getPublicSSH()).digest('base64').replace(/=+$/, '')}`
}

/** A fresh ed25519 pair whose halves both parse (ssh2 1.17 sometimes drops a leading zero). */
const ed25519 = (): { privateKey: string; publicKey: string } => {
  for (let attempt = 0; attempt < 32; attempt++) {
    const pair = utils.generateKeyPairSync('ed25519')
    const pub = utils.parseKey(pair.public)
    const priv = utils.parseKey(pair.private)
    if (pub instanceof Error || priv instanceof Error) continue
    const a = (Array.isArray(pub) ? pub[0]! : pub).getPublicSSH()
    const b = (Array.isArray(priv) ? priv[0]! : priv).getPublicSSH()
    if (a.equals(b)) return { privateKey: pair.private, publicKey: pair.public }
  }
  throw new Error('could not generate a well-formed ed25519 key pair')
}

async function startCommandHost(reply: (command: string) => Reply): Promise<CommandHost> {
  const hostKey = ed25519()
  const otherKey = ed25519()
  const clientKey = ed25519()
  const clientPublic = utils.parseKey(clientKey.publicKey)
  if (clientPublic instanceof Error) throw clientPublic
  const accepted = Array.isArray(clientPublic) ? clientPublic[0]! : clientPublic
  const commands: RecordedCommand[] = []
  const authAttempts: string[] = []
  const sockets = new Set<Socket>()
  let connections = 0
  // A signal is recorded once per command, whether ssh2 delivers it as an
  // event or the double reads it off the wire.
  const recordSignal = (recorded: RecordedCommand | undefined, name: string): void => {
    if (recorded !== undefined && !recorded.signals.includes(name)) recorded.signals.push(name)
  }
  const debug = (line: string): void => {
    const signal = /Inbound: CHANNEL_REQUEST \(r:\d+, signal: ([A-Z0-9]+)\)/.exec(line)?.[1]
    if (signal !== undefined) recordSignal(commands.at(-1), signal)
  }

  const ssh = new Server({ hostKeys: [hostKey.privateKey], debug }, (client) => {
    client.on('authentication', (ctx) => {
      authAttempts.push(`${ctx.username}:${ctx.method}`)
      if (ctx.method !== 'publickey' || ctx.username !== ARCHIVER) return ctx.reject(['publickey'])
      if (!ctx.key.data.equals(accepted.getPublicSSH())) return ctx.reject(['publickey'])
      if (ctx.signature === undefined) return ctx.accept()
      return ctx.blob !== undefined && accepted.verify(ctx.blob, ctx.signature, ctx.hashAlgo)
        ? ctx.accept()
        : ctx.reject(['publickey'])
    })
    client.on('ready', () => {
      client.on('session', (acceptSession) => {
        const session = acceptSession()
        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec()
          const recorded: RecordedCommand = {
            command: info.command,
            stdin: '',
            signals: [],
            closed: false,
          }
          commands.push(recorded)
          stream.on('data', (chunk: Buffer) => {
            recorded.stdin += chunk.toString('utf8')
          })
          stream.on('close', () => {
            recorded.closed = true
          })
          session.on('signal', (_accept, _rejectSignal, signal) => {
            recordSignal(recorded, signal.name)
          })
          const answer = reply(info.command)
          if (answer.hang === true) return
          stream.on('end', () => {
            if (answer.stdout !== undefined) stream.write(answer.stdout)
            if (answer.stderr !== undefined) stream.stderr.write(answer.stderr)
            stream.exit(answer.exitCode ?? 0)
            stream.end()
          })
        })
      })
    })
    client.on('close', () => {
      const last = commands.at(-1)
      if (last !== undefined) last.closed = true
    })
    client.on('error', () => undefined)
  })

  const tcp = createServer((socket) => {
    connections += 1
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    ssh.injectSocket(socket)
  })
  await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', () => resolve()))
  const { port } = tcp.address() as AddressInfo

  return {
    host: '127.0.0.1',
    port,
    hostKeyFingerprint: fingerprintOf(hostKey.publicKey),
    otherFingerprint: fingerprintOf(otherKey.publicKey),
    clientPrivateKey: clientKey.privateKey,
    allowListEntry: `127.0.0.1:${String(port)}`,
    commands,
    authAttempts,
    connections: () => connections,
    stop: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => tcp.close(() => resolve()))
    },
  }
}

// ─── The app ────────────────────────────────────────────────────────────────

/** One word for the POSIX shell, as `ssh/command` must quote it. */
const posixWord = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`

const manual = { type: 'manual' as const, requiredRole: 'admin' }

const archiveStep = (props: Record<string, unknown> = {}) => ({
  name: 'archive',
  type: 'ssh' as const,
  operator: 'command' as const,
  props: {
    connection: 'archive-host',
    command: COMMAND,
    args: ['{{trigger.data.number}}', '{{trigger.data.customer}}'],
    ...props,
  },
})

const archiveApp = (
  host: Pick<CommandHost, 'host' | 'port' | 'hostKeyFingerprint'>,
  automations: ReadonlyArray<Record<string, unknown>> = [
    { name: 'archive-invoice', trigger: manual, actions: [archiveStep()] },
  ],
  actions: ReadonlyArray<Record<string, unknown>> = []
) =>
  ({
    name: 'atelier-lefort',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    env: [{ key: 'ARCHIVE_HOST_KEY', secret: true }],
    connections: [
      {
        name: 'archive-host',
        type: 'ssh' as const,
        props: {
          host: host.host,
          port: host.port,
          username: ARCHIVER,
          privateKey: '$env.ARCHIVE_HOST_KEY',
          hostKeyFingerprint: host.hostKeyFingerprint,
        },
      },
    ],
    ...(actions.length === 0 ? {} : { actions }),
    automations,
  }) as const

const hostEnv = (host: CommandHost, extra: Record<string, string> = {}) => ({
  ARCHIVE_HOST_KEY: host.clientPrivateKey,
  ...extra,
})

interface Desk {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
}

interface StepRow {
  readonly actionName: string
  readonly status: string
  readonly output: Record<string, unknown> | null
  readonly error: unknown
}

/** Start one automation by hand and answer its run, once ended, with its `archive` step. */
async function runAutomation(desk: Desk, automation: string, data: Record<string, unknown>) {
  const started = await desk.request.post(`/api/automations/${automation}/trigger`, { data })
  expect([200, 202], automation).toContain(started.status())
  await expect
    .poll(async () => (await getLatestRunByName(desk.executeQuery, automation)).status, {
      timeout: 30_000,
    })
    .toMatch(/^(completed|failed|exhausted)$/)
  const run = await getLatestRunByName(desk.executeQuery, automation)
  const steps = (await findRunSteps(desk.executeQuery, run.id)) as unknown as StepRow[]
  const step = steps.find((candidate) => candidate.actionName === 'archive')
  return { run, steps, step, error: String(step?.error ?? '') }
}

type Fixtures = {
  readonly startServerWithSchema: (app: never, options?: never) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: { email: string }) => Promise<unknown>
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
}

/** Boot the archiving app against a host and sign its administrator in. */
async function bootDesk(
  fixtures: Fixtures,
  host: CommandHost,
  options: {
    automations?: ReadonlyArray<Record<string, unknown>>
    actions?: ReadonlyArray<Record<string, unknown>>
    env?: Record<string, string>
  } = {},
  fresh = false
): Promise<Desk> {
  await fixtures.startServerWithSchema(
    archiveApp(host, options.automations, options.actions) as never,
    { env: hostEnv(host, options.env), ...(fresh ? { freshDatabase: true } : {}) } as never
  )
  await fixtures.createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })
  return { request: fixtures.request, executeQuery: fixtures.executeQuery }
}

// ─── Criteria, one helper each, shared by the @spec tests and the regression ─

async function expectCommandRunsAndIsRecorded(desk: Desk, host: CommandHost) {
  // WHEN: the archiving automation runs for invoice INV-2026-0042
  const { run, step } = await runAutomation(desk, 'archive-invoice', {
    number: 'INV-2026-0042',
    customer: 'Scierie du Hainaut',
  })

  // THEN: the host ran the declared command once, with the invoice's words
  expect(run.status).toBe('completed')
  expect(host.commands.map((recorded) => recorded.command)).toEqual([
    `${COMMAND} 'INV-2026-0042' 'Scierie du Hainaut'`,
  ])

  // AND: the step keeps the exit code, both outputs and how long it ran
  expect(step?.output).toMatchObject({
    exitCode: 0,
    stdout: 'stored INV-2026-0042\n',
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
  })
  expect(typeof step?.output?.['durationMs']).toBe('number')
}

const HOSTILE_CUSTOMER = `Dupont & Fils; rm -rf /tmp/x $(id) \`whoami\` "dit" 'l'atelier' | tee *`

async function expectArgumentsQuotedAsWords(desk: Desk, host: CommandHost) {
  // WHEN: the customer's name holds every character the shell reads as code
  const { run } = await runAutomation(desk, 'archive-invoice', {
    number: 'INV-2026-0043',
    customer: HOSTILE_CUSTOMER,
  })

  // THEN: the host received the command and two quoted words, nothing else
  expect(run.status).toBe('completed')
  const received = host.commands.at(-1)?.command ?? ''
  expect(received).toBe(`${COMMAND} ${posixWord('INV-2026-0043')} ${posixWord(HOSTILE_CUSTOMER)}`)

  // AND: a POSIX shell reading that line hands the program the name as written
  const words = execFileSync(
    '/bin/sh',
    ['-c', `set -- ${received.slice(COMMAND.length + 1)}; printf '%s\\0' "$@"`],
    { encoding: 'utf8' }
  )
    .split('\0')
    .filter((word, index, all) => index < all.length - 1)
  expect(words).toEqual(['INV-2026-0043', HOSTILE_CUSTOMER])
}

async function expectInputAsJsonLine(desk: Desk, host: CommandHost) {
  // WHEN: the automation passes the invoice's total and approver as input
  const { run } = await runAutomation(desk, 'archive-with-input', {
    number: 'INV-2026-0044',
    total: '1250.50',
  })

  // THEN: the command read one line of JSON, its templates rendered
  expect(run.status).toBe('completed')
  const stdin = host.commands.at(-1)?.stdin ?? ''
  expect(stdin.endsWith('\n')).toBe(true)
  expect(stdin.trimEnd().includes('\n')).toBe(false)
  expect(JSON.parse(stdin)).toEqual({
    invoice: 'INV-2026-0044',
    total: '1250.50',
    approvedBy: 'claire.duval@atelier-lefort.example',
  })
}

const withInput = {
  name: 'archive-with-input',
  trigger: manual,
  actions: [
    archiveStep({
      args: ['{{trigger.data.number}}'],
      stdin: {
        invoice: '{{trigger.data.number}}',
        total: '{{trigger.data.total}}',
        approvedBy: 'claire.duval@atelier-lefort.example',
      },
    }),
  ],
}

async function expectExitCodesDecideTheOutcome(desk: Desk) {
  // WHEN: the script answers 3 (already archived) to a step accepting only 0
  const strict = await runAutomation(desk, 'archive-invoice', {
    number: 'INV-2026-0003',
    customer: 'Quincaillerie Morel',
  })

  // THEN: the step failed, keeping the exit code and what the script said
  expect(strict.run.status).toBe('failed')
  expect(strict.step?.status).toBe('failed')
  expect(JSON.stringify(strict.step)).toContain('already archived: INV-2026-0003')
  expect(strict.error).toContain('3')

  // WHEN: the same answer reaches a step that lists 3 as success
  const lenient = await runAutomation(desk, 'archive-tolerant', {
    number: 'INV-2026-0003',
    customer: 'Quincaillerie Morel',
  })

  // THEN: that step succeeded, with exit code 3 recorded
  expect(lenient.run.status).toBe('completed')
  expect(lenient.step?.output).toMatchObject({ exitCode: 3 })
}

const tolerant = {
  name: 'archive-tolerant',
  trigger: manual,
  actions: [archiveStep({ okExitCodes: [0, 3] })],
}

async function expectUnknownHostKeyStopsBeforeSignIn(fixtures: Fixtures, host: CommandHost) {
  // GIVEN: the app declaring the host with another key's fingerprint
  await fixtures.startServerWithSchema(
    archiveApp({ ...host, hostKeyFingerprint: host.otherFingerprint }) as never,
    { env: hostEnv(host), freshDatabase: true } as never
  )
  await fixtures.createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })
  const desk = { request: fixtures.request, executeQuery: fixtures.executeQuery }
  const attemptsBefore = host.authAttempts.length
  const commandsBefore = host.commands.length

  // WHEN: the archiving automation runs
  const { run, error } = await runAutomation(desk, 'archive-invoice', {
    number: 'INV-2026-0045',
    customer: 'Scierie du Hainaut',
  })

  // THEN: it failed on the host key, and no sign-in or command reached the host
  expect(run.status).toBe('failed')
  expect(error.toLowerCase()).toContain('host key')
  expect(host.authAttempts).toHaveLength(attemptsBefore)
  expect(host.commands).toHaveLength(commandsBefore)
}

async function expectTimeoutSignalsAndCloses(desk: Desk, host: CommandHost) {
  // WHEN: a step with a 2-second timeout runs a command that never exits
  const startedAt = Date.now()
  const { run, error } = await runAutomation(desk, 'archive-hanging', {
    number: 'INV-2026-HANG',
    customer: 'Scierie du Hainaut',
  })

  // THEN: it failed as timed out, well before the poll's own limit
  expect(run.status).toBe('failed')
  expect(error.toLowerCase()).toContain('timed out')
  expect(Date.now() - startedAt).toBeLessThan(15_000)

  // AND: the command was sent TERM and its session closed
  const recorded = host.commands.find((candidate) => candidate.command.includes('INV-2026-HANG'))
  await expect.poll(() => recorded?.closed).toBe(true)
  expect(recorded?.signals).toContain('TERM')
}

const hanging = {
  name: 'archive-hanging',
  trigger: manual,
  actions: [archiveStep({ timeout: 2000 })],
}

async function expectOutputCutAtOneMebibyte(desk: Desk) {
  // WHEN: the script prints 1.5 MiB on its output and a short line on its errors
  const { run, step } = await runAutomation(desk, 'archive-invoice', {
    number: 'INV-2026-LONG',
    customer: 'Scierie du Hainaut',
  })

  // THEN: the step succeeded on its exit code
  expect(run.status).toBe('completed')

  // AND: the output was cut at 1 MiB and marked, the short error kept whole
  const output = step?.output ?? {}
  expect(Buffer.byteLength(String(output['stdout']), 'utf8')).toBe(1_048_576)
  expect(output['stdoutTruncated']).toBe(true)
  expect(output['stderr']).toBe('warning: large listing\n')
  expect(output['stderrTruncated']).toBe(false)
}

async function expectPrivateHostRefusedUnlessListed(fixtures: Fixtures, host: CommandHost) {
  // GIVEN: the app with the private-network lift blanked
  const connectionsBefore = host.connections()
  const refusedDesk = await bootDesk(
    fixtures,
    host,
    { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } },
    true
  )

  // WHEN: the archiving automation runs against the host on 127.0.0.1
  const refused = await runAutomation(refusedDesk, 'archive-invoice', {
    number: 'INV-2026-0046',
    customer: 'Scierie du Hainaut',
  })

  // THEN: it failed with the unreachable message, and the host saw no connection
  expect(refused.run.status).toBe('failed')
  expect(refused.error.toLowerCase()).toContain('unreachable')
  expect(host.connections()).toBe(connectionsBefore)

  // GIVEN: the same app with the host and port listed
  const listedDesk = await bootDesk(
    fixtures,
    host,
    {
      env: {
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: host.allowListEntry,
      },
    },
    true
  )

  // WHEN / THEN: the same step goes through
  const allowed = await runAutomation(listedDesk, 'archive-invoice', {
    number: 'INV-2026-0046',
    customer: 'Scierie du Hainaut',
  })
  expect(allowed.run.status).toBe('completed')
  expect(host.connections()).toBeGreaterThan(connectionsBefore)
}

async function expectUnlistedHostRefused(fixtures: Fixtures, host: CommandHost) {
  const invoice = { number: 'INV-2026-0047', customer: 'Scierie du Hainaut' }

  // GIVEN: the app on a server whose operator lists the payment partner alone
  const connectionsBefore = host.connections()
  const refusedDesk = await bootDesk(
    fixtures,
    host,
    { env: { SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.payments.example' } },
    true
  )

  // WHEN: the archiving automation runs
  const refused = await runAutomation(refusedDesk, 'archive-invoice', invoice)

  // THEN: it failed with the unreachable message, and the host saw no connection
  expect(refused.run.status).toBe('failed')
  expect(refused.error.toLowerCase()).toContain('unreachable')
  expect(host.connections()).toBe(connectionsBefore)

  // GIVEN: the same app with the address of the archive host listed
  const listedDesk = await bootDesk(
    fixtures,
    host,
    { env: { SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.payments.example,127.0.0.1' } },
    true
  )

  // WHEN / THEN: the same step goes through
  const allowed = await runAutomation(listedDesk, 'archive-invoice', invoice)
  expect(allowed.run.status).toBe('completed')
  expect(host.connections()).toBeGreaterThan(connectionsBefore)
}

async function expectValidateRefusals() {
  // GIVEN: a valid app, and three apps each holding one refused step
  const connections = [
    {
      name: 'archive-host',
      type: 'ssh',
      props: {
        host: 'archive.atelier-lefort.example',
        username: ARCHIVER,
        privateKey: '$env.ARCHIVE_HOST_KEY',
        hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
      },
    },
    {
      name: 'carrier-sftp',
      type: 'sftp',
      props: {
        host: 'sftp.carrier.example',
        username: 'acme-orders',
        password: '$env.CARRIER_SFTP_PASSWORD',
        hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
      },
    },
  ]
  const env = [
    { key: 'ARCHIVE_HOST_KEY', secret: true },
    { key: 'CARRIER_SFTP_PASSWORD', secret: true },
    { key: 'ARCHIVE_TOKEN', secret: true },
  ]
  const appWith = (automation: Record<string, unknown>) =>
    JSON.stringify({ name: 'atelier-lefort', env, connections, automations: [automation] })
  const valid = await createTempConfigFile(
    appWith({ name: 'archive-invoice', trigger: manual, actions: [archiveStep()] }),
    'json'
  )
  const refused = await Promise.all(
    [
      {
        name: 'archive-from-webhook',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [archiveStep({ args: ['{{trigger.data.body.number}}'] })],
      },
      {
        name: 'archive-with-token',
        trigger: manual,
        actions: [archiveStep({ args: ['$env.ARCHIVE_TOKEN', '{{trigger.data.number}}'] })],
      },
      {
        name: 'archive-over-sftp',
        trigger: manual,
        actions: [archiveStep({ connection: 'carrier-sftp' })],
      },
    ].map(async (automation) => ({
      automation: String(automation.name),
      config: await createTempConfigFile(appWith(automation), 'json'),
    }))
  )
  try {
    // WHEN: the valid app is validated
    // THEN: it passes, so each refusal below is the one under test
    expect((await captureCliCommand('validate', [valid])).exitCode).toBe(0)

    for (const { automation, config } of refused) {
      // WHEN: each refused app is validated
      const result = await captureCliCommand('validate', [config])

      // THEN: it is refused, naming the automation and the step
      expect(result.exitCode, automation).not.toBe(0)
      const said = `${result.stdout}${result.stderr}`
      expect(said).toContain(automation)
      expect(said).toContain('archive')
    }
  } finally {
    await cleanupTempConfigFile(valid)
    for (const { config } of refused) await cleanupTempConfigFile(config)
  }
}

/**
 * The SSH command of an automation a stranger may start receives only what the config wrote. The
 * rule follows the value, not the word `trigger` in a template: a value can reach an argument
 * through a public function endpoint, through a second automation, through a sign-up, through an
 * earlier step, or through `this`, none of which names it.
 */
async function expectOpenCallersPassOnlyLiterals() {
  // GIVEN: the archive host's connection and the apps around it
  const connections = [
    {
      name: 'archive-host',
      type: 'ssh',
      props: {
        host: 'archive.atelier-lefort.example',
        username: ARCHIVER,
        privateKey: '$env.ARCHIVE_HOST_KEY',
        hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
      },
    },
  ]
  const env = [
    { key: 'ARCHIVE_HOST_KEY', secret: true },
    { key: 'PARTNER_ARCHIVE_TOKEN', secret: true },
  ]
  const appWith = (automations: ReadonlyArray<Record<string, unknown>>) =>
    JSON.stringify({
      name: 'atelier-lefort',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      env,
      connections,
      automations,
    })
  const publicEndpoint = {
    type: 'webhook',
    method: 'POST',
    path: 'archive/request',
    auth: { type: 'public' },
  }
  const accepted = [
    {
      what: 'an administrator starting the command by hand with the invoice she typed',
      automations: [{ name: 'archive-invoice', trigger: manual, actions: [archiveStep()] }],
    },
    {
      what: 'a partner signing each request with the token the team gave it',
      automations: [
        {
          name: 'archive-for-partner',
          trigger: {
            type: 'webhook',
            method: 'POST',
            auth: { type: 'bearer', token: '$env.PARTNER_ARCHIVE_TOKEN' },
          },
          actions: [archiveStep({ args: ['{{trigger.data.body.number}}'] })],
        },
      ],
    },
    {
      what: 'a public endpoint running the command with arguments the config fixes',
      automations: [
        {
          name: 'archive-nightly-batch',
          trigger: publicEndpoint,
          actions: [archiveStep({ args: ['--batch', 'nightly'] })],
        },
      ],
    },
  ]
  const refused = [
    {
      what: 'a public function endpoint passing its body as an argument',
      automation: 'archive-on-request',
      automations: [
        {
          name: 'archive-on-request',
          trigger: publicEndpoint,
          actions: [archiveStep({ args: ['{{trigger.data.body.number}}'] })],
        },
      ],
    },
    {
      what: 'an open webhook handing its body to a second automation that runs the command',
      automation: 'archive-called',
      automations: [
        {
          name: 'archive-relay',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [
            {
              name: 'handOver',
              type: 'automation',
              operator: 'call',
              props: {
                name: 'archive-called',
                mode: 'sync',
                inputData: { number: '{{trigger.data.body.number}}' },
              },
            },
          ],
        },
        {
          name: 'archive-called',
          trigger: { type: 'automation-call' },
          actions: [archiveStep({ args: ['{{trigger.data.number}}'] })],
        },
      ],
    },
    {
      what: 'a sign-up passing the new account to the command',
      automation: 'archive-new-account',
      automations: [
        {
          name: 'archive-new-account',
          trigger: { type: 'auth', events: ['signUp'] },
          actions: [archiveStep({ args: ['{{trigger.data.user.email}}'] })],
        },
      ],
    },
    {
      what: 'an open webhook whose body reaches the argument through an earlier step',
      automation: 'archive-picked',
      automations: [
        {
          name: 'archive-picked',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [
            {
              name: 'pick',
              type: 'data',
              operator: 'set',
              props: { fields: { number: '{{trigger.data.body.number}}' } },
            },
            archiveStep({ args: ['{{steps.pick.result.number}}'] }),
          ],
        },
      ],
    },
    {
      what: 'an open webhook whose body reaches the argument through `this`',
      automation: 'archive-each',
      automations: [
        {
          name: 'archive-each',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [archiveStep({ args: ['{{#each this}}{{this}} {{/each}}'] })],
        },
      ],
    },
    {
      what: 'an open webhook whose body reaches the input',
      automation: 'archive-with-input',
      automations: [
        {
          name: 'archive-with-input',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [archiveStep({ args: [], stdin: { invoice: '{{lookup this "body"}}' } })],
        },
      ],
    },
  ]
  const acceptedFiles = await Promise.all(
    accepted.map(async ({ what, automations }) => ({
      what,
      config: await createTempConfigFile(appWith(automations), 'json'),
    }))
  )
  const refusedFiles = await Promise.all(
    refused.map(async ({ what, automation, automations }) => ({
      what,
      automation,
      config: await createTempConfigFile(appWith(automations), 'json'),
    }))
  )
  try {
    for (const { what, config } of acceptedFiles) {
      // WHEN: each app whose command receives only what a trusted caller or the config chose is validated
      const result = await captureCliCommand('validate', [config])

      // THEN: it passes, so each refusal below is the one under test
      expect(result.exitCode, `${what}\n${result.stdout}${result.stderr}`).toBe(0)
    }
    for (const { what, automation, config } of refusedFiles) {
      // WHEN: each app whose command would receive a value a stranger chose is validated
      const result = await captureCliCommand('validate', [config])

      // THEN: it is refused, naming the automation and the step that runs the command
      expect(result.exitCode, what).not.toBe(0)
      const said = `${result.stdout}${result.stderr}`
      expect(said, what).toContain(`Step 'archive' of automation '${automation}'`)
      expect(said, what).toContain('anyone')
    }
  } finally {
    for (const { config } of [...acceptedFiles, ...refusedFiles]) {
      await cleanupTempConfigFile(config)
    }
  }
}

/** The agent filing archiving jobs, with the record tools and the trigger a case gives it. */
const clerk = (actions: readonly string[], trigger: unknown) => ({
  name: 'filing-clerk',
  role: 'admin',
  systemPrompt: 'You file the archiving jobs the team asks for.',
  tools: { tables: ['jobs'], actions },
  permissions: { type: 'agent', trigger },
})

/**
 * The roads that reach a run without naming its trigger: a page button that
 * presses a manual automation declaring no role, and an AI agent that writes
 * the table a record trigger watches. Each is open when a stranger can take it.
 */
async function expectEveryRoadToTheRunCounts() {
  // GIVEN: the archive host, the jobs table only administrators may write, and an agent
  const connections = [
    {
      name: 'archive-host',
      type: 'ssh',
      props: {
        host: 'archive.atelier-lefort.example',
        username: ARCHIVER,
        privateKey: '$env.ARCHIVE_HOST_KEY',
        hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
      },
    },
  ]
  const jobs = {
    id: 1,
    name: 'jobs',
    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    permissions: { read: ['admin'], create: ['admin'] },
  }
  const pageWith = (access: unknown) => ({
    name: 'archive-desk',
    path: '/archive',
    meta: { lang: 'en-GB', title: 'Archive', description: 'Archive an invoice' },
    ...(access === undefined ? {} : { access }),
    components: [
      {
        type: 'button',
        content: 'Archive',
        action: { type: 'automation', name: 'archive-pressed' },
      },
    ],
  })
  const pressed = (trigger: Record<string, unknown>) => ({
    name: 'archive-pressed',
    trigger,
    actions: [archiveStep({ args: ['{{trigger.input.number}}'] })],
  })
  const onNewJob = {
    name: 'archive-new-job',
    trigger: { type: 'record', table: 'jobs', events: ['create'] },
    actions: [archiveStep({ args: ['{{trigger.data.record.title}}'] })],
  }
  const askedByWebhook = {
    name: 'file-by-request',
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'file',
        type: 'ai',
        operator: 'agent',
        props: { agent: 'filing-clerk', task: 'File the job {{trigger.data.body.title}}' },
      },
    ],
  }
  const nightly = {
    name: 'file-nightly',
    trigger: { type: 'cron', expression: '0 2 * * *' },
    actions: [
      {
        name: 'file',
        type: 'ai',
        operator: 'agent',
        props: { agent: 'filing-clerk', task: 'File the jobs left from today' },
      },
    ],
  }
  const appWith = (parts: Record<string, unknown>) =>
    JSON.stringify({
      name: 'atelier-lefort',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      env: [{ key: 'ARCHIVE_HOST_KEY', secret: true }],
      connections,
      tables: [jobs],
      ...parts,
    })
  const accepted = [
    {
      what: 'a page only administrators open presses the automation',
      config: appWith({
        automations: [pressed({ type: 'manual' })],
        pages: [pageWith(['admin'])],
      }),
    },
    {
      what: 'a public page presses an automation declaring the admin role',
      config: appWith({
        automations: [pressed({ type: 'manual', requiredRole: 'admin' })],
        pages: [pageWith(undefined)],
      }),
    },
    {
      what: 'an agent that only reads the jobs is asked by an open webhook',
      config: appWith({
        agents: [clerk(['record.read', 'record.list'], 'none')],
        automations: [askedByWebhook, onNewJob],
      }),
    },
    {
      what: 'an agent that adds jobs runs only on a schedule',
      config: appWith({
        agents: [clerk(['record.create'], 'none')],
        automations: [nightly, onNewJob],
      }),
    },
  ]
  const refused = [
    {
      what: 'a public page presses an automation declaring no role',
      automation: 'archive-pressed',
      config: appWith({
        automations: [pressed({ type: 'manual' })],
        pages: [pageWith(undefined)],
      }),
    },
    {
      what: 'a page any signed-in account opens presses an automation declaring no role',
      automation: 'archive-pressed',
      config: appWith({
        automations: [pressed({ type: 'manual' })],
        pages: [pageWith({ require: 'authenticated', redirectTo: '/login' })],
      }),
    },
    {
      what: 'an open webhook asks an agent that adds jobs, and a new job runs the command',
      automation: 'archive-new-job',
      config: appWith({
        agents: [clerk(['record.create'], 'none')],
        automations: [askedByWebhook, onNewJob],
      }),
    },
    {
      what: 'any signed-in account may ask an agent that adds jobs, and a new job runs the command',
      automation: 'archive-new-job',
      config: appWith({
        agents: [clerk(['record.create'], 'authenticated')],
        automations: [onNewJob],
      }),
    },
  ]
  const acceptedFiles = await Promise.all(
    accepted.map(async ({ what, config }) => ({
      what,
      file: await createTempConfigFile(config, 'json'),
    }))
  )
  const refusedFiles = await Promise.all(
    refused.map(async ({ what, automation, config }) => ({
      what,
      automation,
      file: await createTempConfigFile(config, 'json'),
    }))
  )
  try {
    for (const { what, file } of acceptedFiles) {
      // WHEN: each app whose command is reached only by the team is validated
      const result = await captureCliCommand('validate', [file])

      // THEN: it passes, so each refusal below is the one under test
      expect(result.exitCode, `${what}\n${result.stdout}${result.stderr}`).toBe(0)
    }
    for (const { what, automation, file } of refusedFiles) {
      // WHEN: each app whose command a stranger reaches by a page or an agent is validated
      const result = await captureCliCommand('validate', [file])

      // THEN: it is refused, naming the automation and the step that runs the command
      expect(result.exitCode, `${what}\n${result.stdout}${result.stderr}`).not.toBe(0)
      const said = `${result.stdout}${result.stderr}`
      expect(said, what).toContain(`Step 'archive' of automation '${automation}'`)
      expect(said, what).toContain('anyone')
    }
  } finally {
    for (const { file } of [...acceptedFiles, ...refusedFiles]) {
      await cleanupTempConfigFile(file)
    }
  }
}

/** The archiving app, `trigger` on its automation, its open page drawing `component`. */
const archiveDeskDrawing = (trigger: Record<string, unknown>, component: unknown) =>
  JSON.stringify({
    name: 'atelier-lefort',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    env: [{ key: 'ARCHIVE_HOST_KEY', secret: true }],
    connections: [archiveHostConnection],
    tables: [
      {
        id: 1,
        name: 'jobs',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: ['admin'], create: ['admin'] },
      },
    ],
    automations: [
      {
        name: 'archive-pressed',
        trigger: { type: 'manual', ...trigger },
        actions: [archiveStep({ args: ['{{trigger.input.number}}'] })],
      },
    ],
    pages: [
      {
        name: 'archive-desk',
        path: '/archive',
        meta: { lang: 'en-GB', title: 'Archive', description: 'Archive an invoice' },
        components: [component],
      },
    ],
  })

/**
 * A button counts wherever the page draws it: each place a component keeps other
 * components puts the same button on the page anyone may open. One in a card's
 * footer is the control, on the page itself before and after.
 */
async function expectAButtonCountsWhereverDrawn() {
  // GIVEN: the archiving automation, declaring no role or the admin one, and its button in each place
  const button = {
    type: 'button',
    content: 'Archive',
    action: { type: 'automation', name: 'archive-pressed' },
  }
  const group = { type: 'container', children: [button] }
  const drawn = [{ type: 'text', content: 'Invoice 2026-118' }]
  const jobs = { table: 'jobs', mode: 'list' }
  const places = [
    ["a card's footer", { type: 'card', title: 'Invoice', children: drawn, footer: [button] }],
    [
      "a container in a card's footer",
      { type: 'card', title: 'Invoice', children: drawn, footer: [group] },
    ],
    ["a container in an item's media", { type: 'item', title: 'Invoice', media: group }],
    [
      'a container in the cards of a gallery',
      { type: 'gallery', dataSource: jobs, galleryCard: { children: [group] } },
    ],
  ] as const
  for (const [place, component] of places) {
    const team = await createTempConfigFile(
      archiveDeskDrawing({ requiredRole: 'admin' }, component),
      'json'
    )
    const open = await createTempConfigFile(archiveDeskDrawing({}, component), 'json')
    try {
      // WHEN: the app is validated with the admin role declared, then with no role
      const accepted = await captureCliCommand('validate', [team])
      const refused = await captureCliCommand('validate', [open])

      // THEN: the first passes, and the second is refused naming the automation, the step and the page
      expect(accepted.exitCode, `${place}\n${accepted.stdout}${accepted.stderr}`).toBe(0)
      const said = `${refused.stdout}${refused.stderr}`
      expect(refused.exitCode, `${place}\n${said}`).not.toBe(0)
      expect(said, place).toContain("Step 'archive' of automation 'archive-pressed'")
      expect(said, place).toContain("a control on page 'archive-desk', which anyone may open")
    } finally {
      await cleanupTempConfigFile(team)
      await cleanupTempConfigFile(open)
    }
  }
}

// ─── Steps reached through a template or a called automation ────────────────

/** The archive host's connection, for the apps validated without a server. */
const archiveHostConnection = {
  name: 'archive-host',
  type: 'ssh',
  props: {
    host: 'archive.atelier-lefort.example',
    username: ARCHIVER,
    privateKey: '$env.ARCHIVE_HOST_KEY',
    hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
  },
}

/** The jobs table: only administrators may read or add a job. */
const adminOnlyJobs = {
  id: 1,
  name: 'jobs',
  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
  permissions: { read: ['admin'], create: ['admin'] },
}

/** An app of the archive desk around `parts` (templates, automations, tables). */
const deskWith = (parts: Record<string, unknown>) =>
  JSON.stringify({
    name: 'atelier-lefort',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    env: [
      { key: 'ARCHIVE_HOST_KEY', secret: true },
      { key: 'ARCHIVE_TOKEN', secret: true },
      { key: 'PARTNER_ARCHIVE_TOKEN', secret: true },
    ],
    connections: [archiveHostConnection],
    ...parts,
  })

/** The archiving template: the invoice number arrives as the variable `number`. */
const archiveTemplate = {
  name: 'archive-template',
  variables: { number: '' },
  action: archiveStep({ args: ['$number'] }),
}

/** A step running `template`, with the variables a caller passes it. */
const runTemplate = (template: string, vars?: Record<string, string>) => ({
  name: 'archiveIt',
  $ref: template,
  ...(vars === undefined ? {} : { $vars: vars }),
})

const openWebhook = { type: 'webhook', method: 'POST' }

interface Verdict {
  readonly what: string
  readonly config: string
  /** The names the refusal must say: the automation or template judged, and the one in between. */
  readonly names?: readonly string[]
  /** One more pattern the refusal must hold. */
  readonly says?: RegExp
}

/** Validate each accepted app (exit 0) and each refused app (not 0, naming what `names` lists). */
async function expectVerdicts(accepted: readonly Verdict[], refused: readonly Verdict[]) {
  const files = await Promise.all(
    [...accepted, ...refused].map(async (verdict) => ({
      ...verdict,
      file: await createTempConfigFile(verdict.config, 'json'),
    }))
  )
  try {
    for (const { what, file } of files.slice(0, accepted.length)) {
      // WHEN: each app the rule must accept is validated
      const result = await captureCliCommand('validate', [file])

      // THEN: it passes, so each refusal below is the one under test
      expect(result.exitCode, `${what}\n${result.stdout}${result.stderr}`).toBe(0)
    }
    for (const { what, file, names, says } of files.slice(accepted.length)) {
      // WHEN: each app the rule must refuse is validated
      const result = await captureCliCommand('validate', [file])

      // THEN: it is refused, naming what reached the step and what it went through
      const said = `${result.stdout}${result.stderr}`
      expect(result.exitCode, `${what}\n${said}`).not.toBe(0)
      for (const name of names ?? []) expect(said, what).toContain(name)
      if (says !== undefined) expect(said, what).toMatch(says)
    }
  } finally {
    for (const { file } of files) await cleanupTempConfigFile(file)
  }
}

/** An automation handing its body's number to the administrators' automation. */
const handOverToByHand = (trigger: Record<string, unknown>) => ({
  name: 'archive-relay',
  trigger,
  actions: [
    {
      name: 'handOver',
      type: 'automation',
      operator: 'call',
      props: {
        name: 'archive-by-hand',
        mode: 'sync',
        inputData: { number: '{{trigger.data.body.number}}' },
      },
    },
  ],
})

/**
 * A template is reused, so the open-trigger rule follows it: a command step
 * reached through a `$ref` (its variables substituted as a run substitutes
 * them), through a template inside a template, or through a call to an
 * automation only the team may start, is judged by who may start the
 * automation the run begins in. A table written through a template counts as
 * written, so a record event on it is open when the writer is.
 */
async function expectReachedStepsJudgedAsTheCaller() {
  // GIVEN: the archiving template, a relay template running it, and an
  // automation only administrators may start that passes run data to the command
  const relayTemplate = { name: 'relay-template', action: { $ref: 'archive-template' } }
  const byHand = {
    name: 'archive-by-hand',
    trigger: manual,
    actions: [archiveStep({ args: ['{{trigger.data.number}}'] })],
  }
  const fileJobTemplate = {
    name: 'file-job',
    variables: { title: '' },
    action: {
      name: 'addJob',
      type: 'record',
      operator: 'create',
      props: { table: 'jobs', data: { title: '$title' } },
    },
  }
  const onNewJob = {
    name: 'archive-new-job',
    trigger: { type: 'record', table: 'jobs', events: ['create'] },
    actions: [archiveStep({ args: ['{{trigger.data.record.title}}'] })],
  }
  const partnerSigned = {
    type: 'webhook',
    method: 'POST',
    auth: { type: 'bearer', token: '$env.PARTNER_ARCHIVE_TOKEN' },
  }

  await expectVerdicts(
    [
      {
        what: 'an administrator runs the template by hand with the number she typed',
        config: deskWith({
          actions: [archiveTemplate],
          automations: [
            {
              name: 'archive-invoice',
              trigger: manual,
              actions: [runTemplate('archive-template', { number: '{{trigger.data.number}}' })],
            },
          ],
        }),
      },
      {
        what: 'an open webhook runs the template with a number the config fixes',
        config: deskWith({
          actions: [archiveTemplate],
          automations: [
            {
              name: 'archive-nightly-batch',
              trigger: openWebhook,
              actions: [runTemplate('archive-template', { number: 'nightly' })],
            },
          ],
        }),
      },
      {
        what: "a partner holding the team's token hands its number to the administrators' automation",
        config: deskWith({ automations: [handOverToByHand(partnerSigned), byHand] }),
      },
      {
        what: 'a schedule files jobs through the template, and a new job runs the command',
        config: deskWith({
          tables: [adminOnlyJobs],
          actions: [fileJobTemplate],
          automations: [
            {
              name: 'file-nightly',
              trigger: { type: 'cron', expression: '0 2 * * *' },
              actions: [{ name: 'fileIt', $ref: 'file-job', $vars: { title: 'nightly' } }],
            },
            onNewJob,
          ],
        }),
      },
    ],
    [
      {
        what: "an open webhook passes its body to the template's variable",
        names: ['archive-on-request', 'archive-template'],
        says: /anyone/,
        config: deskWith({
          actions: [archiveTemplate],
          automations: [
            {
              name: 'archive-on-request',
              trigger: openWebhook,
              actions: [
                runTemplate('archive-template', { number: '{{trigger.data.body.number}}' }),
              ],
            },
          ],
        }),
      },
      {
        what: "an open webhook runs a template that reads the trigger's body itself",
        names: ['archive-on-request', 'reads-body'],
        says: /anyone/,
        config: deskWith({
          actions: [
            {
              name: 'reads-body',
              action: archiveStep({ args: ['{{trigger.data.body.number}}'] }),
            },
          ],
          automations: [
            {
              name: 'archive-on-request',
              trigger: openWebhook,
              actions: [runTemplate('reads-body')],
            },
          ],
        }),
      },
      {
        what: 'an open webhook runs a template that runs the archiving template',
        names: ['archive-on-request', 'relay-template'],
        says: /anyone/,
        config: deskWith({
          actions: [archiveTemplate, relayTemplate],
          automations: [
            {
              name: 'archive-on-request',
              trigger: openWebhook,
              actions: [runTemplate('relay-template', { number: '{{trigger.data.body.number}}' })],
            },
          ],
        }),
      },
      {
        what: "an open webhook hands its body to the administrators' automation",
        names: ['archive-relay', 'archive-by-hand'],
        says: /anyone/,
        config: deskWith({ automations: [handOverToByHand(openWebhook), byHand] }),
      },
      {
        what: 'an open webhook files jobs through the template, and a new job runs the command',
        names: ['archive-new-job'],
        says: /anyone/,
        config: deskWith({
          tables: [adminOnlyJobs],
          actions: [fileJobTemplate],
          automations: [
            {
              name: 'file-by-request',
              trigger: openWebhook,
              actions: [
                {
                  name: 'fileIt',
                  $ref: 'file-job',
                  $vars: { title: '{{trigger.data.body.title}}' },
                },
              ],
            },
            onNewJob,
          ],
        }),
      },
    ]
  )
}

/**
 * A secret on a command line is visible to every process of the host, so an
 * argument reading `$env` is refused however it reaches the step: through a
 * template's variables, or written in a template nothing runs yet.
 */
async function expectNoSecretThroughATemplate() {
  // GIVEN: the archiving template, and one passing the archive token as an argument
  const withToken = {
    name: 'archive-with-token',
    action: archiveStep({ args: ['$env.ARCHIVE_TOKEN', '{{trigger.data.number}}'] }),
  }

  await expectVerdicts(
    [
      {
        what: 'an administrator runs the template with a number she typed',
        config: deskWith({
          actions: [archiveTemplate],
          automations: [
            {
              name: 'archive-invoice',
              trigger: manual,
              actions: [runTemplate('archive-template', { number: '{{trigger.data.number}}' })],
            },
          ],
        }),
      },
      {
        what: 'a template nothing runs yet passes only the number',
        config: deskWith({ actions: [archiveTemplate] }),
      },
    ],
    [
      {
        what: "an administrator's automation passes the token as the template's variable",
        names: ['archive-invoice', 'archive-template', 'ARCHIVE_TOKEN'],
        config: deskWith({
          actions: [archiveTemplate],
          automations: [
            {
              name: 'archive-invoice',
              trigger: manual,
              actions: [runTemplate('archive-template', { number: '$env.ARCHIVE_TOKEN' })],
            },
          ],
        }),
      },
      {
        what: 'a template nothing runs yet passes the token itself',
        names: ['archive-with-token', 'ARCHIVE_TOKEN'],
        config: deskWith({ actions: [withToken] }),
      },
    ]
  )
}

/**
 * An argument rendered from run data that begins with `-` would be read by
 * the program as an option. The step fails before it connects, unless the
 * author ended the options with a literal `--` first.
 */
async function expectOptionLikeArgumentRefused(desk: Desk, host: CommandHost) {
  // GIVEN: no connection has reached the host yet
  const connectionsBefore = host.connections()

  // WHEN: an invoice number that reads as an option is passed as an argument
  const refused = await runAutomation(desk, 'archive-invoice', {
    number: '--delete-all',
    customer: 'Scierie du Hainaut',
  })

  // THEN: the step failed naming the argument's position, and the host saw no connection
  expect(refused.run.status).toBe('failed')
  expect(refused.step?.status).toBe('failed')
  expect(refused.error).toContain('argument 1')
  expect(refused.error).toContain("'-'")
  expect(refused.error).not.toContain('--delete-all')
  expect(host.connections()).toBe(connectionsBefore)

  // WHEN: the same value follows a literal `--`, which ends the program's options
  const ended = await runAutomation(desk, 'archive-after-dashes', {
    number: '--delete-all',
    customer: 'Scierie du Hainaut',
  })

  // THEN: the command ran with the value as data after the `--`
  expect(ended.run.status).toBe('completed')
  expect(host.commands.at(-1)?.command).toBe(
    `${COMMAND} -- ${posixWord('--delete-all')} ${posixWord('Scierie du Hainaut')}`
  )
}

const afterDashes = {
  name: 'archive-after-dashes',
  trigger: manual,
  actions: [archiveStep({ args: ['--', '{{trigger.data.number}}', '{{trigger.data.customer}}'] })],
}

const ARG_MARK = 'ARG-7731-Morel'
const INPUT_MARK = 'INPUT-5520-Duval'
const OUTPUT_MARK = 'OUTPUT-9904-archived'

const confidential = {
  name: 'archive-confidential',
  confidential: true,
  trigger: manual,
  actions: [
    archiveStep({
      args: ['{{trigger.data.number}}'],
      stdin: { note: '{{trigger.data.note}}' },
    }),
  ],
}

async function expectNothingOfACommandLogged(
  desk: Desk,
  host: CommandHost,
  serverOutput: () => string
) {
  // WHEN: a plain run and a confidential run pass marked data and read marked output
  const plain = await runAutomation(desk, 'archive-with-input', {
    number: ARG_MARK,
    total: INPUT_MARK,
  })
  const secret = await runAutomation(desk, 'archive-confidential', {
    number: ARG_MARK,
    note: INPUT_MARK,
  })

  // THEN: both ran
  expect(plain.run.status).toBe('completed')
  expect(secret.run.status).toBe('completed')

  // AND: the server's log holds no argument, input, output or key of either
  const keyBody = host.clientPrivateKey.split('\n')[1] ?? ''
  for (const mark of [ARG_MARK, INPUT_MARK, OUTPUT_MARK, keyBody]) {
    expect(serverOutput()).not.toContain(mark)
  }

  // AND: the confidential step keeps only its exit code and duration
  const rows = JSON.stringify(
    (
      await desk.executeQuery('SELECT * FROM system.automation_run_steps WHERE run_id = $1', [
        secret.run.id,
      ])
    ).rows
  )
  for (const mark of [ARG_MARK, INPUT_MARK, OUTPUT_MARK]) expect(rows).not.toContain(mark)
  expect(Object.keys(secret.step?.output ?? {}).sort()).toEqual(['durationMs', 'exitCode'])
}

async function expectDisabledStepRefusesBoot(fixtures: Fixtures, host: CommandHost) {
  // GIVEN: an instance that switches the command step off
  const connectionsBefore = host.connections()

  // WHEN: the archiving app starts on it
  const refusal = await bootRefusal(
    fixtures.startServerWithSchema(
      archiveApp(host) as never,
      {
        env: hostEnv(host, { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'ssh.command' }),
        freshDatabase: true,
      } as never
    )
  )

  // THEN: the start is refused naming the variable, the automation and the step
  expect(refusal).toBeDefined()
  expect(refusal).toContain('SOVRIUM_AUTOMATION_DISABLED_ACTIONS')
  expect(refusal).toContain('archive-invoice')
  expect(refusal).toContain('ssh.command')
  expect(host.connections()).toBe(connectionsBefore)
}

const REGION_COMMAND = '/opt/archive/store-invoice.sh --region $region --index $HOME/index.txt'

/** The line the host receives for a region the configuration chose, before the arguments. */
const regionLine = (region: string): string => REGION_COMMAND.replace('$region', region)

/** The archiving script as a named action: its region is the configuration's, its number the run's. */
const regionTemplate = {
  name: 'store-by-region',
  variables: { number: 'INV-2026-0000', region: 'nord' },
  action: archiveStep({ command: REGION_COMMAND, args: ['$number'] }),
}

/** A step of the archiving automation running the named action, with the variables it passes. */
const storeByRegion = (vars: Record<string, string>) => ({
  name: 'archive',
  $ref: 'store-by-region',
  $vars: vars,
})

/** A code step calling the named action with `passed`, written as code over its input. */
const storeFromCode = (passed: string) => ({
  name: 'archive',
  type: 'code',
  operator: 'runTypescript',
  props: {
    inputData: { number: '{{trigger.data.number}}', region: '{{trigger.data.region}}' },
    code: [
      'async function execute(context: CodeContext) {',
      '  const { number, region } = context.inputData',
      `  const { exitCode } = await context.actions.ref("store-by-region", ${passed})`,
      '  return { exitCode, asked: [number, region].length }',
      '}',
    ].join('\n'),
  },
})

const regionAutomations = [
  {
    name: 'store-by-default',
    trigger: manual,
    actions: [storeByRegion({ number: '{{trigger.data.number}}' })],
  },
  {
    name: 'store-in-the-south',
    trigger: manual,
    actions: [storeByRegion({ number: '{{trigger.data.number}}', region: 'sud' })],
  },
  { name: 'store-from-code', trigger: manual, actions: [storeFromCode('{ number }')] },
  {
    name: 'store-asked-region',
    trigger: manual,
    actions: [storeFromCode('{ number, region }')],
  },
]

/** An invoice number holding what a shell line gives a meaning to, and a line break. */
const NUMBER_AS_WRITTEN = `INV 12; "Nord" 'l'atelier'\n$HOME \`draft\``

async function expectConfiguredCommandRuns(desk: Desk, host: CommandHost) {
  for (const [automation, region] of [
    ['store-by-default', 'nord'],
    ['store-in-the-south', 'sud'],
    ['store-from-code', 'nord'],
  ] as const) {
    // WHEN: the named command runs with its default, with a region a step wrote, then from code
    const { run, error } = await runAutomation(desk, automation, { number: NUMBER_AS_WRITTEN })

    // THEN: the host received the region of the configuration, its own $HOME as written,
    // and the number as one quoted word
    expect(run.status, `${automation}: ${error}`).toBe('completed')
    expect(host.commands.at(-1)?.command, automation).toBe(
      `${regionLine(region)} ${posixWord(NUMBER_AS_WRITTEN)}`
    )
  }
}

/** An administrator's automation, validated, over the named command and what else the app declares. */
const regionDesk = (step: unknown, more: ReadonlyArray<Record<string, unknown>> = []) =>
  deskWith({
    actions: [regionTemplate, ...more],
    automations: [{ name: 'archive-invoice', trigger: manual, actions: [step] }],
  })

async function expectCommandFixedByTheConfiguration() {
  // GIVEN: the named command with the region the configuration chose, and the same
  // command with a region the run, or the environment, would choose
  const relay = {
    name: 'store-by-area',
    variables: { area: 'nord' },
    action: { $ref: 'store-by-region', $vars: { region: '$area' } },
  }
  const names = ['archive-invoice', 'store-by-region', 'region']
  // The whole advice for $env: args and stdin refuse it as the command does, so neither is named
  const keepOnTheHost =
    /fixed in the config: write the word in the config, or keep the value on the host\./

  await expectVerdicts(
    [
      {
        what: 'the region stays the default',
        config: regionDesk(storeByRegion({ number: '{{trigger.data.number}}' })),
      },
      {
        what: 'a step writes the region',
        config: regionDesk(storeByRegion({ number: '{{trigger.data.number}}', region: 'sud' })),
      },
      {
        what: 'a step writes the region a second named action hands on',
        config: regionDesk({ name: 'archive', $ref: 'store-by-area', $vars: { area: 'sud' } }, [
          relay,
        ]),
      },
    ],
    [
      {
        what: 'the region is what the administrator typed',
        names,
        says: /\bargs\b/,
        config: regionDesk(storeByRegion({ region: '{{trigger.data.region}}' })),
      },
      {
        what: 'the region is an item of a loop',
        names,
        says: /\bargs\b/,
        config: regionDesk({
          name: 'regions',
          type: 'loop',
          operator: 'each',
          props: {
            items: '{{trigger.data.regions}}',
            actions: [storeByRegion({ region: '{{loop.item}}' })],
          },
        }),
      },
      {
        what: 'a second named action hands on what the administrator typed',
        names,
        says: /\bargs\b/,
        config: regionDesk(
          { name: 'archive', $ref: 'store-by-area', $vars: { area: '{{trigger.data.region}}' } },
          [relay]
        ),
      },
      {
        what: 'the region is an environment variable',
        names: [...names, 'ARCHIVE_TOKEN'],
        says: keepOnTheHost,
        config: regionDesk(storeByRegion({ region: '$env.ARCHIVE_TOKEN' })),
      },
      {
        what: 'the region is an environment variable in braces',
        names: [...names, 'ARCHIVE_TOKEN'],
        says: keepOnTheHost,
        config: regionDesk(storeByRegion({ region: '{{$env.ARCHIVE_TOKEN}}' })),
      },
    ]
  )
}

async function expectCallCannotWriteInTheCommand(desk: Desk, host: CommandHost) {
  // GIVEN: what the host received so far
  const connectionsBefore = host.connections()

  // WHEN: code passes a region, a plain word, to the variable the command reads
  const { run, error } = await runAutomation(desk, 'store-asked-region', {
    number: 'INV-2026-0050',
    region: 'ardennes',
  })

  // THEN: the call failed before any connection, naming the action, the variable and
  // where to pass it, and not the value
  expect(run.status).toBe('failed')
  expect(error).toContain('store-by-region')
  expect(error).toContain('region')
  expect(error).toMatch(/\bargs\b/)
  expect(error).not.toContain('ardennes')
  expect(host.connections()).toBe(connectionsBefore)
}

/** One invoice archived from inside a loop, over the numbers the administrator lists. */
const archiveInLoop = (name: string, args: readonly string[]) => ({
  name,
  trigger: manual,
  actions: [
    {
      name: 'invoices',
      type: 'loop',
      operator: 'each',
      props: { items: '{{trigger.data.numbers}}', actions: [archiveStep({ args })] },
    },
  ],
})

const archiveInBranch = {
  name: 'archive-in-branch',
  trigger: manual,
  actions: [
    {
      name: 'choice',
      type: 'path',
      operator: 'branch',
      props: {
        mode: 'first-match',
        paths: ['yes', 'no'].map((approved) => ({
          name: approved,
          condition: {
            logic: 'and',
            conditions: [
              { field: '{{trigger.data.approved}}', operator: 'equals', value: approved },
            ],
          },
          actions: [
            {
              ...archiveStep({ args: ['{{trigger.data.number}}'] }),
              name: approved === 'yes' ? 'archive' : 'archiveRefused',
            },
          ],
        })),
      },
    },
  ],
}

/** A code step running the script itself, no named action between: its command, then `args` as code. */
const archiveDirectly = (name: string, args: string, command = COMMAND) => ({
  name,
  trigger: manual,
  actions: [
    {
      name: 'archive',
      type: 'code',
      operator: 'runTypescript',
      props: {
        inputData: { number: '{{trigger.data.number}}' },
        code: [
          'async function execute(context: CodeContext) {',
          '  const { number } = context.inputData',
          '  const { exitCode } = await context.actions.ssh.command({',
          `    connection: 'archive-host', command: '${command}', args: ${args},`,
          '  })',
          '  return { exitCode, asked: number.length }',
          '}',
        ].join('\n'),
      },
    },
  ],
})

const directArchives = [
  archiveDirectly('archive-directly', '[number]'),
  archiveDirectly('archive-directly-second', "['nord', number]"),
  archiveDirectly('archive-directly-after-dashes', "['--', number]"),
  archiveDirectly('archive-directly-by-region', "['INV-2026-0061']", `${COMMAND} --region nord`),
]

/** The loops and branches a code step may build around the command, one inside the other included. */
const BUILT_AROUND_THE_COMMAND = [
  'loop',
  'branch',
  'loop in a branch',
  'branch in a loop',
  'loop in a loop',
] as const

/** A code step building the loop or the branch the run asks for around the command, with its `args`. */
const archiveInBuiltSteps = {
  name: 'archive-in-built-steps',
  trigger: manual,
  actions: [
    {
      name: 'archive',
      type: 'code',
      operator: 'runTypescript',
      props: {
        inputData: { args: '{{trigger.data.args}}', built: '{{trigger.data.built}}' },
        code: [
          'async function execute(context: CodeContext) {',
          '  const { args, built }: any = context.inputData',
          '  const actions: any = context.actions',
          "  const props = { connection: 'archive-host', command: '" + COMMAND + "', args }",
          "  const store = { name: 'store', type: 'ssh', operator: 'command', props }",
          '  const loop = (step: any) => ({',
          "    name: 'each', type: 'loop', operator: 'each', props: { items: ['one'], actions: [step] },",
          '  })',
          '  const branch = (step: any) => ({',
          "    name: 'choice', type: 'path', operator: 'branch',",
          "    props: { mode: 'all-matching', paths: [{ name: 'always', actions: [step] }] },",
          '  })',
          '  const steps: any = {',
          "    'loop': loop(store),",
          "    'branch': branch(store),",
          "    'loop in a branch': branch(loop(store)),",
          "    'branch in a loop': loop(branch(store)),",
          "    'loop in a loop': loop(loop(store)),",
          '  }',
          '  const outer = steps[built]',
          '  await actions[outer.type][outer.operator](outer.props)',
          '  return { built }',
          '}',
        ].join('\n'),
      },
    },
  ],
}

const nestedArchives = [
  archiveInBuiltSteps,
  archiveInLoop('archive-in-loop', ['{{loop.item}}']),
  archiveInLoop('archive-in-loop-after-dashes', ['--', '{{loop.item}}']),
  archiveInBranch,
]

async function expectOptionLikeArgumentRefusedByEveryRoad(desk: Desk, host: CommandHost) {
  const data = { number: '--delete-all', numbers: ['--delete-all'], approved: 'yes' }

  for (const automation of ['archive-in-loop', 'archive-in-branch', 'store-from-code']) {
    // WHEN: a number that reads as an option reaches the command from a loop, a branch, then code
    const connectionsBefore = host.connections()
    const { run, steps } = await runAutomation(desk, automation, data)

    // THEN: the run failed naming the argument's position and not its value, and the
    // host saw no connection
    expect(run.status, automation).toBe('failed')
    const said = steps.map((step) => String(step.error ?? '')).join('\n')
    expect(said, automation).toContain('argument 1')
    expect(said, automation).toContain("'-'")
    expect(said, automation).not.toContain('--delete-all')
    expect(host.connections(), automation).toBe(connectionsBefore)
  }

  // WHEN: the same number follows a literal `--` in a loop
  const ended = await runAutomation(desk, 'archive-in-loop-after-dashes', data)

  // THEN: the command ran with the value as data
  expect(ended.run.status).toBe('completed')
  expect(host.commands.at(-1)?.command).toBe(`${COMMAND} -- ${posixWord('--delete-all')}`)
}

/** Code that runs the command itself: what it passes in `args` counts as coming from the run. */
async function expectOptionLikeArgumentRefusedInADirectCall(desk: Desk, host: CommandHost) {
  const data = { number: '--delete-all' }

  for (const [automation, line] of [
    // WHEN: the number follows a `--` the code passes, then an option stands in the command itself
    // THEN: the first arrives as one quoted word, and the option as the code wrote it
    ['archive-directly-after-dashes', `${COMMAND} -- ${posixWord('--delete-all')}`],
    ['archive-directly-by-region', `${COMMAND} --region nord ${posixWord('INV-2026-0061')}`],
  ] as const) {
    const { run, error } = await runAutomation(desk, automation, data)
    expect(run.status, `${automation}: ${error}`).toBe('completed')
    expect(host.commands.at(-1)?.command, automation).toBe(line)
  }

  for (const [automation, position] of [
    ['archive-directly', 'argument 1'],
    ['archive-directly-second', 'argument 2'],
  ] as const) {
    // WHEN: the number stands with no `--` before it
    const connectionsBefore = host.connections()
    const { run, error } = await runAutomation(desk, automation, data)

    // THEN: the step failed before any connection, naming the automation, the argument's
    // position and the two ways to pass the value, and not the value
    expect(run.status, automation).toBe('failed')
    for (const word of [automation, 'ssh.command', position, "'-'", "'--'", 'stdin']) {
      expect(error, automation).toContain(word)
    }
    expect(error, automation).not.toContain('--delete-all')
    expect(host.connections(), automation).toBe(connectionsBefore)
  }
}

/** Code that builds a loop or a branch around the command: its `args` count as in a direct call. */
async function expectOptionLikeArgumentRefusedInBuiltSteps(desk: Desk, host: CommandHost) {
  for (const built of BUILT_AROUND_THE_COMMAND) {
    // WHEN: the number stands with no `--` before it in the steps the code built
    const connectionsBefore = host.connections()
    const refused = await runAutomation(desk, 'archive-in-built-steps', {
      built,
      args: ['--delete-all'],
    })

    // THEN: the run failed naming the argument's position and not its value, and the
    // host saw no connection
    expect(refused.run.status, built).toBe('failed')
    expect(refused.error, built).toContain('argument 1')
    expect(refused.error, built).toContain("'-'")
    expect(refused.error, built).not.toContain('--delete-all')
    expect(host.connections(), built).toBe(connectionsBefore)

    // WHEN: the same number follows a `--`
    const ended = await runAutomation(desk, 'archive-in-built-steps', {
      built,
      args: ['--', '--delete-all'],
    })

    // THEN: the command ran with the value as one quoted word
    expect(ended.run.status, `${built}: ${ended.error}`).toBe('completed')
    expect(host.connections(), built).toBe(connectionsBefore + 1)
    expect(host.commands.at(-1)?.command, built).toBe(`${COMMAND} -- ${posixWord('--delete-all')}`)
  }
}

/** What the archiving script answers, by the invoice its command line names. */
const archiveScript = (command: string): Reply => {
  if (command.includes('INV-2026-HANG')) return { hang: true }
  if (command.includes('INV-2026-0003'))
    return { exitCode: 3, stderr: 'already archived: INV-2026-0003\n' }
  if (command.includes('INV-2026-LONG'))
    return { stdout: 'a'.repeat(1_572_864), stderr: 'warning: large listing\n' }
  if (command.includes(ARG_MARK)) return { stdout: `${OUTPUT_MARK}\n` }
  const invoice = /'(INV-[0-9A-Z-]+)'/.exec(command)?.[1] ?? 'unknown'
  return { stdout: `stored ${invoice}\n` }
}

const allAutomations = [
  { name: 'archive-invoice', trigger: manual, actions: [archiveStep()] },
  withInput,
  tolerant,
  hanging,
  confidential,
  afterDashes,
  ...regionAutomations,
  ...nestedArchives,
  ...directArchives,
]

/** On a run received mail started, a script runs no command on a host by any road; a webhook's run does by each. */
const expectScriptToRunNoCommandOnMail = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  executeQuery,
}: Fixtures): Promise<void> => {
  const host = await startCommandHost(() => ({ stdout: 'stored\n' }))
  try {
    // GIVEN: a script that hands the order to the host in three ways, and a command step after it
    await startServerWithSchema(
      {
        ...archiveApp(
          host,
          scriptBothWays(
            `straight: () => actions.ssh.command({
               connection: 'archive-host', command: '${COMMAND}', args: ['--', order],
             }),
             inALoop: () => actions.loop.each({
               items: [order],
               actions: [{
                 name: 'store', type: 'ssh', operator: 'command',
                 props: { connection: 'archive-host', command: '${COMMAND}', stdin: { order } },
               }],
             }),
             named: () => actions.ref('store-index'),`,
            [archiveStep({ args: ['--', 'mail-received'] })]
          ),
          [
            {
              name: 'store-index',
              action: {
                type: 'ssh',
                operator: 'command',
                props: { connection: 'archive-host', command: '/opt/archive/index.sh' },
              },
            },
          ]
        ),
        env: [{ key: 'ARCHIVE_HOST_KEY', secret: true }, scriptRelayEnvKey],
      } as never,
      { env: hostEnv(host, scriptRelayEnv), freshDatabase: true } as never
    )
    await createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })

    // WHEN: a message about order CMD-4417 is relayed
    const onMail = await callsOnMail(request, executeQuery, 'CMD-4417')

    // THEN: every call of the script is refused, and the host ran the declared step's command alone
    expect(onMail).toEqual({
      straight: REFUSED_ON_MAIL,
      inALoop: REFUSED_ON_MAIL,
      named: REFUSED_ON_MAIL,
    })
    expect(host.commands.map((recorded) => recorded.command)).toEqual([
      `${COMMAND} -- 'mail-received'`,
    ])

    // WHEN: the same script is started by a webhook
    const onHook = await callsOnHook(request, executeQuery, 'CMD-4418')

    // THEN: its three commands run, with the order
    expect(onHook).toEqual({ straight: 'done', inALoop: 'done', named: 'done' })
    expect(host.commands.slice(1).map((recorded) => recorded.command)).toEqual([
      `${COMMAND} -- 'CMD-4418'`,
      COMMAND,
      '/opt/archive/index.sh',
    ])
    expect(JSON.parse(host.commands[2]?.stdin ?? '')).toEqual({ order: 'CMD-4418' })
  } finally {
    await host.stop()
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-SSH: Run a Command on One of Our Servers', () => {
  test(
    'APP-AUTOMATION-ACTION-SSH-001: A command step signs in with a key read from the environment, runs the declared command on the host, and records its exit code, standard output, standard error and duration on the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host, and the app holding its key in the environment
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host
        )
        // WHEN: the archiving automation runs for one invoice
        // THEN: the host ran the declared command and the step keeps its exit code, outputs and duration
        await expectCommandRunsAndIsRecorded(desk, host)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-002: The host receives the declared command followed by each argument quoted as one word, so an argument holding spaces, quotes, a semicolon, a command substitution and a backtick reaches the program as written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host and the archiving app
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host
        )
        // WHEN: a customer's name holds every character the shell reads as code
        // THEN: the host received it as one quoted word, which a POSIX shell hands back as written
        await expectArgumentsQuotedAsWords(desk, host)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-003: The command reads the step's input as one line of JSON on its standard input, its template strings rendered from the run",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host and an automation passing an input
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host,
          { automations: [withInput] }
        )
        // WHEN: the automation passes the invoice's data as input
        // THEN: the command read it as one line of JSON
        await expectInputAsJsonLine(desk, host)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-004: An exit code outside the step's success codes fails the step and keeps the exit code and the output on it, and a listed exit code other than zero succeeds",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: a strict and a tolerant archiving automation
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host,
          {
            automations: [
              { name: 'archive-invoice', trigger: manual, actions: [archiveStep()] },
              tolerant,
            ],
          }
        )
        // WHEN: the script answers an exit code the strict step does not list
        // THEN: the strict step fails keeping the output, and the tolerant step succeeds
        await expectExitCodesDecideTheOutcome(desk)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-005: A host presenting a host key other than the fingerprint fails the step before any sign-in attempt or command reaches it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host, declared with another key's fingerprint
      const host = await startCommandHost(archiveScript)
      try {
        // WHEN: the archiving automation runs
        // THEN: it fails on the host key before any sign-in or command
        await expectUnknownHostKeyStopsBeforeSignIn(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host
        )
      } finally {
        await host.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-006: A command still running at the step's timeout is sent a TERM signal, its session is closed, and the step fails as timed out within the deadline",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host and a step with a 2-second timeout
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host,
          { automations: [hanging] }
        )
        // WHEN: the command never exits
        // THEN: the step fails as timed out, and the command was sent TERM and closed
        await expectTimeoutSignalsAndCloses(desk, host)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-007: Standard output and standard error longer than 1 MiB are each kept up to 1 MiB and marked as cut, and the step still succeeds on its exit code',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host, whose script prints a long listing
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host
        )
        // WHEN: the script prints more than 1 MiB
        // THEN: the step succeeds with its output cut at 1 MiB and marked
        await expectOutputCutAtOneMebibyte(desk)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-008: With the host on a private address the operator has not listed, the step fails with the one unreachable message and the host sees no connection, and listing the host lets the same step through',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host on 127.0.0.1
      const host = await startCommandHost(archiveScript)
      try {
        // WHEN: the step runs against a host on 127.0.0.1 not listed, then listed
        // THEN: it is refused without a connection, then goes through
        await expectPrivateHostRefusedUnlessListed(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host
        )
      } finally {
        await host.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-009: An argument read from a public webhook's data, an argument reading an environment variable, and a step naming a connection that is not an ssh connection are each refused at validate, naming the automation and the step",
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a valid app and the refused apps
      // WHEN: each app is validated
      // THEN: the valid one passes and each refused one names its automation and step
      await expectValidateRefusals()
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-010: The server's log holds no argument, input, output or credential of a command, and a confidential automation's step keeps only the exit code and the duration",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      executeQuery,
      serverOutput,
    }) => {
      // GIVEN: a plain and a confidential archiving automation
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host,
          { automations: [withInput, confidential] }
        )
        // WHEN: a plain and a confidential run pass marked data
        // THEN: the log holds none of it and the confidential step keeps only its exit code and duration
        await expectNothingOfACommandLogged(desk, host, serverOutput)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-011: With ssh.command listed in SOVRIUM_AUTOMATION_DISABLED_ACTIONS, an app declaring a command step refuses to start, naming the variable, the automation and the step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host
      const host = await startCommandHost(archiveScript)
      try {
        // WHEN: the app starts with ssh.command switched off
        // THEN: the start is refused naming the variable, the automation and the step
        await expectDisabledStepRefusesBoot(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host
        )
      } finally {
        await host.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-012: A command step of an automation a stranger may start (a public function endpoint, an open webhook, a sign-up, or a call from such an automation) is refused at validate when its arguments or input hold any template, whether the value comes from the trigger, an earlier step or this, and accepted with arguments the config fixes',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: apps whose command receives what a trusted caller or the config chose, and apps whose command would receive a stranger's value
      // WHEN: each app is validated
      // THEN: the first pass, and each of the others is refused naming the automation and the step
      await expectOpenCallersPassOnlyLiterals()
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-013: An argument rendered from run data that begins with '-' fails the step before it connects, naming the argument's position and not its value, and the same value after a literal '--' argument reaches the command",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host and the archiving automations, with and without a '--'
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host,
          {
            automations: [
              { name: 'archive-invoice', trigger: manual, actions: [archiveStep()] },
              afterDashes,
            ],
          }
        )
        // WHEN: an invoice number reading as an option is passed, then passed after '--'
        // THEN: the first fails before any connection, the second runs
        await expectOptionLikeArgumentRefused(desk, host)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-014: A command step passing run data is refused at validate when a page anyone or any signed-in account may open presses its automation without a declared role, or when an agent a stranger can reach writes the table whose new records start it, and accepted when only the team can take either road',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: apps whose page or agent only the team can use, and apps where a stranger can
      // WHEN: each app is validated
      // THEN: the first pass, and each of the others is refused naming the automation and the step
      await expectEveryRoadToTheRunCounts()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-015: A command step reached through an action template, a template inside a template, or a call to an automation only the team may start is judged by who may start the automation the run begins in, so run data from an open trigger is refused at validate whichever way it travels, and a table written through a template counts as written for a record event on it',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: apps reaching the archiving command through templates and calls from trusted callers, and the same roads from an open webhook
      // WHEN: each app is validated
      // THEN: the first pass, and each of the others is refused naming the automation the run begins in and the template or automation in between
      await expectReachedStepsJudgedAsTheCaller()
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-016: An argument reading an environment variable is refused at validate when it reaches the command through a template's variables, and when a template nothing runs yet writes it, naming the template and the variable",
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: templates passing the invoice number, and the same templates passing the archive token
      // WHEN: each app is validated
      // THEN: the first pass, and each of the others is refused naming the template and the variable
      await expectNoSecretThroughATemplate()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-018: A named command whose text reads a variable is refused at validate when the variable is filled from the run or the environment, in a step, in a loop or through a second named action, naming the action and the variable, pointing to args for a value of the run, and accepted when the configuration writes it',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: apps whose configuration chooses the command's region, and apps whose run or environment would
      // WHEN: each app is validated
      // THEN: the first pass, and each of the others is refused naming the action and the variable, and args when the run fills it
      await expectCommandFixedByTheConfiguration()
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-019: A value code passes for a variable the command's text reads fails the call before the engine connects, naming the action and the variable and pointing to args, and never the value",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the named command, called from code with a region
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host,
          { automations: regionAutomations, actions: [regionTemplate] }
        )
        // WHEN: the automation runs with a plain word as the region
        // THEN: the call fails and the host sees no connection
        await expectCallCannotWriteInTheCommand(desk, host)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-020: An argument taken from the run that begins with '-' fails the step before it connects in a loop, in a branch and in a call from code as well, through a named action or to ssh.command itself, and passes after a literal '--'",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archiving command in a loop, in a branch, in a named action code calls, in code itself and in steps code builds
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host,
          {
            automations: [...regionAutomations, ...nestedArchives, ...directArchives],
            actions: [regionTemplate],
          }
        )
        // WHEN: an invoice number reading as an option is passed by each
        // THEN: each fails before any connection, and the one after '--' runs
        await expectOptionLikeArgumentRefusedByEveryRoad(desk, host)
        await expectOptionLikeArgumentRefusedInADirectCall(desk, host)
        await expectOptionLikeArgumentRefusedInBuiltSteps(desk, host)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-SSH-021: A named command keeps the text the configuration gives it, a default, a word a step writes and the host's own $HOME, and receives the run's value as one quoted argument, from a step and from code",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the named command with a default region, a region a step wrote, and a call from code
      const host = await startCommandHost(archiveScript)
      try {
        const desk = await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host,
          { automations: regionAutomations, actions: [regionTemplate] }
        )
        // WHEN: each automation runs with a number holding quotes and a line break
        // THEN: the host received the configured line and the number as one word
        await expectConfiguredCommandRuns(desk, host)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-022: A command step passing run data is refused at validate when a page anyone may open draws a button on its automation in any place a component keeps other components, and accepted there once the automation declares the role it needs',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the same button in a card's footer, in a container there, in an item's media and in a gallery's cards
      // WHEN: each app is validated, with the admin role declared and with none
      // THEN: the first passes and the second is refused naming the automation, the step and the page
      await expectAButtonCountsWhereverDrawn()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-023: In a run started by received mail, a command a script calls runs on no host, called straight, inside a loop or by the name of an action, while a command step of the automation runs, and the same script started by a webhook runs all three',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: a script that hands the order to the host in three ways, and a command step after it
      // WHEN: a message about an order is relayed, then the same script is started by a webhook
      // THEN: the first run is refused each call and runs the declared step alone, and the second runs all three (see expectScriptToRunNoCommandOnMail)
      await expectScriptToRunNoCommandOnMail({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      } as Fixtures)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SSH-024: With SOVRIUM_EGRESS_ALLOW_HOSTS set, a command step whose host the list does not name fails with the one unreachable message and the host sees no connection, and listing the host lets the same step through',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the archive host
      const host = await startCommandHost(archiveScript)
      try {
        // WHEN: the step runs with the host off the list, then on it
        // THEN: it is refused without a connection, then goes through
        await expectUnlistedHostRefused(
          { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } as Fixtures,
          host
        )
      } finally {
        await host.stop()
      }
    }
  )

  // The file's ONE regression: every criterion is a step of it.
  test(
    "APP-AUTOMATION-ACTION-SSH-REGRESSION: A developer archives an approved invoice with a script on the team's server, passing the invoice's data as arguments and as input, and reads the script's answer in the next step",
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      executeQuery,
      serverOutput,
    }) => {
      const fixtures = {
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      } as Fixtures
      const host = await startCommandHost(archiveScript)
      try {
        // Boot 1 serves every same-config step below.
        const desk = await bootDesk(fixtures, host, {
          automations: allAutomations,
          actions: [regionTemplate],
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-001: the command runs and is recorded', async () => {
          await expectCommandRunsAndIsRecorded(desk, host)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-002: each argument is one quoted word', async () => {
          await expectArgumentsQuotedAsWords(desk, host)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-003: the input is one line of JSON', async () => {
          await expectInputAsJsonLine(desk, host)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-004: exit codes decide the outcome', async () => {
          await expectExitCodesDecideTheOutcome(desk)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-006: the timeout sends TERM and closes', async () => {
          await expectTimeoutSignalsAndCloses(desk, host)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-007: long output is cut at 1 MiB', async () => {
          await expectOutputCutAtOneMebibyte(desk)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-010: nothing of a command is logged', async () => {
          await expectNothingOfACommandLogged(desk, host, serverOutput)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-009: validate refuses the unsafe steps', async () => {
          await expectValidateRefusals()
        })

        await test.step("APP-AUTOMATION-ACTION-SSH-013: an argument reading as an option needs a '--' first", async () => {
          await expectOptionLikeArgumentRefused(desk, host)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-012: an automation anyone may start passes literals only', async () => {
          await expectOpenCallersPassOnlyLiterals()
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-014: a page or an agent a stranger can use counts', async () => {
          await expectEveryRoadToTheRunCounts()
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-015: a step reached through a template or a call is judged as the caller', async () => {
          await expectReachedStepsJudgedAsTheCaller()
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-016: no secret reaches a command through a template', async () => {
          await expectNoSecretThroughATemplate()
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-021: a named command keeps its configured text', async () => {
          await expectConfiguredCommandRuns(desk, host)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-018: validate refuses a command the run would choose', async () => {
          await expectCommandFixedByTheConfiguration()
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-019: code passes no value to the command', async () => {
          await expectCallCannotWriteInTheCommand(desk, host)
        })

        await test.step("APP-AUTOMATION-ACTION-SSH-020: the '--' rule holds in a loop, a branch and a call", async () => {
          await expectOptionLikeArgumentRefusedByEveryRoad(desk, host)
          await expectOptionLikeArgumentRefusedInADirectCall(desk, host)
          await expectOptionLikeArgumentRefusedInBuiltSteps(desk, host)
        })

        await test.step('APP-AUTOMATION-ACTION-SSH-022: a button counts wherever a component keeps it', async () => {
          await expectAButtonCountsWhereverDrawn()
        })

        // Boot 2: another fingerprint (a reboot step, fresh database).
        await test.step('APP-AUTOMATION-ACTION-SSH-005: an unknown host key stops before sign-in', async () => {
          await expectUnknownHostKeyStopsBeforeSignIn(fixtures, host)
        })

        // Boots 3 and 4: the private-network lift off, then the host listed.
        await test.step('APP-AUTOMATION-ACTION-SSH-008: a private host needs listing', async () => {
          await expectPrivateHostRefusedUnlessListed(fixtures, host)
        })

        // Boots 5 and 6: the host off the list of allowed hosts, then on it.
        await test.step('APP-AUTOMATION-ACTION-SSH-024: a host off the list of allowed hosts is unreachable', async () => {
          await expectUnlistedHostRefused(fixtures, host)
        })

        // Boot 7: refused by the disabled-actions switch.
        await test.step('APP-AUTOMATION-ACTION-SSH-011: the switch refuses the start', async () => {
          await expectDisabledStepRefusesBoot(fixtures, host)
        })
      } finally {
        await host.stop()
      }

      await test.step('APP-AUTOMATION-ACTION-SSH-023: a script runs no command on a mail run', async () => {
        await expectScriptToRunNoCommandOnMail({
          startServerWithSchema,
          createAuthenticatedAdmin,
          request,
          executeQuery,
        } as Fixtures)
      })
    }
  )
})
