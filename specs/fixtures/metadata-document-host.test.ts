/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Self-test of `startMetadataDocumentHost`.
 *
 * Each request is made by a SEPARATE `bun` process started with the host's
 * `serverEnv`, through the product's own guarded egress (`judgeRequestHost`,
 * `pinnedRequest`, `withFetchTimeout`), exactly as a spawned server under test
 * would fetch a client metadata document. Two negative controls keep the proof
 * honest: without the CA the fetch is untrusted, and without the allow-list
 * entry the guard refuses the loopback address. Either passing would mean the
 * fixture proves nothing about the env it hands out.
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { startMetadataDocumentHost, type MetadataDocumentHost } from './metadata-document-host'

/**
 * Two tests here fetch from a separate `bun` process, one of them twice.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

const ROOT = resolve(import.meta.dir, '..', '..')

// The child imports the product modules by absolute path: their own `@/`
// imports then resolve through the repository's tsconfig.
const CLIENT_SOURCE = `
import { judgeRequestHost, pinnedRequest } from ${JSON.stringify(join(ROOT, 'src/infrastructure/egress/host-resolution.ts'))}
import { withFetchTimeout } from ${JSON.stringify(join(ROOT, 'src/infrastructure/egress/with-fetch-timeout.ts'))}
const results = []
for (const address of JSON.parse(process.env.FETCH_URLS)) {
  try {
    const url = new URL(address)
    const verdict = await judgeRequestHost(url)
    if (verdict.kind === 'refused') { results.push({ address, refused: verdict.detail }); continue }
    const sent = pinnedRequest(url, { redirect: 'manual' }, verdict)
    const response = await withFetchTimeout(sent.target, sent.init, 5000)
    results.push({
      address,
      verdict: verdict.kind,
      target: sent.target.hostname,
      status: response.status,
      contentType: response.headers.get('content-type'),
      location: response.headers.get('location'),
      body: await response.text(),
    })
  } catch (error) {
    results.push({ address, error: error?.code ?? String(error?.message ?? error) })
  }
}
console.log(JSON.stringify(results))
`

interface FetchResult {
  readonly address: string
  readonly verdict?: string
  readonly target?: string
  readonly status?: number
  readonly contentType?: string | null
  readonly location?: string | null
  readonly body?: string
  readonly refused?: string
  readonly error?: string
}

/** Run the client script in a fresh `bun` process. */
const runClient = async (
  client: string,
  urls: readonly string[],
  env: Readonly<Record<string, string>>
): Promise<readonly FetchResult[]> => {
  const child = Bun.spawn([process.execPath, client], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      // What the server fixture pins (`PINNED_LOOPBACK_BIND_ENV`); the test
      // resolver hint is honoured only on a loopback deployment.
      SOVRIUM_BIND_HOST: '127.0.0.1',
      HOSTNAME: '',
      FETCH_URLS: JSON.stringify(urls),
      ...env,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  const code = await child.exited
  if (code !== 0) throw new Error(`client exited ${code}: ${stderr}`)
  return JSON.parse(stdout.trim().split('\n').at(-1) ?? '[]') as readonly FetchResult[]
}

/** Fetch `urls` from a fresh `bun` process holding only `env` (plus PATH/HOME and a loopback bind). */
const fetchFromChild = async (
  urls: readonly string[],
  env: Readonly<Record<string, string>>
): Promise<readonly FetchResult[]> => {
  const scratch = mkdtempSync(join(tmpdir(), 'sovrium-metadata-host-test-'))
  try {
    const client = join(scratch, 'client.ts')
    writeFileSync(client, CLIENT_SOURCE)
    return await runClient(client, urls, env)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const hosts: MetadataDocumentHost[] = []

const start = async (
  ...args: Parameters<typeof startMetadataDocumentHost>
): Promise<MetadataDocumentHost> => {
  const host = await startMetadataDocumentHost(...args)
  hosts.push(host)
  return host
}

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.close()
})

describe('startMetadataDocumentHost', () => {
  test('serves every route kind over TLS to a separate process trusting the per-run CA through the guarded egress', async () => {
    const host = await start('claude-client.test', {
      '/doc': { document: (ownUrl) => ({ client_id: ownUrl, client_name: 'Claude' }) },
      '/json': { json: { client_name: 'Fixed' } },
      '/html': { body: '<p>hi</p>', contentType: 'text/html' },
      '/old': { redirectTo: '/new' },
      '/new': { json: { client_name: 'Moved' } },
    })
    expect(host.url('/doc')).toBe(`https://claude-client.test:${host.port}/doc`)
    expect(host.serverEnv).toEqual({
      SOVRIUM_TEST_RESOLVE_HOST: 'claude-client.test=127.0.0.1',
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `claude-client.test:${host.port}`,
      NODE_EXTRA_CA_CERTS: expect.stringMatching(/ca\.pem$/),
    })
    expect(Object.keys(host.serverEnv)).not.toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')

    const paths = ['/doc', '/json', '/html', '/old', '/missing', '/doc?again=1']
    const results = await fetchFromChild(
      paths.map((path) => host.url(path)),
      host.serverEnv
    )
    const [doc, json, html, old, missing, again] = results

    // Pinned to loopback by the hint, the name kept for Host and TLS.
    expect(doc).toMatchObject({ verdict: 'pinned', target: '127.0.0.1', status: 200 })
    expect(doc?.contentType).toBe('application/json')
    expect(JSON.parse(doc?.body ?? '')).toEqual({
      client_id: host.url('/doc'),
      client_name: 'Claude',
    })
    expect(JSON.parse(json?.body ?? '')).toEqual({ client_name: 'Fixed' })
    expect(html).toMatchObject({ status: 200, contentType: 'text/html', body: '<p>hi</p>' })
    expect(old).toMatchObject({ status: 302, location: host.url('/new') })
    expect(missing).toMatchObject({ status: 404 })
    expect(again).toMatchObject({ status: 200 })

    expect(host.fetches('/doc')).toBe(2)
    expect(host.fetches('/json')).toBe(1)
    expect(host.fetches('/old')).toBe(1)
    expect(host.fetches('/new')).toBe(0)
    expect(host.fetches('/missing')).toBe(1)
    expect(host.fetches('/never')).toBe(0)
  })

  test('without the CA the document is untrusted, and without the allow-list entry the guard refuses loopback', async () => {
    const host = await start('trust-check.test', { '/doc': { json: {} } })
    const { NODE_EXTRA_CA_CERTS: _ca, ...withoutCa } = host.serverEnv
    const { SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: _listed, ...withoutListing } = host.serverEnv

    const [untrusted] = await fetchFromChild([host.url('/doc')], withoutCa)
    expect(untrusted?.error).toMatch(/UNABLE_TO_VERIFY|SELF_SIGNED|CERT/)

    const [refused] = await fetchFromChild([host.url('/doc')], withoutListing)
    expect(refused).toMatchObject({ refused: 'resolved' })
    // Neither reached the handler: the untrusted handshake failed before any
    // request, and the refusal came before any connection.
    expect(host.fetches('/doc')).toBe(0)
  })

  test('close stops the host, removes the CA file, and is idempotent', async () => {
    const host = await startMetadataDocumentHost('closing-client.test', {
      '/doc': { json: {} },
    })
    const caFile = host.serverEnv['NODE_EXTRA_CA_CERTS'] ?? ''
    expect(existsSync(caFile)).toBe(true)
    await host.close()
    await host.close()
    expect(existsSync(caFile)).toBe(false)
    const reconnect = await fetch(`https://127.0.0.1:${host.port}/doc`, {
      tls: { rejectUnauthorized: false },
    }).then(
      () => 'answered',
      () => 'refused'
    )
    expect(reconnect).toBe('refused')
  })

  test('refuses a host name the hint, the allow-list and a certificate cannot all carry', async () => {
    for (const bad of ['Claude.test', 'claude-client.test:443', 'localhost', '127.0.0.1']) {
      await expect(startMetadataDocumentHost(bad, {})).rejects.toThrow(/lower-case DNS name/)
    }
  })
})
