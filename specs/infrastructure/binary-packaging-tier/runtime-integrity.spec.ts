/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import {
  ISOLATED_BUILD_TIMEOUT_MS,
  buildBinaryIsolated,
  requireExecutableBinary,
  spawnBinaryInTempDir,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for Binary Packaging Tier — runtime integrity & embedded-vs-disk isolation (@packaging)
 *
 * Source: docs/user-stories/as-developer/infrastructure/binary-packaging-tier.md
 * US: US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-004
 *
 * Two complementary concerns live here:
 *
 *   - PACKAGING ARTIFACT INTEGRITY: the build produces a single native executable, the executable's
 *     header is platform-correct, and build artifacts are excluded from the source tree / npm
 *     manifest. RUNTIME-001 builds via the isolated `buildBinaryIsolated` worktree harness so the
 *     asset generators never dirty the committed `src/`; RUNTIME-002..006 inspect the
 *     guaranteed-prebuilt repo-root binary.
 *
 *   - CLEAN-WORKING-DIRECTORY RUNTIME INTEGRITY: the binary launched from a fresh `mkdtemp` cwd is
 *     reachable on its advertised URL, serves embedded assets with NO repo `dist/`/`src/`/`specs/`
 *     on disk, and produces byte-deterministic CSS across independent temp dirs. RUNTIME-007..009.
 *     These use the shared `spawnBinaryInTempDir` harness centralized in `specs/fixtures/cli.ts`.
 *
 * The clean-cwd harness is the hard rule that makes the embedded-vs-disk
 * distinction observable: a binary launched from the repo root can silently
 * fall back to repo files that will not exist on a customer machine.
 */

const PROJECT_ROOT = process.cwd()
const BINARY_NAME = 'sovrium'
const BINARY_PATH = join(PROJECT_ROOT, BINARY_NAME)
const THEMED_FIXTURE_PATH = join(PROJECT_ROOT, 'specs/fixtures/themed-binary-app.yaml')

/**
 * Hard-fail when the guaranteed-built binary is absent; return false (→ skip)
 * only on a host that cannot execute it (e.g. unsigned Mach-O on macOS 26.x).
 */
async function binaryRunnable(): Promise<boolean> {
  return requireExecutableBinary(BINARY_PATH)
}

/**
 * A press office's photo form, placed on a page: one attachment field that
 * accepts `image/*`. In a compiled (minified) binary, the page's own form script
 * is the one that decides at pick time whether a file is kept — so this config
 * exercises the inline form runtime exactly as a release build ships it.
 */
const PHOTO_FORM_APP_YAML = `name: press-photos
buckets:
  - name: media
    allowedMimeTypes: ['image/*']
tables:
  - id: 1
    name: press_photos
    permissions: { read: all, create: all, update: all, delete: all }
    fields:
      - { id: 1, name: caption, type: single-line-text }
      - { id: 2, name: photo, type: single-attachment, bucket: media }
forms:
  - id: 1
    name: press-photo
    title: Send a press photo
    submitTo: { table: press_photos }
    fields:
      - { kind: table-field, column: caption, label: Caption }
      - { kind: table-field, column: photo, label: Photo, accept: 'image/*' }
pages:
  - name: home
    path: /
    meta: { lang: en-US, title: Press photos, description: Send us a press photo }
    components:
      - { type: form, formRef: press-photo }
`

/** The eight-byte PNG signature, then payload: a small photo as a camera app saves it. */
const PNG_PHOTO = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(2048, 0x2a),
])

/** An SVG with a script in it: the file an `image/*` field must refuse (the server's own rule). */
const SCRIPTED_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
)

/**
 * CLI-PACKAGING-RUNTIME-010's criterion, shared by the @spec and its regression
 * step: on a page served by the compiled binary, a PNG picked on an `image/*`
 * field is kept (its chip appears) with no script error, and an SVG picked on
 * the same field is refused with the field's own message.
 */
