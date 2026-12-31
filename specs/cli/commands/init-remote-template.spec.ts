/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { startTarballServer } from '@/specs/helpers/repository-tarball'

/**
 * E2E Tests for `sovrium init --template <owner>/<repo>` (remote templates)
 *
 * Source: docs/user-stories/as-developer/cli/init-command.md
 *
 * Bare template names stay embedded-only (offline, deterministic); a
 * remote-SHAPED ref (`owner/repo`, `gh:…`, GitHub URL, optional `#ref`)
 * downloads the repository tarball — the path the published `sovrium/<slug>`
 * template repos (and any community template) are consumed through. The happy
 * path runs against a local tarball server via the test-only
 * `SOVRIUM_TEMPLATE_HOST` origin override.
 */

/** Build a gzipped GitHub-style tarball (single `<repo>-<sha>/` root dir). */
function buildFixtureTarball(): { tarball: Buffer; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-remote-fixture-'))
  const root = join(dir, 'their-template-abc123')
  mkdirSync(join(root, 'config'), { recursive: true })
  mkdirSync(join(root, '.git'), { recursive: true })
  writeFileSync(join(root, 'app.yaml'), 'name: their-template\n')
  writeFileSync(join(root, 'config', 'auth.yaml'), 'emailAndPassword: {}\n')
  writeFileSync(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  execSync('tar czf fixture.tar.gz their-template-abc123', { cwd: dir })
  return { tarball: readFileSync(join(dir, 'fixture.tar.gz')), dir }
}

const REMOTE_ENV = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' }

// ─── `--from-url`: forking ONE published config document (ADR-036 D7) ───────
//
// `--template owner/repo` fetches a whole repository. `--from-url` fetches a
// single YAML or JSON config — the shape a gallery, a blog post or a colleague
// can publish without owning a repository, and the shape the desktop shell
// hands `sovrium init` when a user pastes a link.
//
// A FORK, NOT A LINK: fetched once at scaffold time, written into the project
// as an ordinary config the user then owns. Nothing re-fetches it.
//
// ON THE LOOPBACK FIXTURE. The contract is https-only, and the one relaxation
// is `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` — the existing "I accept an unguarded,
// non-public outbound target" switch the SSRF guard already honours. That flag
// is what makes a local fixture reachable at all, which is why the http refusal
// below is asserted against a PUBLIC hostname instead: with a loopback URL the
// SSRF guard would reject it first and the refusal would prove nothing about
// the scheme it claims to be about.

/** A minimal but real config the served fixture publishes. */
const PUBLISHED_CONFIG_YAML = [
  'name: forked-from-url',
  'description: A config published at a URL and forked into a project',
  '',
  '# Comments and key order survive the fork verbatim — an AI is about to edit',
  '# this file, and a re-serialised config would lose every line explaining it.',
  'pages:',
  '  - name: home',
  '    path: /',
  '    components:',
  '      - type: text',
  '        content: Forked, not linked',
  '',
].join('\n')

/** The same document with a property AppSchema does not declare. */
const INVALID_CONFIG_YAML = 'name: rejected-by-schema\nnot_a_real_property: true\n'

/** A document whose `$ref` points at another host — a partial, unreproducible fork. */
const REMOTE_REF_CONFIG_YAML =
  'name: remote-ref-config\npages:\n  $ref: https://example.com/pages.yaml\n'

/** A document whose `env:` is a MAPPING, so the decode fails ON A VALUE. */
const ENV_AS_MAPPING_CONFIG_YAML = `name: env-as-mapping\nenv:\n  STRIPE_SECRET_KEY: ${'sk_live_EXAMPLE'}\n`

/**
 * The credential the document above publishes.
 *
 * Declared beside it so the two cannot drift: the whole point is that this exact
 * string is present in the fetched bytes and absent from what is printed.
 */
const PUBLISHED_SECRET = 'sk_live_EXAMPLE'

/**
 * How many hops the chain below takes before it serves a real config.
 *
 * Seven, so the chain is over any cap at or below five while staying well under
 * the twenty `fetch` follows by default — the point is to exercise Sovrium's
 * limit, not the runtime's.
 */
const REDIRECT_CHAIN_HOPS = 7

/** The public, never-resolvable host a hop downgrades to. `.invalid` is reserved (RFC 2606). */
const DOWNGRADE_HOP = 'http://sovrium-e5-downgrade.invalid/starter.yaml'

interface ConfigHost {
  readonly server: Server
  readonly origin: string
  /** How many requests the host has answered — the oracle for "fetched once". */
  readonly requestCount: () => number
}

/**
 * Serve a fixed set of paths over loopback HTTP, counting every request.
 *
 * The count is what CLI-INIT-REMOTE-012 asserts on: "the fork does not
 * re-fetch" is a claim about requests that never happen, and only the server
 * can see that. `/oversized.yaml` is generated rather than stored so the 1 MB
 * cap can be exercised without a two-megabyte fixture in the repository.
 */
function startConfigHost(routes: Readonly<Record<string, string>>): Promise<ConfigHost> {
  return new Promise((resolve) => {
    const counter = { value: 0 }
    const server = createServer((req, res) => {
      counter.value += 1
      const path = req.url ?? ''
      if (path === '/oversized.yaml') {
        res.writeHead(200, { 'Content-Type': 'application/yaml' })
        res.end(`name: oversized\ndescription: ${'x'.repeat(2 * 1024 * 1024)}\n`)
        return
      }
      // A chain of same-origin 302s ending at a VALID config, so the only thing
      // that can refuse it is a hop limit. `/hop/0.yaml` is the entry point.
      const hop = /^\/hop\/(\d+)\.yaml$/.exec(path)
      if (hop) {
        const index = Number(hop[1])
        if (index >= REDIRECT_CHAIN_HOPS) {
          res.writeHead(200, { 'Content-Type': 'application/yaml' })
          res.end(PUBLISHED_CONFIG_YAML)
          return
        }
        res.writeHead(302, { Location: `/hop/${String(index + 1)}.yaml` })
        res.end()
        return
      }
      // ONE same-origin 302 to a real config — a legitimate redirect, the shape
      // `raw.githubusercontent.com` actually serves.
      if (path === '/redirect-once.yaml') {
        res.writeHead(302, { Location: '/starter.yaml' })
        res.end()
        return
      }
      // A 302 that downgrades to cleartext on a host the operator never chose.
      if (path === '/downgrade.yaml') {
        res.writeHead(302, { Location: DOWNGRADE_HOP })
        res.end()
        return
      }
      const body = routes[path]
      if (body === undefined) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/yaml' })
      res.end(body)
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({ server, origin: `http://127.0.0.1:${port}`, requestCount: () => counter.value })
    })
  })
}

/** One document a typed host publishes, and the `Content-Type` it answers with. */
interface TypedDocument {
  readonly body: string
  readonly contentType: string
}

interface TypedConfigHost {
  readonly server: Server
  readonly origin: string
  /** Every request target the host received, query string included, in order. */
  readonly requestedUrls: () => readonly string[]
}

/**
 * Serve documents keyed by PATHNAME, each with its own `Content-Type`.
 *
 * `startConfigHost` matches the whole request target and always answers
 * `application/yaml`, which is exactly what these criteria cannot use: a signed
 * URL carries a query string the host must ignore when routing yet receive
 * intact, and the Content-Type fallback needs a host that answers something
 * other than YAML. The recorded targets are the oracle for "the signature
 * reached the publisher" — a fetch that dropped the query would still be routed
 * here, and only the log can tell.
 */
function startTypedConfigHost(
  routes: Readonly<Record<string, TypedDocument>>
): Promise<TypedConfigHost> {
  return new Promise((resolve) => {
    const received: string[] = []
    const server = createServer((req, res) => {
      const target = req.url ?? ''
      received.push(target)
      const pathname = new URL(target, 'http://fixture.invalid').pathname
      const document = routes[pathname]
      if (document === undefined) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      res.writeHead(200, { 'Content-Type': document.contentType })
      res.end(document.body)
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({
        server,
        origin: `http://127.0.0.1:${port}`,
        requestedUrls: () => [...received],
      })
    })
  })
}

/**
 * The query string of an S3 SigV4 presigned GET, as a bucket hands it out.
 *
 * Every value is the real parameter's shape — the credential scope, the
 * expiry, the 64-hex signature — so the URL is the one a user actually pastes
 * from a bucket console, not a token query invented to make a test pass.
 */
const PRESIGNED_QUERY = [
  'X-Amz-Algorithm=AWS4-HMAC-SHA256',
  'X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20261025%2Feu-west-3%2Fs3%2Faws4_request',
  'X-Amz-Date=20261025T090000Z',
  'X-Amz-Expires=900',
  'X-Amz-SignedHeaders=host',
  'X-Amz-Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
].join('&')

/** A JSON config document, for the fork that has to land as `app.json`. */
const PUBLISHED_CONFIG_JSON = `${JSON.stringify(
  {
    name: 'forked-json-from-url',
    description: 'A JSON config served from an address with no file extension',
  },
  undefined,
  2
)}\n`

/** sha256 of the exact bytes a fixture publishes, for the provenance assertion. */
const sha256Of = (content: string): string =>
  createHash('sha256').update(Buffer.from(content, 'utf-8')).digest('hex')

/** The provenance sidecar `--from-url` writes beside the forked config. */
const PROVENANCE_FILE = '.sovrium-template.json'

test.describe('US-CLI-INIT-COMMAND: Remote templates (init --template owner/repo)', () => {
  test(
    'CLI-INIT-REMOTE-001: should fail with a clear message when network is disabled',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an offline environment (SOVRIUM_DISABLE_NETWORK=1)
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-remote-001-'))

      try {
        // WHEN: init targets a remote template
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--template', 'sovrium/crm', tempDir],
          { env: { SOVRIUM_DISABLE_NETWORK: '1' } }
        )

        // THEN: it exits 1 with an actionable offline message (no partial scaffold)
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/network/i)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
      } finally {
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-002: should reject a path-traversal-shaped template ref',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a ref that is remote-shaped (contains '/') but not owner/repo
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-remote-002-'))

      try {
        // WHEN: init is invoked with a traversal-shaped ref
        const { exitCode, stderr } = await captureCliCommand('init', [
          '--template',
          '../../etc',
          tempDir,
        ])

        // THEN: it exits 1 before any network access with a parse error
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/invalid remote template|invalid GitHub owner/i)
      } finally {
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-003: should reject a git ref carrying shell metacharacters',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a well-formed owner/repo with a hostile #ref
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-remote-003-'))

      try {
        // WHEN: init is invoked with the hostile ref
        const { exitCode, stderr } = await captureCliCommand('init', [
          '--template',
          'acme/their-template#$(rm -rf /)',
          tempDir,
        ])

        // THEN: it exits 1 at ref validation, before any network access
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/invalid git ref/i)
      } finally {
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-004: should keep bare unknown names resolving against embedded templates only',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a bare (slash-less) unknown template name
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-remote-004-'))

      try {
        // WHEN: init is invoked with the bare unknown name
        const { exitCode, stderr } = await captureCliCommand('init', [
          '--template',
          'nonexistent',
          tempDir,
        ])

        // THEN: the embedded-template error (with the available list) is unchanged —
        // bare names never trigger a remote fetch
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/not found|unknown|does not exist/i)
        expect(stderr).toContain('hello-world')
      } finally {
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-005: should scaffold from a remote tarball with additive copy rules',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a local GitHub-style tarball server and a target with a pre-existing file
      const { tarball, dir: fixtureDir } = buildFixtureTarball()
      const { server, origin } = await startTarballServer(tarball)
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-remote-005-'))
      writeFileSync(join(tempDir, '.gitignore'), '# mine\n')

      try {
        // WHEN: init scaffolds from the remote template
        const { exitCode, stdout } = await captureCliCommand(
          'init',
          ['--template', 'acme/their-template', tempDir],
          { env: { ...REMOTE_ENV, SOVRIUM_TEMPLATE_HOST: origin } }
        )

        // THEN: the tree lands (config split included), .git/ never copies,
        // the pre-existing file is preserved verbatim, and a CLAUDE.md is
        // generated because the template shipped none
        expect(exitCode).toBe(0)
        expect(stdout).toContain('acme/their-template')
        expect(readFileSync(join(tempDir, 'app.yaml'), 'utf-8')).toContain('their-template')
        expect(readFileSync(join(tempDir, 'config', 'auth.yaml'), 'utf-8')).toContain(
          'emailAndPassword'
        )
        expect(existsSync(join(tempDir, '.git'))).toBe(false)
        expect(readFileSync(join(tempDir, '.gitignore'), 'utf-8')).toBe('# mine\n')
        expect(existsSync(join(tempDir, 'CLAUDE.md'))).toBe(true)
      } finally {
        server.close()
        rmSync(tempDir, { recursive: true, force: true })
        rmSync(fixtureDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-006: --from-url refuses a plain http URL and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a target directory and a PUBLIC http URL. Public on purpose: a
      //        loopback http URL is rejected by the SSRF guard first, so it
      //        could not tell a scheme refusal from a host refusal.
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-006-'))

      try {
        // WHEN: init is pointed at it
        const { exitCode, stderr } = await captureCliCommand('init', [
          '--from-url',
          'http://example.com/starters/crm.yaml',
          tempDir,
        ])

        // THEN: it exits 1 naming https, and no scaffold is left behind.
        //
        // The MESSAGE is asserted alongside the exit code, since a run can exit 1 for
        // another reason.
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/https/i)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
      } finally {
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-007: --from-url refuses a remote .ts config, naming the reason',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an https URL pointing at a TypeScript config
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-007-'))

      try {
        // WHEN: init is pointed at it
        const { exitCode, stderr } = await captureCliCommand('init', [
          '--from-url',
          'https://example.com/starters/app.ts',
          tempDir,
        ])

        // THEN: it exits 1 before any fetch, and the message says WHY rather
        // than reporting an unsupported extension: a remote `.ts` config is a
        // program fetched from a URL, and running one is a different product
        // with a different threat model. A user reaching for a `.ts` starter
        // needs the reason, not a format complaint.
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/\.ts/)
        expect(stderr).toMatch(/execut|code|program|run/i)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
        expect(existsSync(join(tempDir, 'app.ts'))).toBe(false)
      } finally {
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-008: --from-url writes the document verbatim plus the standard scaffold and its provenance',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a host publishing one valid config document
      const host = await startConfigHost({ '/starter.yaml': PUBLISHED_CONFIG_YAML })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-008-'))

      try {
        // WHEN: init forks it
        const { exitCode } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/starter.yaml`, tempDir],
          { env: REMOTE_ENV }
        )
        expect(exitCode).toBe(0)

        // THEN: the config landed BYTE-FOR-BYTE. Comments and key order are the
        // assertion, not decoration: the desktop loop is an AI editing this
        // file, and a config re-serialised through a YAML writer would arrive
        // with every explanatory line stripped.
        expect(readFileSync(join(tempDir, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)

        // AND: the ordinary scaffold came with it, so a forked project is a
        // first-class project rather than a bare config file. (The agent skills
        // this path writes are CLI-COMMANDS-SKILLS-017's to assert.)
        expect(existsSync(join(tempDir, 'CLAUDE.md'))).toBe(true)
        expect(existsSync(join(tempDir, '.env.example'))).toBe(true)
        expect(existsSync(join(tempDir, '.gitignore'))).toBe(true)

        // AND: provenance is recorded machine-readably. A header comment would
        // not survive the first AI rewrite, and a JSON config cannot carry one
        // at all — so the record is a sidecar the shell can also read to offer
        // "reset to template".
        const provenance = JSON.parse(readFileSync(join(tempDir, PROVENANCE_FILE), 'utf-8'))
        expect(provenance.source).toBe(`${host.origin}/starter.yaml`)
        expect(provenance.sha256).toBe(sha256Of(PUBLISHED_CONFIG_YAML))
        expect(provenance.file).toBe('app.yaml')
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-009: a fetched config AppSchema rejects leaves nothing behind',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a host publishing a document with a property AppSchema does not declare
      const host = await startConfigHost({ '/invalid.yaml': INVALID_CONFIG_YAML })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-009-'))

      try {
        // WHEN: init tries to fork it
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/invalid.yaml`, tempDir],
          { env: REMOTE_ENV }
        )

        // THEN: it refuses, and the directory is untouched. Decode-before-write
        // is the point: a half-scaffolded project whose config does not boot is
        // worse than no project, because the user now has to work out which of
        // the files to delete.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('not_a_real_property')
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
        expect(existsSync(join(tempDir, 'CLAUDE.md'))).toBe(false)
        expect(existsSync(join(tempDir, PROVENANCE_FILE))).toBe(false)
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-010: a fetched config carrying a remote $ref is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a host publishing a document whose `$ref` points at another host
      const host = await startConfigHost({ '/remote-ref.yaml': REMOTE_REF_CONFIG_YAML })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-010-'))

      try {
        // WHEN: init tries to fork it
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/remote-ref.yaml`, tempDir],
          { env: REMOTE_ENV }
        )

        // THEN: it refuses. Following the ref would make the fork partial, the
        // project unreproducible, and every later boot dependent on a host the
        // user never chose — which is precisely what a fork is not.
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/\$ref/)
        expect(stderr).toMatch(/remote|https?:/i)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-011: a fetched config over the 1 MB cap is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a host serving a 2 MB document at /oversized.yaml
      const host = await startConfigHost({})
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-011-'))

      try {
        // WHEN: init tries to fork it
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/oversized.yaml`, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: it refuses on size. A config document is a few KB; an unbounded
        // read at scaffold time is a memory exhaustion whose size an attacker
        // chooses.
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/size|large|1 ?MB|limit/i)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-012: the fetch happens exactly once — a later validate in the scaffolded project makes no request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a counting host publishing one valid config
      const host = await startConfigHost({ '/starter.yaml': PUBLISHED_CONFIG_YAML })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-012-'))

      try {
        // WHEN: the project is forked, and then used
        const scaffold = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/starter.yaml`, tempDir],
          { env: REMOTE_ENV }
        )
        expect(scaffold.exitCode).toBe(0)
        const afterScaffold = host.requestCount()

        const validate = await captureCliCommand('validate', ['app.yaml'], {
          cwd: tempDir,
          env: REMOTE_ENV,
        })

        // THEN: the config validates offline and the host saw no further
        // request. Counting at the SERVER is the only way to see this: a
        // re-fetch on every command would be invisible from the project
        // directory, and it is the difference between a file the user owns and
        // a link whose owner can change their running app.
        expect(validate.exitCode).toBe(0)
        expect(afterScaffold).toBe(1)
        expect(host.requestCount()).toBe(1)
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  // ─── Redirects are hops, and every hop is a new decision (013..016) ────────
  //
  // Every refusal this command advertises — https only, no private or loopback
  // target — holds for the LAST hop as for the URL the operator typed, since the
  // last hop is the one that serves the document. A chain has a hop limit too.
  //
  // A legitimate redirect still works: `raw.githubusercontent.com` redirects,
  // and a gallery link that stopped working would be a broken product.
  // CLI-INIT-REMOTE-015 is the control that pins that.

  test(
    'CLI-INIT-REMOTE-013: --from-url refuses a redirect chain longer than the hop cap, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a host serving a seven-hop chain of same-origin 302s that ends at
      //        a perfectly valid config. Nothing about any single hop is
      //        objectionable — only their number is.
      const host = await startConfigHost({ '/starter.yaml': PUBLISHED_CONFIG_YAML })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-013-'))

      try {
        // WHEN: init is pointed at the entry point
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/hop/0.yaml`, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: it refuses, and nothing is scaffolded.
        //
        // The discriminator is a SIDE EFFECT rather than a message: the chain ends at
        // a valid config, so following it to the end would create the project.
        expect(exitCode).toBe(1)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
        expect(existsSync(join(tempDir, PROVENANCE_FILE))).toBe(false)

        // AND: the refusal says what the limit was about, so an operator whose
        // legitimate link happens to redirect twice can tell this apart from a
        // dead host.
        expect(stderr).toMatch(/redirect/i)
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-014: --from-url refuses a hop that downgrades to http on a host the operator never chose',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a host whose 302 points at `http://…invalid/starter.yaml` — the
      //        scheme downgrade that hands the document to whoever is on the
      //        path. `.invalid` is reserved and never resolves, so no request can
      //        leave the machine whatever the outcome.
      const host = await startConfigHost({})
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-014-'))

      try {
        // WHEN: init is pointed at the redirecting URL
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/downgrade.yaml`, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: it refuses. The exit code and the absent scaffold are necessary but
        // NOT the discriminator: `.invalid` never resolves, so a request to it would
        // exit 1 as well.
        expect(exitCode).toBe(1)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)

        // So the assertions that matter are about WHO refused: Sovrium's own rule,
        // named.
        expect(
          stderr,
          `the refusal does not mention a redirect, so it is the transport failing to resolve a ` +
            `host it should never have been asked about — not the guard declining the hop:\n${stderr}`
        ).toMatch(/redirect/i)
        expect(
          stderr,
          `the refusal does not name the scheme rule, so an operator cannot tell a downgraded ` +
            `hop from an unreachable one:\n${stderr}`
        ).toMatch(/https/i)

        // AND: the hop is named. Which host it was sent to is the actionable
        // fact, and it is the publisher's choice rather than the operator's.
        expect(stderr).toContain('sovrium-e5-downgrade.invalid')
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-015: --from-url still forks through one legitimate redirect',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a host serving ONE same-origin 302 to a real config — the shape
      //        `raw.githubusercontent.com` actually serves, and the shape every
      //        published gallery link will have.
      //
      // This is the CONTROL for -013 and -014: refusing every redirect would satisfy
      // both, and would break every GitHub-hosted template.
      const host = await startConfigHost({ '/starter.yaml': PUBLISHED_CONFIG_YAML })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-015-'))

      try {
        // WHEN: init forks through it
        const { exitCode } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/redirect-once.yaml`, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: the fork lands, byte-for-byte, exactly as the direct fetch does
        expect(exitCode).toBe(0)
        expect(readFileSync(join(tempDir, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)

        // AND: provenance records the URL the OPERATOR gave, which is the one
        // they can check and re-fetch. The hop is an implementation detail of
        // the host, and a sidecar naming the final location would silently
        // rewrite what the user chose.
        const provenance = JSON.parse(readFileSync(join(tempDir, PROVENANCE_FILE), 'utf-8'))
        expect(provenance.source).toBe(`${host.origin}/redirect-once.yaml`)
        expect(provenance.sha256).toBe(sha256Of(PUBLISHED_CONFIG_YAML))
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-016: a fetched document that fails to decode is refused without echoing its values',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a host publishing a config whose `env:` is a mapping rather than
      //        a list — so the decode fails on a VALUE, and the value is a
      //        credential by definition.
      const host = await startConfigHost({ '/env-mapping.yaml': ENV_AS_MAPPING_CONFIG_YAML })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-016-'))

      try {
        // WHEN: init tries to fork it
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/env-mapping.yaml`, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: it refuses and leaves nothing behind, as CLI-INIT-REMOTE-009
        // already requires of any rejected document
        expect(exitCode).toBe(1)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)

        // AND: the terminal does not print the fetched document's values back.
        //
        // This is where `--from-url` parts company with every other decode in
        // the product. `reportInput: true` is justified at its call site because
        // "the input is the operator's own config file"; here it is a document
        // fetched from a URL somebody else published, and the comment on that
        // option says in as many words: do not copy this to a decode whose input
        // comes from an untrusted body. A publisher who controls the bytes
        // controls what a refusal prints into the user's terminal and CI log.
        expect(
          stderr,
          `the refusal echoed a value out of a document fetched from a URL, so what lands in the ` +
            `operator's terminal is chosen by whoever published it:\n${stderr}`
        ).not.toContain(PUBLISHED_SECRET)

        // AND: the refusal is still about the right thing. Without this the
        // assertion above is satisfied by any refusal at all — a 404, a parse
        // failure, a flag that stopped existing.
        expect(
          stderr,
          `the refusal does not name the key it objected to, so this run cannot distinguish ` +
            `"the value was stripped" from "the document never reached the decoder":\n${stderr}`
        ).toMatch(/env/i)
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  // ─── Where the format of a fetched document comes from ────────────────────
  //
  // The extension of the URL's PATH decides, never the whole URL: a query
  // string is the host's business (a signature, a download name, a cache
  // buster) and says nothing about the bytes. When the path carries no
  // extension, the response's `Content-Type` decides. When neither does, the
  // fork is refused, after the fetch and before the first write.

  test(
    'CLI-INIT-REMOTE-017: --from-url forks a presigned URL whose path ends in .yaml, sending its query string intact',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a bucket serving a config behind a SigV4 presigned GET. S3 answers
      //        an object uploaded without a type as `binary/octet-stream`, so
      //        the Content-Type cannot decide here — only the path can.
      const host = await startTypedConfigHost({
        '/sovrium-starters/crm/starter.yaml': {
          body: PUBLISHED_CONFIG_YAML,
          contentType: 'binary/octet-stream',
        },
      })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-017-'))
      const presignedUrl = `${host.origin}/sovrium-starters/crm/starter.yaml?${PRESIGNED_QUERY}`

      try {
        // WHEN: init forks the presigned URL exactly as the bucket handed it out
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--from-url', presignedUrl, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: the fork lands as app.yaml, byte for byte. The path is what is tested
        // for a `.yaml` ending, never the signature the whole URL ends in.
        expect(exitCode, stderr).toBe(0)
        expect(readFileSync(join(tempDir, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)
        expect(existsSync(join(tempDir, 'app.json'))).toBe(false)

        // AND: the publisher received the query string untouched. A fetch that
        // stripped it to get past the extension check would still be routed
        // here by pathname, and a real bucket would answer 403 to it.
        expect(host.requestedUrls()).toEqual([
          `/sovrium-starters/crm/starter.yaml?${PRESIGNED_QUERY}`,
        ])

        // AND: provenance names the file it wrote. What it records as the
        // SOURCE of a signed link is CLI-INIT-PROVENANCE-001's to assert: never the
        // URL as given, because the signature in it is a credential.
        const provenance = JSON.parse(readFileSync(join(tempDir, PROVENANCE_FILE), 'utf-8'))
        expect(provenance.file).toBe('app.yaml')
        expect(provenance.sha256).toBe(sha256Of(PUBLISHED_CONFIG_YAML))
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-018: a query string never decides the format — /starter.yaml?download=starter.json forks as app.yaml',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a host whose links carry a download name in the query, and which
      //        answers `text/plain` as raw-file hosts do
      const host = await startTypedConfigHost({
        '/starters/starter.yaml': { body: PUBLISHED_CONFIG_YAML, contentType: 'text/plain' },
      })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-018-'))

      try {
        // WHEN: init forks a URL whose PATH ends in .yaml and whose query ends in .json
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/starters/starter.yaml?download=starter.json`, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: the path decided. Were the trailing `.json` of the query read, the
        // YAML document would go through the JSON parser and the fork would fail.
        expect(exitCode, stderr).toBe(0)
        expect(readFileSync(join(tempDir, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)
        expect(existsSync(join(tempDir, 'app.json'))).toBe(false)
        const provenance = JSON.parse(readFileSync(join(tempDir, PROVENANCE_FILE), 'utf-8'))
        expect(provenance.file).toBe('app.yaml')
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-019: a URL whose path has no extension forks by Content-Type — application/yaml as app.yaml, application/json as app.json',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an API that serves starters from extensionless addresses and says
      //        what it serves. `application/yaml` is the registered YAML type
      //        (RFC 9512), not the older `application/x-yaml`.
      const host = await startTypedConfigHost({
        '/api/starters/7f3a/raw': { body: PUBLISHED_CONFIG_YAML, contentType: 'application/yaml' },
        '/api/starters/9c1e/raw': {
          body: PUBLISHED_CONFIG_JSON,
          contentType: 'application/json; charset=utf-8',
        },
      })
      const yamlDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-019-yaml-'))
      const jsonDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-019-json-'))

      try {
        // WHEN: init forks the YAML one
        const yamlRun = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/api/starters/7f3a/raw`, yamlDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: it lands as app.yaml, byte for byte, and provenance says so.
        expect(yamlRun.exitCode, yamlRun.stderr).toBe(0)
        expect(readFileSync(join(yamlDir, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)
        expect(existsSync(join(yamlDir, 'app.json'))).toBe(false)
        expect(JSON.parse(readFileSync(join(yamlDir, PROVENANCE_FILE), 'utf-8')).file).toBe(
          'app.yaml'
        )

        // WHEN: init forks the JSON one, whose type carries a charset parameter
        const jsonRun = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/api/starters/9c1e/raw`, jsonDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: it lands as app.json, byte for byte — the Content-Type chose the
        // filename exactly as an extension would have
        expect(jsonRun.exitCode, jsonRun.stderr).toBe(0)
        expect(readFileSync(join(jsonDir, 'app.json'), 'utf-8')).toBe(PUBLISHED_CONFIG_JSON)
        expect(existsSync(join(jsonDir, 'app.yaml'))).toBe(false)
        const provenance = JSON.parse(readFileSync(join(jsonDir, PROVENANCE_FILE), 'utf-8'))
        expect(provenance.file).toBe('app.json')
        expect(provenance.sha256).toBe(sha256Of(PUBLISHED_CONFIG_JSON))
      } finally {
        host.server.close()
        rmSync(yamlDir, { recursive: true, force: true })
        rmSync(jsonDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-REMOTE-020: a path with no extension served as text/plain is refused, naming both rules, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an extensionless address answering a type that names no format.
      //        The body is a valid config, so the only thing that can refuse it
      //        is the format rule — not a parse error, not the schema.
      const host = await startTypedConfigHost({
        '/share/k2p9': { body: PUBLISHED_CONFIG_YAML, contentType: 'text/plain; charset=utf-8' },
      })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-020-'))

      try {
        // WHEN: init tries to fork it
        const { exitCode, stderr } = await captureCliCommand(
          'init',
          ['--from-url', `${host.origin}/share/k2p9`, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: it exits 1 and the message gives both ways out: a path ending in
        // .yaml, .yml or .json, or a server that sends a YAML or JSON Content-Type.
        // Both halves are asserted, not just the exit code.
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/\.yaml/)
        expect(stderr).toMatch(/\.json/)
        expect(stderr).toMatch(/content-type/i)

        // AND: nothing was scaffolded, as for every other refusal
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
        expect(existsSync(join(tempDir, 'app.json'))).toBe(false)
        expect(existsSync(join(tempDir, 'CLAUDE.md'))).toBe(false)
        expect(existsSync(join(tempDir, PROVENANCE_FILE))).toBe(false)
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying the remote-template workflow end-to-end.
  // ==========================================================================
  test(
    'CLI-INIT-REMOTE-REGRESSION: remote template refs validate, fetch, and scaffold additively',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)

      await test.step('CLI-INIT-REMOTE-001: offline remote init fails with a clear message', async () => {
        const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-remote-reg-001-'))
        try {
          const { exitCode, stderr } = await captureCliCommand(
            'init',
            ['--template', 'sovrium/crm', tempDir],
            { env: { SOVRIUM_DISABLE_NETWORK: '1' } }
          )
          expect(exitCode).toBe(1)
          expect(stderr).toMatch(/network/i)
        } finally {
          rmSync(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-REMOTE-002 / CLI-INIT-REMOTE-003: hostile refs are rejected before any fetch', async () => {
        const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-remote-reg-002-'))
        try {
          const traversal = await captureCliCommand('init', ['--template', '../../etc', tempDir])
          expect(traversal.exitCode).toBe(1)
          const hostileRef = await captureCliCommand('init', [
            '--template',
            'acme/their-template#$(rm -rf /)',
            tempDir,
          ])
          expect(hostileRef.exitCode).toBe(1)
          expect(hostileRef.stderr).toMatch(/invalid git ref/i)
        } finally {
          rmSync(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-REMOTE-004: bare unknown names keep the embedded-template error', async () => {
        const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-remote-reg-004-'))
        try {
          const { exitCode, stderr } = await captureCliCommand('init', [
            '--template',
            'nonexistent',
            tempDir,
          ])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('hello-world')
        } finally {
          rmSync(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-REMOTE-005: a remote tarball scaffolds with additive rules', async () => {
        const { tarball, dir: fixtureDir } = buildFixtureTarball()
        const { server, origin } = await startTarballServer(tarball)
        const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-remote-reg-005-'))
        try {
          const { exitCode } = await captureCliCommand(
            'init',
            ['--template', 'acme/their-template', tempDir],
            { env: { ...REMOTE_ENV, SOVRIUM_TEMPLATE_HOST: origin } }
          )
          expect(exitCode).toBe(0)
          expect(readFileSync(join(tempDir, 'app.yaml'), 'utf-8')).toContain('their-template')
          expect(existsSync(join(tempDir, '.git'))).toBe(false)
        } finally {
          server.close()
          rmSync(tempDir, { recursive: true, force: true })
          rmSync(fixtureDir, { recursive: true, force: true })
        }
      })

      {
        await test.step('CLI-INIT-REMOTE-REGRESSION-2: a published config forks once, behind every refusal in the pipeline — CLI-INIT-REMOTE-006 / CLI-INIT-REMOTE-007: http and .ts are refused before any fetch', async () => {
          const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-006-'))
          try {
            const plainHttp = await captureCliCommand('init', [
              '--from-url',
              'http://example.com/starters/crm.yaml',
              tempDir,
            ])
            expect(plainHttp.exitCode).toBe(1)
            expect(plainHttp.stderr).toMatch(/https/i)

            const remoteTs = await captureCliCommand('init', [
              '--from-url',
              'https://example.com/starters/app.ts',
              tempDir,
            ])
            expect(remoteTs.exitCode).toBe(1)
            expect(remoteTs.stderr).toMatch(/execut|code|program|run/i)
            expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
          } finally {
            rmSync(tempDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-REMOTE-009 / CLI-INIT-REMOTE-010: an invalid config and a remote ref leave nothing behind', async () => {
          const host = await startConfigHost({
            '/invalid.yaml': INVALID_CONFIG_YAML,
            '/remote-ref.yaml': REMOTE_REF_CONFIG_YAML,
          })
          const invalidDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-009-'))
          const refDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-010-'))
          try {
            const invalid = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/invalid.yaml`, invalidDir],
              { env: REMOTE_ENV }
            )
            expect(invalid.exitCode).toBe(1)
            expect(existsSync(join(invalidDir, 'app.yaml'))).toBe(false)

            const remoteRef = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/remote-ref.yaml`, refDir],
              { env: REMOTE_ENV }
            )
            expect(remoteRef.exitCode).toBe(1)
            expect(existsSync(join(refDir, 'app.yaml'))).toBe(false)
          } finally {
            host.server.close()
            rmSync(invalidDir, { recursive: true, force: true })
            rmSync(refDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-REMOTE-011: an oversized document is refused on size', async () => {
          const host = await startConfigHost({})
          const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-011-'))
          try {
            const { exitCode, stderr } = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/oversized.yaml`, tempDir],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(exitCode).toBe(1)
            expect(stderr).toMatch(/size|large|1 ?MB|limit/i)
          } finally {
            host.server.close()
            rmSync(tempDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-REMOTE-008 / CLI-INIT-REMOTE-012: the fork lands verbatim, records its source, and never re-fetches', async () => {
          const host = await startConfigHost({ '/starter.yaml': PUBLISHED_CONFIG_YAML })
          const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-008-'))
          try {
            const scaffold = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/starter.yaml`, tempDir],
              { env: REMOTE_ENV }
            )
            expect(scaffold.exitCode).toBe(0)
            expect(readFileSync(join(tempDir, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)
            expect(existsSync(join(tempDir, 'CLAUDE.md'))).toBe(true)

            const provenance = JSON.parse(readFileSync(join(tempDir, PROVENANCE_FILE), 'utf-8'))
            expect(provenance.sha256).toBe(sha256Of(PUBLISHED_CONFIG_YAML))

            const validate = await captureCliCommand('validate', ['app.yaml'], {
              cwd: tempDir,
              env: REMOTE_ENV,
            })
            expect(validate.exitCode).toBe(0)
            expect(host.requestCount()).toBe(1)
          } finally {
            host.server.close()
            rmSync(tempDir, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-INIT-REMOTE-REGRESSION-3: every hop is re-validated, a legitimate one still forks, and a refusal echoes nothing — CLI-INIT-REMOTE-013: a chain longer than the cap is refused and writes nothing', async () => {
          const host = await startConfigHost({ '/starter.yaml': PUBLISHED_CONFIG_YAML })
          const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-013-'))
          try {
            const { exitCode, stderr } = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/hop/0.yaml`, tempDir],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(exitCode).toBe(1)
            expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)
            expect(stderr).toMatch(/redirect/i)
          } finally {
            host.server.close()
            rmSync(tempDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-REMOTE-014: a hop downgrading to http is refused by the guard, naming the hop', async () => {
          const host = await startConfigHost({})
          const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-014-'))
          try {
            const { exitCode, stderr } = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/downgrade.yaml`, tempDir],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(exitCode).toBe(1)
            expect(stderr).toMatch(/redirect/i)
            expect(stderr).toMatch(/https/i)
            expect(stderr).toContain('sovrium-e5-downgrade.invalid')
          } finally {
            host.server.close()
            rmSync(tempDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-REMOTE-015: one legitimate redirect still forks byte-for-byte', async () => {
          const host = await startConfigHost({ '/starter.yaml': PUBLISHED_CONFIG_YAML })
          const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-015-'))
          try {
            const { exitCode } = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/redirect-once.yaml`, tempDir],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(exitCode).toBe(0)
            expect(readFileSync(join(tempDir, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)
          } finally {
            host.server.close()
            rmSync(tempDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-REMOTE-016: a rejected fetched document echoes no value', async () => {
          const host = await startConfigHost({ '/env-mapping.yaml': ENV_AS_MAPPING_CONFIG_YAML })
          const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-016-'))
          try {
            const { exitCode, stderr } = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/env-mapping.yaml`, tempDir],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(exitCode).toBe(1)
            expect(stderr).not.toContain(PUBLISHED_SECRET)
            expect(stderr).toMatch(/env/i)
          } finally {
            host.server.close()
            rmSync(tempDir, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-INIT-REMOTE-017 / CLI-INIT-REMOTE-018: the path decides the format, and the query string is sent intact', async () => {
          const host = await startTypedConfigHost({
            '/sovrium-starters/crm/starter.yaml': {
              body: PUBLISHED_CONFIG_YAML,
              contentType: 'binary/octet-stream',
            },
            '/starters/starter.yaml': { body: PUBLISHED_CONFIG_YAML, contentType: 'text/plain' },
          })
          const presignedDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-017-'))
          const downloadDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-018-'))
          const presignedUrl = `${host.origin}/sovrium-starters/crm/starter.yaml?${PRESIGNED_QUERY}`
          try {
            const presigned = await captureCliCommand(
              'init',
              ['--from-url', presignedUrl, presignedDir],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(presigned.exitCode, presigned.stderr).toBe(0)
            expect(readFileSync(join(presignedDir, 'app.yaml'), 'utf-8')).toBe(
              PUBLISHED_CONFIG_YAML
            )
            expect(host.requestedUrls()).toEqual([
              `/sovrium-starters/crm/starter.yaml?${PRESIGNED_QUERY}`,
            ])
            const provenance = JSON.parse(
              readFileSync(join(presignedDir, PROVENANCE_FILE), 'utf-8')
            )
            expect(provenance.file).toBe('app.yaml')

            const download = await captureCliCommand(
              'init',
              [
                '--from-url',
                `${host.origin}/starters/starter.yaml?download=starter.json`,
                downloadDir,
              ],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(download.exitCode, download.stderr).toBe(0)
            expect(readFileSync(join(downloadDir, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)
            expect(existsSync(join(downloadDir, 'app.json'))).toBe(false)
          } finally {
            host.server.close()
            rmSync(presignedDir, { recursive: true, force: true })
            rmSync(downloadDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-REMOTE-019 / CLI-INIT-REMOTE-020: an extensionless path forks by Content-Type, and a type naming no format is refused', async () => {
          const host = await startTypedConfigHost({
            '/api/starters/7f3a/raw': {
              body: PUBLISHED_CONFIG_YAML,
              contentType: 'application/yaml',
            },
            '/api/starters/9c1e/raw': {
              body: PUBLISHED_CONFIG_JSON,
              contentType: 'application/json; charset=utf-8',
            },
            '/share/k2p9': {
              body: PUBLISHED_CONFIG_YAML,
              contentType: 'text/plain; charset=utf-8',
            },
          })
          const yamlDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-019-yaml-'))
          const jsonDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-019-json-'))
          const refusedDir = mkdtempSync(join(tmpdir(), 'sovrium-fromurl-reg-020-'))
          try {
            const yamlRun = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/api/starters/7f3a/raw`, yamlDir],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(yamlRun.exitCode, yamlRun.stderr).toBe(0)
            expect(readFileSync(join(yamlDir, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)

            const jsonRun = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/api/starters/9c1e/raw`, jsonDir],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(jsonRun.exitCode, jsonRun.stderr).toBe(0)
            expect(readFileSync(join(jsonDir, 'app.json'), 'utf-8')).toBe(PUBLISHED_CONFIG_JSON)
            expect(existsSync(join(jsonDir, 'app.yaml'))).toBe(false)

            const refused = await captureCliCommand(
              'init',
              ['--from-url', `${host.origin}/share/k2p9`, refusedDir],
              { env: REMOTE_ENV, timeout: 60_000 }
            )
            expect(refused.exitCode).toBe(1)
            expect(refused.stderr).toMatch(/\.yaml/)
            expect(refused.stderr).toMatch(/\.json/)
            expect(refused.stderr).toMatch(/content-type/i)
            expect(existsSync(join(refusedDir, 'app.yaml'))).toBe(false)
            expect(existsSync(join(refusedDir, 'app.json'))).toBe(false)
            expect(existsSync(join(refusedDir, PROVENANCE_FILE))).toBe(false)
          } finally {
            host.server.close()
            rmSync(yamlDir, { recursive: true, force: true })
            rmSync(jsonDir, { recursive: true, force: true })
            rmSync(refusedDir, { recursive: true, force: true })
          }
        })
      }
    }
  )
})