async function expectAcceptListedFilePickWorksInCompiledBinary(page: Page): Promise<void> {
  const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
    files: { 'app.yaml': PHOTO_FORM_APP_YAML },
    waitForServer: true,
    timeoutMs: 60_000,
  })
  try {
    const scriptErrors: string[] = []
    page.on('pageerror', (error) => scriptErrors.push(error.message))
    await page.goto(result.url as string)
    const photo = page.locator('input[type="file"][name="photo"]')
    await expect(photo).toHaveAttribute('accept', 'image/*')

    // WHEN: the visitor picks a PNG on the image/* field
    await photo.setInputFiles({ name: 'launch-day.png', mimeType: 'image/png', buffer: PNG_PHOTO })

    // THEN: the photo is kept — its chip is drawn — and the page threw nothing. A
    // minifier that renamed the inlined rule but not its caller would throw a
    // `ReferenceError` here.
    const keptPhoto = page.locator('[data-form-file-chip="launch-day.png"]')
    await expect
      .poll(async () => ({ kept: await keptPhoto.count(), scriptErrors: [...scriptErrors] }))
      .toEqual({ kept: 1, scriptErrors: [] })

    // AND: an SVG picked on the same field is refused there and then, so the
    // rule really ran rather than being skipped
    await photo.setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: SCRIPTED_SVG })
    await expect(page.getByText(/File type not accepted/)).toBeVisible()
    await expect(page.locator('[data-form-file-chip="logo.svg"]')).toHaveCount(0)
    expect(scriptErrors).toEqual([])
  } finally {
    await result.cleanup()
  }
}

/** Fetch the compiled stylesheet body from a running server's CSS route. */
async function fetchCssBody(serverUrl: string): Promise<string> {
  const response = await fetch(`${serverUrl}/assets/output.css`)
  return response.text()
}

/**
 * CLI-PACKAGING-RUNTIME-011's criterion, shared by the @spec and the
 * regression: two starts of the compiled binary over a private temp directory
 * leave no unpacked `sovrium-migrations-*` folder behind.
 */
async function expectRestartsLeaveNoMigrationsFolder(): Promise<void> {
  const privateTmp = await mkdtemp(join(tmpdir(), 'sovrium-tmpdir-417-'))
  const migrationFolders = async (): Promise<string[]> =>
    (await readdir(privateTmp)).filter((entry) => entry.startsWith('sovrium-migrations-'))
  try {
    expect(await migrationFolders()).toEqual([])

    // WHEN: the binary starts on a fresh SQLite database, serves, and
    // stops — twice, the second time over the database the first created
    for (let start = 1; start <= 2; start += 1) {
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
        files: { 'app.yaml': 'name: restart-often-app' },
        env: { TMPDIR: privateTmp, SOVRIUM_DATA_DIR: join(privateTmp, 'data') },
        waitForServer: true,
        timeoutMs: 60_000,
      })
      try {
        // AND (control): the server really came up and answered
        expect((await fetch(`${result.url}/api/health`)).status).toBe(200)
      } finally {
        await result.cleanup()
      }
    }

    // THEN: no unpacked migrations folder is left in the temp directory
    expect(await migrationFolders()).toEqual([])
  } finally {
    await rm(privateTmp, { recursive: true, force: true })
  }
}

/**
 * CLI-PACKAGING-RUNTIME-012's criterion: the compiled binary runs a code step
 * that awaits `context.actions` and returns its output. A code step runs on a
 * worker whose script is a second entrypoint of the compiled binary, so this
 * fails when that entrypoint is not embedded — from source, the script is
 * simply on disk.
 */
async function expectCodeStepRunsInCompiledBinary(): Promise<void> {
  const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
    files: {
      'app.yaml': [
        'name: workshop-intake',
        'tables:',
        '  - id: 1',
        '    name: requests',
        '    fields:',
        '      - { id: 1, name: summary, type: single-line-text }',
        'automations:',
        '  - name: intake',
        '    trigger: { type: webhook, method: POST }',
        '    actions:',
        '      - name: file',
        '        type: code',
        '        operator: runTypescript',
        '        props:',
        "          inputData: { text: '{{trigger.data.text}}' }",
        '          code: |',
        '            async function execute(context) {',
        "              const created = await context.actions.record.create({ table: 'requests', data: { summary: context.inputData.text.toUpperCase() } })",
        "              return { filed: context.inputData.text.length, created: created === undefined ? 'no' : 'yes' }",
        '            }',
        '      - name: answer',
        '        type: webhook',
        '        operator: response',
        "        props: { status: 200, body: { filed: '{{steps.file.filed}}', created: '{{steps.file.created}}' } }",
      ].join('\n'),
    },
    waitForServer: true,
    timeoutMs: 60_000,
  })
  try {
    // WHEN: the webhook starts the automation
    const response = await fetch(`${result.url}/api/automations/intake/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'kiln door sticks' }),
    })

    // THEN: the code step ran, its action call came back, and its output reached the answer
    expect(response.status).toBe(200)
    const body = (await response.json()) as { readonly filed: unknown; readonly created: string }
    expect(String(body.filed)).toBe('16')
    expect(body.created).toBe('yes')
  } finally {
    await result.cleanup()
  }
}

test.describe('US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-004: Runtime integrity @packaging', () => {
  // -------------------------------------------------------------------------
  // Packaging artifact integrity (repo-root harness).
  // -------------------------------------------------------------------------

  test(
    'CLI-PACKAGING-RUNTIME-001: bun run build:binary produces a single executable file',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(ISOLATED_BUILD_TIMEOUT_MS + 120_000)

      // GIVEN: The sovrium source tree and build configuration
      // WHEN: bun run build:binary is executed against a CLEAN CHECKOUT (an
      //       isolated git worktree) so the asset generators write the
      //       throwaway worktree's src/, never this repo's committed src/ —
      //       a test must never leave the working tree dirty.
      const build = await buildBinaryIsolated()

      // THEN: A single executable binary is produced (in the worktree root)
      try {
        if (build.exitCode !== 0) {
          console.error(`build:binary failed (exit ${build.exitCode})\noutput: ${build.output}`)
        }
        expect(build.exitCode).toBe(0)
        // A Bun compile is at least 1 MB
        expect(build.binarySize).toBeGreaterThan(1_000_000)
      } finally {
        await build.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-002: the binary is a native executable that runs without Bun or Node.js',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled sovrium binary (guaranteed built before this tier)
      const binaryExists = await stat(BINARY_PATH)
        .then(() => true)
        .catch(() => false)
      expect(binaryExists).toBe(true)

      // WHEN: The binary file header is inspected
      const header = readFileSync(BINARY_PATH).subarray(0, 4)

      // THEN: It is a native executable (ELF on Linux, Mach-O on macOS) — no
      //       JavaScript runtime is required on the target host
      const isELF = header[0] === 0x7f && header[1] === 0x45
      const isMachO = (header[0] === 0xcf || header[0] === 0xce) && header[1] === 0xfa
      const isUniversal = header[0] === 0xca && header[1] === 0xfe
      expect(isELF || isMachO || isUniversal).toBe(true)
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-003: the binary is a valid ELF executable on Linux x64',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: Running on Linux x64 with a compiled binary present
      if (process.platform !== 'linux' || process.arch !== 'x64') {
        test.skip()
        return
      }
      // The binary is guaranteed built before this tier runs.
      const binaryExists = await stat(BINARY_PATH)
        .then(() => true)
        .catch(() => false)
      expect(binaryExists).toBe(true)

      // WHEN: The compiled binary is inspected on Linux x64
      // THEN: It is executable and carries the ELF magic
      const stats = await stat(BINARY_PATH)
      expect(stats.mode & 0o100).toBeGreaterThan(0)
      const header = readFileSync(BINARY_PATH).subarray(0, 4)
      expect(header[0]).toBe(0x7f)
      expect(header[1]).toBe(0x45)
      expect(header[2]).toBe(0x4c)
      expect(header[3]).toBe(0x46)
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-004: the binary is a valid ELF executable on Linux arm64',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: Running on Linux arm64 with a compiled binary present
      if (process.platform !== 'linux' || process.arch !== 'arm64') {
        test.skip()
        return
      }
      // The binary is guaranteed built before this tier runs.
      const binaryExists = await stat(BINARY_PATH)
        .then(() => true)
        .catch(() => false)
      expect(binaryExists).toBe(true)

      // WHEN: The compiled binary is inspected on Linux arm64
      // THEN: It is executable and carries the ELF magic
      const stats = await stat(BINARY_PATH)
      expect(stats.mode & 0o100).toBeGreaterThan(0)
      const header = readFileSync(BINARY_PATH).subarray(0, 4)
      expect(header[0]).toBe(0x7f)
      expect(header[1]).toBe(0x45)
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-005: the binary is a valid Mach-O executable on macOS',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: Running on macOS with a compiled binary present
      if (process.platform !== 'darwin') {
        test.skip()
        return
      }
      // The binary is guaranteed built before this tier runs.
      const binaryExists = await stat(BINARY_PATH)
        .then(() => true)
        .catch(() => false)
      expect(binaryExists).toBe(true)

      // WHEN: The compiled binary is inspected on macOS
      // THEN: It is executable and carries Mach-O / universal magic
      const stats = await stat(BINARY_PATH)
      expect(stats.mode & 0o100).toBeGreaterThan(0)
      const header = readFileSync(BINARY_PATH).subarray(0, 4)
      const isMachO64 = header[0] === 0xcf && header[1] === 0xfa
      const isMachO32 = header[0] === 0xce && header[1] === 0xfa
      const isUniversal = header[0] === 0xca && header[1] === 0xfe
      expect(isMachO64 || isMachO32 || isUniversal).toBe(true)
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-006: build artifacts are excluded from the source tree and npm manifest',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: The package.json `files` field defines the distributed contents
      const packageJson = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf-8'))
      const filesField: string[] = packageJson.files || []

      // WHEN: The distribution inclusion rules are inspected
      // THEN: Compiled binaries are NOT included in the npm package
      const includesBinary = filesField.some(
        (pattern: string) =>
          pattern === BINARY_NAME ||
          pattern === `./${BINARY_NAME}` ||
          pattern.includes('sovrium-linux') ||
          pattern.includes('sovrium-darwin') ||
          pattern.includes('sovrium-win')
      )
      expect(includesBinary).toBe(false)

      // ...the expected package contents are still present
      expect(filesField).toContain('dist/**/*.js')
      expect(filesField).toContain('src/templates/**')
      // The per-template Claude bundle ships INSIDE src/templates/**, so no root
      // agents/ payload belongs in the npm manifest.
      expect(filesField).not.toContain('agents/**')

      // ...and .gitignore keeps compiled binaries out of version control
      const gitignorePath = join(PROJECT_ROOT, '.gitignore')
      if (existsSync(gitignorePath)) {
        const gitignore = readFileSync(gitignorePath, 'utf-8')
        const hasBinaryIgnore =
          gitignore.includes('/sovrium') ||
          gitignore.includes('sovrium-linux') ||
          gitignore.includes('sovrium-darwin') ||
          gitignore.includes('*.bin')
        expect(hasBinaryIgnore).toBe(true)
      }
    }
  )

  // -------------------------------------------------------------------------
  // Clean-working-directory runtime integrity (uses the shared
  // `spawnBinaryInTempDir` harness from `specs/fixtures/cli.ts`).
  // -------------------------------------------------------------------------

  test(
    'CLI-PACKAGING-RUNTIME-007: a binary-launched server is reachable on its advertised URL from a clean temp dir',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary started against a themed config in a clean temp dir
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
      })

      // WHEN: A request is made to the advertised startup URL
      try {
        // THEN: The URL was advertised and answers GET / within the timeout
        expect(result.url).toBeDefined()
        const response = await fetch(result.url as string)
        expect(response.status).toBeGreaterThanOrEqual(200)
        expect(response.status).toBeLessThan(500)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-008: asset serving works with no repo source tree in cwd',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary server whose cwd is a fresh temp dir
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
      })

      // WHEN: CSS is fetched from the binary server
      try {
        // THEN: The cwd has NO repo dist/, src/, or specs/ — yet the embedded
        //       CSS engine still serves a real stylesheet, proving the read
        //       came from the embedded payload, not disk
        expect(existsSync(join(result.cwd, 'dist'))).toBe(false)
        expect(existsSync(join(result.cwd, 'src'))).toBe(false)
        expect(existsSync(join(result.cwd, 'specs'))).toBe(false)

        const css = await fetchCssBody(result.url as string)
        expect(css.length).toBeGreaterThan(1000)
        expect(css).toContain('@layer')
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-009: the same binary serves byte-identical CSS from two independent temp dirs',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: A minimal default-theme config (no custom theme block) — its
      //        compiled CSS must be deterministic across runs
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const configFiles = { 'app.yaml': 'name: packaging-determinism-app' }

      // WHEN: The same binary is started from two INDEPENDENT temp dirs
      const first = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
        files: configFiles,
        waitForServer: true,
        timeoutMs: 60_000,
      })
      let firstCss: string
      try {
        firstCss = await fetchCssBody(first.url as string)
      } finally {
        await first.cleanup()
      }

      const second = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
        files: configFiles,
        waitForServer: true,
        timeoutMs: 60_000,
      })
      let secondCss: string
      try {
        secondCss = await fetchCssBody(second.url as string)
      } finally {
        await second.cleanup()
      }

      // THEN: Both runs produce a non-empty stylesheet that is byte-identical —
      //       no working-directory contamination of the embedded payload
      expect(firstCss.length).toBeGreaterThan(0)
      expect(secondCss).toBe(firstCss)
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-010: a form field with an accept list keeps an accepted file and refuses another in the compiled binary, with no script error',
    { tag: ['@spec', '@domain:packaging'] },
    async ({ page }) => {
      test.setTimeout(120_000)

      // GIVEN: the compiled binary, started from a clean temp dir against a page
      // whose form has a photo field accepting image/* — the release build, where
      // the page's form script is minified (a dev build keeps names and hides it)
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      // WHEN: the visitor picks a PNG, then an SVG, on that field
      // THEN: the PNG is kept with no script error, and the SVG is refused
      await expectAcceptListedFilePickWorksInCompiledBinary(page)
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-011: starting the compiled binary twice leaves no migrations folder behind in the temp directory',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(150_000)

      // GIVEN: the compiled binary and a private temp directory, so the count
      // reads only what this binary leaves there
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      // WHEN: the binary starts on a fresh SQLite database, serves and stops, twice
      // THEN: no unpacked migrations folder is left in the temp directory
      await expectRestartsLeaveNoMigrationsFolder()
    }
  )

  test(
    'CLI-PACKAGING-RUNTIME-012: the compiled binary runs a code step that awaits context.actions and returns its output, so the code-step worker is embedded in the binary',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: the compiled binary, started from a clean temp dir against an app
      // whose webhook automation files a request through a code step
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      // WHEN: the webhook is called
      // THEN: the code step's action call and its output come back in the answer
      await expectCodeStepRunsInCompiledBinary()
    }
  )

  // -------------------------------------------------------------------------
  // Regression: the artifact-integrity steps run unconditionally; the clean-cwd
  // steps run against the built binary via the shared harness. Each step keeps
  // its own skip guards so it no-ops cleanly when the binary is absent.
  // -------------------------------------------------------------------------
  test(
    'CLI-PACKAGING-RUNTIME-REGRESSION: full runtime-integrity workflow @packaging',
    { tag: ['@regression', '@domain:packaging'] },
    async ({ page }) => {
      test.setTimeout(ISOLATED_BUILD_TIMEOUT_MS + 180_000)

      await test.step('CLI-PACKAGING-RUNTIME-001: build produces a single executable', async () => {
        // Build from an isolated git worktree so generators never dirty this
        // repo's committed src/ (see buildBinaryIsolated).
        const build = await buildBinaryIsolated()
        try {
          if (build.exitCode !== 0) {
            console.error(`build:binary failed (exit ${build.exitCode})\noutput: ${build.output}`)
          }
          expect(build.exitCode).toBe(0)
          expect(build.binarySize).toBeGreaterThan(1_000_000)
        } finally {
          await build.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-RUNTIME-002: native executable header', async () => {
        const binaryExists = await stat(BINARY_PATH)
          .then(() => true)
          .catch(() => false)
        if (!binaryExists) return
        const header = readFileSync(BINARY_PATH).subarray(0, 4)
        const isELF = header[0] === 0x7f && header[1] === 0x45
        const isMachO = (header[0] === 0xcf || header[0] === 0xce) && header[1] === 0xfa
        const isUniversal = header[0] === 0xca && header[1] === 0xfe
        expect(isELF || isMachO || isUniversal).toBe(true)
      })

      await test.step('CLI-PACKAGING-RUNTIME-003: valid ELF executable on Linux x64', async () => {
        if (process.platform !== 'linux' || process.arch !== 'x64') return
        const binaryExists = await stat(BINARY_PATH)
          .then(() => true)
          .catch(() => false)
        if (!binaryExists) return
        const stats = await stat(BINARY_PATH)
        const header = readFileSync(BINARY_PATH).subarray(0, 4)
        expect(stats.mode & 0o100).toBeGreaterThan(0)
        expect(header[0]).toBe(0x7f)
        expect(header[1]).toBe(0x45)
        expect(header[2]).toBe(0x4c)
        expect(header[3]).toBe(0x46)
      })

      await test.step('CLI-PACKAGING-RUNTIME-004: valid ELF executable on Linux arm64', async () => {
        if (process.platform !== 'linux' || process.arch !== 'arm64') return
        const binaryExists = await stat(BINARY_PATH)
          .then(() => true)
          .catch(() => false)
        if (!binaryExists) return
        const stats = await stat(BINARY_PATH)
        const header = readFileSync(BINARY_PATH).subarray(0, 4)
        expect(stats.mode & 0o100).toBeGreaterThan(0)
        expect(header[0]).toBe(0x7f)
        expect(header[1]).toBe(0x45)
      })

      await test.step('CLI-PACKAGING-RUNTIME-005: valid Mach-O executable on macOS', async () => {
        if (process.platform !== 'darwin') return
        const binaryExists = await stat(BINARY_PATH)
          .then(() => true)
          .catch(() => false)
        if (!binaryExists) return
        const stats = await stat(BINARY_PATH)
        const header = readFileSync(BINARY_PATH).subarray(0, 4)
        expect(stats.mode & 0o100).toBeGreaterThan(0)
        const isMachO64 = header[0] === 0xcf && header[1] === 0xfa
        const isMachO32 = header[0] === 0xce && header[1] === 0xfa
        const isUniversal = header[0] === 0xca && header[1] === 0xfe
        expect(isMachO64 || isMachO32 || isUniversal).toBe(true)
      })

      await test.step('CLI-PACKAGING-RUNTIME-006: artifacts excluded from source tree', async () => {
        const packageJson = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf-8'))
        const filesField: string[] = packageJson.files || []
        const includesBinary = filesField.some(
          (pattern: string) =>
            pattern === BINARY_NAME ||
            pattern === `./${BINARY_NAME}` ||
            pattern.includes('sovrium-linux') ||
            pattern.includes('sovrium-darwin') ||
            pattern.includes('sovrium-win')
        )
        expect(includesBinary).toBe(false)
        expect(filesField).toContain('dist/**/*.js')
        expect(filesField).toContain('src/templates/**')
        // The per-template Claude bundle ships INSIDE src/templates/**, so no root
        // agents/ payload belongs in the npm manifest.
        expect(filesField).not.toContain('agents/**')
      })

      await test.step('CLI-PACKAGING-RUNTIME-007: server reachable on advertised URL from clean cwd', async () => {
        if (!(await binaryRunnable())) return
        const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
          waitForServer: true,
          timeoutMs: 60_000,
        })
        try {
          expect(result.url).toBeDefined()
          const response = await fetch(result.url as string)
          expect(response.status).toBeGreaterThanOrEqual(200)
          expect(response.status).toBeLessThan(500)
        } finally {
          await result.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-RUNTIME-008: asset serving with no repo tree in cwd', async () => {
        if (!(await binaryRunnable())) return
        const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
          waitForServer: true,
          timeoutMs: 60_000,
        })
        try {
          expect(existsSync(join(result.cwd, 'dist'))).toBe(false)
          expect(existsSync(join(result.cwd, 'src'))).toBe(false)
          expect(existsSync(join(result.cwd, 'specs'))).toBe(false)
          const css = await fetchCssBody(result.url as string)
          expect(css.length).toBeGreaterThan(1000)
          expect(css).toContain('@layer')
        } finally {
          await result.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-RUNTIME-009: byte-identical CSS from two temp dirs', async () => {
        if (!(await binaryRunnable())) return
        const configFiles = { 'app.yaml': 'name: packaging-determinism-app' }

        const first = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
          files: configFiles,
          waitForServer: true,
          timeoutMs: 60_000,
        })
        let firstCss: string
        try {
          firstCss = await fetchCssBody(first.url as string)
        } finally {
          await first.cleanup()
        }

        const second = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
          files: configFiles,
          waitForServer: true,
          timeoutMs: 60_000,
        })
        let secondCss: string
        try {
          secondCss = await fetchCssBody(second.url as string)
        } finally {
          await second.cleanup()
        }

        expect(firstCss.length).toBeGreaterThan(0)
        expect(secondCss).toBe(firstCss)
      })

      await test.step('CLI-PACKAGING-RUNTIME-010: an accept-listed file pick works in the compiled binary', async () => {
        if (!(await binaryRunnable())) return
        await expectAcceptListedFilePickWorksInCompiledBinary(page)
      })

      await test.step('CLI-PACKAGING-RUNTIME-011: two starts leave no migrations folder in the temp directory', async () => {
        if (!(await binaryRunnable())) return
        await expectRestartsLeaveNoMigrationsFolder()
      })

      await test.step('CLI-PACKAGING-RUNTIME-012: the compiled binary runs a code step that awaits context.actions', async () => {
        if (!(await binaryRunnable())) return
        await expectCodeStepRunsInCompiledBinary()
      })
    }
  )
})
