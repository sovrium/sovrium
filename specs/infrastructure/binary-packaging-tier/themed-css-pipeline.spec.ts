/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  createTempConfigFile,
  cleanupTempConfigFile,
  requireExecutableBinary,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures/cli'
import { TEST_SERVER_BIND_HOST } from '@/specs/fixtures/server'
import type { ChildProcess } from 'node:child_process'

/**
 * E2E Tests for Binary Packaging Tier — native-free themed CSS served by a binary (@packaging)
 *
 * Source: docs/user-stories/as-developer/infrastructure/binary-packaging-tier.md
 * US: US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-002 (GitHub issue #19)
 *
 * The standalone binary cannot load native `.node` CSS addons, so it serves its themed
 * stylesheet via the native-free CSS engine (build-time candidate scan unioned with the
 * operator's authored utility classes). These specs boot the binary's HTTP server and assert a
 * complete, themed `/assets/output.css`.
 */

const PROJECT_ROOT = process.cwd()
const BINARY_PATH = join(PROJECT_ROOT, 'sovrium')
const THEMED_FIXTURE_PATH = join(PROJECT_ROOT, 'specs/fixtures/themed-binary-app.yaml')

/** Result of starting a server process: its URL and a cleanup function. */
interface StartedServer {
  readonly url: string
  readonly stop: () => Promise<void>
}

/**
 * Start a Sovrium server from a config file and wait for the startup URL.
 *
 * Works for both the compiled binary (`command` = absolute binary path) and
 * the from-source runtime (`command` = 'bun'). CLI-PACKAGING-CSS-006 uses both
 * sides for the binary-vs-dev equivalence check.
 *
 * Every boot gets BOTH a private lock dir and a private `SOVRIUM_DATA_DIR`,
 * for the same reason: the lock dir alone isolates the PID file, not the
 * state. `SOVRIUM_DATA_DIR` relocates the entire `.sovrium/` tree — the
 * zero-config SQLite database included — and without it `parseDataDir()`
 * resolves `./.sovrium` against the child's cwd, which is the repo root and
 * therefore byte-identical for every server this file spawns. With
 * `DATABASE_URL` unset, SQLite is the zero-config default
 * (`<dataDir>/database.db`), so under `fullyParallel` these boots would run
 * their migrations against ONE `database.db` and lose the race as
 * `[MigrationError] … SQLiteError: database is locked`, in a different test
 * each run. This mirrors {@link startCliWithConfigFile}, where the same
 * per-spawn data dir is already the default.
 */
async function startServerProcess(
  command: string,
  args: readonly string[],
  extraEnv: Record<string, string> = {}
): Promise<StartedServer> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-packaging-css-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-packaging-css-data-'))
  const child: ChildProcess = spawn(command, [...args], {
    env: {
      ...process.env,
      PORT: '0',
      SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      ...extraEnv,
    },
    stdio: 'pipe',
  })

  const buffer: string[] = []
  const stop = async (): Promise<void> => {
    child.kill('SIGTERM')
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve()
        return
      }
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 4000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
    await rm(lockDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
  }

  return new Promise<StartedServer>((resolve, reject) => {
    let settled = false

    const onData = (data: Buffer): void => {
      buffer.push(data.toString())
      const match = buffer.join('').match(/http:\/\/[^:\s]+:(\d+)/)
      if (match && !settled) {
        settled = true
        resolve({ url: `http://${TEST_SERVER_BIND_HOST}:${match[1]}`, stop })
      }
    }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)

    child.on('error', (error) => {
      if (!settled) {
        settled = true
        reject(new Error(`Failed to start server: ${error.message}`))
      }
    })
    child.on('exit', (code) => {
      if (!settled) {
        settled = true
        reject(
          new Error(`Server exited with code ${code} before startup. Output: ${buffer.join('')}`)
        )
      }
    })

    setTimeout(() => {
      if (!settled) {
        settled = true
        child.kill('SIGKILL')
        reject(new Error(`Server did not start within 30s. Output: ${buffer.join('')}`))
      }
    }, 30_000)
  })
}

/** Fetch the compiled stylesheet from a running server's CSS route. */
async function fetchOutputCss(
  serverUrl: string
): Promise<{ status: number; contentType: string | null; body: string }> {
  const response = await fetch(`${serverUrl}/assets/output.css`)
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    body: await response.text(),
  }
}

/** Extract `--color-*` design-token names declared in a stylesheet. */
function extractColorTokens(css: string): Set<string> {
  return new Set([...css.matchAll(/--color-[a-z0-9-]+/g)].map((m) => m[0]))
}

/** Does `css` CONSUME `token` (`var(--token)` / `var(--token, …)`), as opposed to merely declaring it? */
function consumesToken(css: string, token: string): boolean {
  return css.includes(`var(${token})`) || css.includes(`var(${token},`)
}

interface ColorTokenParity {
  readonly binaryTokens: ReadonlySet<string>
  /** Tokens the dev stylesheet carries and the binary's does not. */
  readonly lostInBinary: readonly string[]
  /** Binary-only tokens that a binary rule actually READS. */
  readonly consumedBinaryOnly: readonly string[]
}

/**
 * The `--color-*` token parity rule between the binary and the dev stylesheet.
 *
 * The two engines treat an UNUSED `@theme` variable differently: the native
 * (dev) pipeline tree-shakes a theme variable no emitted utility references,
 * the pure-JS (binary) engine keeps the whole `@theme` block. So the binary
 * legitimately declares MORE tokens than dev — on the default theme it keeps
 * `--duration-*`, `--letter-spacing-*`, `--spacing-*` and more that dev drops.
 * A colour token no built-in class consumes (`--color-info`, for `text-info`)
 * shows the same asymmetry, and a plain "binary ⊆ dev" check would read it as
 * a regression.
 *
 * So the subset runs the direction a packaging regression actually breaks:
 *  - every token dev emits is in the binary (the binary lost nothing), and
 *  - every token ONLY the binary carries is a retained, unconsumed theme
 *    declaration — never one a binary rule reads, which would mean a utility
 *    the dev pipeline does not produce.
 */
function colorTokenParity(binaryCss: string, devCss: string): ColorTokenParity {
  const binaryTokens = extractColorTokens(binaryCss)
  const devTokens = extractColorTokens(devCss)
  return {
    binaryTokens,
    lostInBinary: [...devTokens].filter((token) => !binaryTokens.has(token)),
    consumedBinaryOnly: [...binaryTokens].filter(
      (token) => !devTokens.has(token) && consumesToken(binaryCss, token)
    ),
  }
}

/** Extract `@layer <name>` headers declared in a stylesheet. */
function extractLayerNames(css: string): Set<string> {
  const names = new Set<string>()
  for (const m of css.matchAll(/@layer\s+([a-z][a-z0-9, ]*)\s*[{;]/gi)) {
    for (const name of (m[1] ?? '').split(',')) {
      const trimmed = name.trim()
      if (trimmed) names.add(trimmed)
    }
  }
  return names
}

/**
 * Extract class-selector tokens (the leaf class name after the final `.`)
 * from rule heads in a stylesheet — used to assert utility coverage.
 *
 * Scanning the WHOLE stylesheet is wrong, because a `.` followed by digits is
 * far more often a decimal inside a declaration VALUE than a class selector.
 * The default theme layer declares `--ease-enter: cubic-bezier(0, 0, 0.2, 1)`,
 * whose `0.2,` parses as a phantom class named `2`. That token sits in a plain
 * `@theme` block which the native/PostCSS (dev) pipeline tree-shakes but the
 * pure-JS (binary) engine retains, so the phantom would surface as a fake
 * binary-vs-dev selector divergence in CLI-PACKAGING-CSS-006 — a parser
 * artefact, not a missing utility.
 *
 * The hazard is a property of every cubic-bezier the platform ships, not of one
 * token: `--ease-default` mints `2` the same way and `--ease-exit` mints `4`.
 *
 * So restrict the scan to rule HEADS: the run of non-brace characters that
 * precedes a `{`. Declaration values never precede a `{`, so they are
 * structurally excluded. The `{` is matched with a LOOKAHEAD rather than
 * consumed — consuming it would force the next match to re-find a brace first,
 * silently dropping the first rule inside every block (fatal here, since the
 * whole sheet is wrapped in `@layer utilities { … }` and `.md\:text-4xl` is the
 * first rule inside its `@media` block).
 */
function extractClassSelectors(css: string): Set<string> {
  const selectors = new Set<string>()
  for (const head of css.matchAll(/(?:^|[{}])([^{}]*)(?=\{)/g)) {
    for (const m of (head[1] ?? '').matchAll(/\.((?:\\.|[-a-z0-9_])+)(?=[\s,>:.{[]|$)/gi)) {
      const raw = m[1] ?? ''
      // A real class never starts with an unescaped digit — CSS requires an
      // escape (`.\31 0xl`), so a genuine match starts with `\`. Test the RAW
      // form before unescaping, or those valid classes get wrongly dropped.
      // This also discards at-rule head decimals such as `(min-width: 40.5rem)`.
      if (/^[0-9]/.test(raw)) continue
      const name = raw.replace(/\\/g, '')
      if (name) selectors.add(name)
    }
  }
  return selectors
}

/**
 * Hard-fail when the guaranteed-built binary is absent; return false (→ skip)
 * only on a host that cannot execute it (e.g. unsigned Mach-O on macOS 26.x).
 */
async function binaryRunnable(): Promise<boolean> {
  return requireExecutableBinary(BINARY_PATH)
}

test.describe('US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-002: Themed CSS pipeline @packaging', () => {
  test(
    'CLI-PACKAGING-CSS-001: binary boots the HTTP server without crashing at the CSS phase',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A compiled, executable sovrium binary
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      // WHEN: ./sovrium start is run against a themed config (GitHub issue #19: the
      //       native CSS addons cannot load in the binary)
      const server = await startServerProcess(BINARY_PATH, ['start', THEMED_FIXTURE_PATH])

      try {
        // THEN: The server reaches the startup URL and answers HTTP requests
        const response = await fetch(server.url)
        expect(response.status).toBeGreaterThanOrEqual(200)
        expect(response.status).toBeLessThan(500)
      } finally {
        await server.stop()
      }
    }
  )

  test(
    'CLI-PACKAGING-CSS-002: GET /assets/output.css from the binary returns 200 text/css non-empty',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A running server started from the compiled binary
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const server = await startServerProcess(BINARY_PATH, ['start', THEMED_FIXTURE_PATH])

      try {
        // WHEN: The CSS asset route is requested
        const css = await fetchOutputCss(server.url)

        // THEN: It responds 200 text/css with a real stylesheet body
        expect(css.status).toBe(200)
        expect(css.contentType).toContain('text/css')
        expect(css.body.length).toBeGreaterThan(1000)
      } finally {
        await server.stop()
      }
    }
  )

  test(
    'CLI-PACKAGING-CSS-003: binary CSS body contains @layer and never reports a compilation failure',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A running server started from the compiled binary
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const server = await startServerProcess(BINARY_PATH, ['start', THEMED_FIXTURE_PATH])

      try {
        // WHEN: The compiled stylesheet is fetched
        const css = await fetchOutputCss(server.url)

        // THEN: It is real cascade-layered CSS, not an error placeholder
        expect(css.body).toContain('@layer')
        expect(css.body).not.toContain('CSS compilation failed')
        // A raw lightningcss/Tailwind resolve error must never leak through
        expect(css.body).not.toContain('ResolveMessage')
      } finally {
        await server.stop()
      }
    }
  )

  test(
    'CLI-PACKAGING-CSS-004: binary CSS contains theme tokens for a config with a custom theme block',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary server started with themed-binary-app.yaml, whose theme
      //        block declares primary #6d28d9 and secondary #0d9488
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const server = await startServerProcess(BINARY_PATH, ['start', THEMED_FIXTURE_PATH])

      try {
        // WHEN: The compiled stylesheet is fetched
        const css = await fetchOutputCss(server.url)

        // THEN: The custom theme produced `--color-*` design tokens
        const tokens = extractColorTokens(css.body)
        expect(tokens.has('--color-primary')).toBe(true)
        expect(tokens.has('--color-secondary')).toBe(true)
        // ...and the configured token values are emitted verbatim
        expect(css.body).toContain('#6d28d9')
        expect(css.body).toContain('#0d9488')
      } finally {
        await server.stop()
      }
    }
  )

  test(
    'CLI-PACKAGING-CSS-005: binary CSS includes utility selectors for page AND island component classes',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary server started with the themed fixture, which uses
      //        `text-3xl` / `md:text-4xl` on a plain page and `w-64` /
      //        `rounded-md` on its select/tabs/accordion island components
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const server = await startServerProcess(BINARY_PATH, ['start', THEMED_FIXTURE_PATH])

      try {
        // WHEN: The compiled stylesheet is fetched
        const css = await fetchOutputCss(server.url)
        const selectors = extractClassSelectors(css.body)

        // THEN: Utility classes authored on the app's pages are emitted
        expect(selectors.has('text-3xl')).toBe(true)
        expect(selectors.has('font-bold')).toBe(true)
        // ...AND utility classes used by the interactive island components
        //    (only reachable via the build-time source scan) are emitted —
        //    a missing-utility regression would drop these.
        expect(selectors.has('w-64')).toBe(true)
        expect(selectors.has('rounded-md')).toBe(true)
        // Responsive variants from the page must survive too. In CSS the
        // colon is escaped (`.md\:text-4xl`); extractClassSelectors unescapes
        // it, so assert via the selector set rather than the raw body.
        expect(selectors.has('md:text-4xl')).toBe(true)
      } finally {
        await server.stop()
      }
    }
  )

  test(
    'CLI-PACKAGING-CSS-006: compiled binary CSS is equivalent to dev/from-source CSS for the default-theme app',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(90_000)

      // GIVEN: A compiled binary and a minimal default-theme config that
      //        carries no custom `theme` block
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const defaultConfig = await createTempConfigFile('name: default-theme-app', 'yaml')

      // WHEN: The same config is served (a) by the binary's native-free engine
      //       and (b) by the from-source native PostCSS pipeline
      const binaryServer = await startServerProcess(BINARY_PATH, ['start', defaultConfig])
      let binaryCss: string
      try {
        binaryCss = (await fetchOutputCss(binaryServer.url)).body
      } finally {
        await binaryServer.stop()
      }

      const devServer = await startServerProcess('bun', [
        'run',
        'src/cli/index.ts',
        'start',
        defaultConfig,
      ])
      let devCss: string
      try {
        devCss = (await fetchOutputCss(devServer.url)).body
      } finally {
        await devServer.stop()
        await cleanupTempConfigFile(defaultConfig)
      }

      // THEN: Both stylesheets declare the same `@layer` set...
      expect(extractLayerNames(binaryCss)).toEqual(extractLayerNames(devCss))

      // ...both expose `@theme` design tokens, the binary loses none of the
      //    dev tokens, and any token only the binary carries is a retained,
      //    unconsumed theme declaration (see `colorTokenParity`).
      const parity = colorTokenParity(binaryCss, devCss)
      expect(parity.binaryTokens.size).toBeGreaterThan(0)
      expect(parity.lostInBinary).toEqual([])
      expect(parity.consumedBinaryOnly).toEqual([])

      // ...and every utility selector emitted by the binary engine also
      //    appears in the dev CSS — the native-free engine is candidate-driven,
      //    so its selector set must be a subset of the dev set (minification /
      //    ordering differences are allowed).
      const binarySelectors = extractClassSelectors(binaryCss)
      const devSelectors = extractClassSelectors(devCss)
      expect(binarySelectors.size).toBeGreaterThan(0)
      const missing = [...binarySelectors].filter((s) => !devSelectors.has(s))
      expect(missing).toEqual([])
    }
  )

  test(
    'CLI-PACKAGING-CSS-007: fail-fast — never serves an empty stylesheet, always real or fallback CSS',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary server started with the themed fixture
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const server = await startServerProcess(BINARY_PATH, ['start', THEMED_FIXTURE_PATH])

      try {
        // WHEN: The CSS route is requested
        const css = await fetchOutputCss(server.url)

        // THEN: The response is never an empty body — it is either the
        //       successfully compiled stylesheet (the expected path) or, if
        //       native-free compilation unexpectedly failed, the embedded
        //       fallback that self-identifies as such. Either way the operator
        //       gets a usable, non-empty stylesheet.
        expect(css.body.trim().length).toBeGreaterThan(0)
        const isCompiledStylesheet = css.body.includes('@layer')
        const isFallback = css.body.includes('native-free CSS compilation failed')
        expect(isCompiledStylesheet || isFallback).toBe(true)
      } finally {
        await server.stop()
      }
    }
  )

  test(
    'CLI-PACKAGING-CSS-008: binary CSS emits the popup surface utilities on the shadcn roles, and no retired alias',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary server started with the themed fixture. Base UI popup
      //        surfaces (menu/select/dialog) draw on shadcn's popover role.
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const server = await startServerProcess(BINARY_PATH, ['start', THEMED_FIXTURE_PATH])

      try {
        // WHEN: The compiled stylesheet is fetched
        const css = await fetchOutputCss(server.url)

        // THEN: The overlay surface utilities are present. Without them every Base UI
        //       popup paints transparent. The popup surface and its hairline are drawn
        //       by shadcn's own `bg-popover` / `border-border` utilities, matched as
        //       the UTILITY RULE (selector + declaration), never as the `:root` token
        //       definition — so a token merely being DEFINED cannot satisfy them. The
        //       depth canary is the one recipe still composed at runtime: its
        //       `var(--shadow-lg,` consumer form is recoverable only via the
        //       build-time arbitrary-var safelist. The retired aliases of the two
        //       colour roles are emitted nowhere.
        expect(css.body).toMatch(/\.bg-popover\s*\{\s*background-color:\s*var\(--color-popover\)/)
        expect(css.body).toMatch(/\.border-border\s*\{\s*border-color:\s*var\(--color-border\)/)
        expect(css.body).toContain('var(--shadow-lg,')
        expect(css.body).not.toContain('--sv-bg-overlay')
        expect(css.body).not.toMatch(/--sv-border[,):;\s]/)
      } finally {
        await server.stop()
      }
    }
  )

  test(
    'CLI-PACKAGING-CSS-REGRESSION: full binary-served themed-CSS workflow @packaging',
    { tag: ['@regression', '@domain:packaging'] },
    async () => {
      test.setTimeout(180_000)

      // GIVEN: An executable binary, or every step no-ops.
      const runnable = await binaryRunnable()

      await test.step('CLI-PACKAGING-CSS-001: binary boots HTTP server without crashing at CSS phase', async () => {
        if (!runnable) return
        const server = await startServerProcess(BINARY_PATH, ['start', THEMED_FIXTURE_PATH])
        try {
          const response = await fetch(server.url)
          expect(response.status).toBeGreaterThanOrEqual(200)
          expect(response.status).toBeLessThan(500)
        } finally {
          await server.stop()
        }
      })

      await test.step('CLI-PACKAGING-CSS-002 + CLI-PACKAGING-CSS-003 + CLI-PACKAGING-CSS-004 + CLI-PACKAGING-CSS-005 + CLI-PACKAGING-CSS-007 + CLI-PACKAGING-CSS-008: themed stylesheet served correctly', async () => {
        if (!runnable) return
        const server = await startServerProcess(BINARY_PATH, ['start', THEMED_FIXTURE_PATH])
        try {
          const css = await fetchOutputCss(server.url)

          // CLI-PACKAGING-CSS-002: 200 text/css non-empty
          expect(css.status).toBe(200)
          expect(css.contentType).toContain('text/css')
          expect(css.body.length).toBeGreaterThan(1000)

          // CLI-PACKAGING-CSS-003: real cascade-layered CSS, no error placeholder
          expect(css.body).toContain('@layer')
          expect(css.body).not.toContain('CSS compilation failed')
          expect(css.body).not.toContain('ResolveMessage')

          // CLI-PACKAGING-CSS-004: custom theme tokens emitted verbatim
          const tokens = extractColorTokens(css.body)
          expect(tokens.has('--color-primary')).toBe(true)
          expect(tokens.has('--color-secondary')).toBe(true)
          expect(css.body).toContain('#6d28d9')

          // CLI-PACKAGING-CSS-005: page + island utility selectors emitted
          const selectors = extractClassSelectors(css.body)
          expect(selectors.has('text-3xl')).toBe(true)
          expect(selectors.has('w-64')).toBe(true)
          expect(selectors.has('rounded-md')).toBe(true)

          // CLI-PACKAGING-CSS-007: fail-fast — never an empty stylesheet
          expect(css.body.trim().length).toBeGreaterThan(0)
          const isCompiledStylesheet = css.body.includes('@layer')
          const isFallback = css.body.includes('native-free CSS compilation failed')
          expect(isCompiledStylesheet || isFallback).toBe(true)

          // CLI-PACKAGING-CSS-008: popup surface utilities present, retired aliases absent
          expect(css.body).toMatch(/\.bg-popover\s*\{\s*background-color:\s*var\(--color-popover\)/)
          expect(css.body).toContain('var(--shadow-lg,')
          expect(css.body).not.toContain('--sv-bg-overlay')
        } finally {
          await server.stop()
        }
      })

      await test.step('CLI-PACKAGING-CSS-006: binary CSS equivalent to dev/from-source CSS', async () => {
        if (!runnable) return
        const defaultConfig = await createTempConfigFile('name: default-theme-app', 'yaml')

        const binaryServer = await startServerProcess(BINARY_PATH, ['start', defaultConfig])
        let binaryCss: string
        try {
          binaryCss = (await fetchOutputCss(binaryServer.url)).body
        } finally {
          await binaryServer.stop()
        }

        const devServer = await startServerProcess('bun', [
          'run',
          'src/cli/index.ts',
          'start',
          defaultConfig,
        ])
        let devCss: string
        try {
          devCss = (await fetchOutputCss(devServer.url)).body
        } finally {
          await devServer.stop()
          await cleanupTempConfigFile(defaultConfig)
        }

        expect(extractLayerNames(binaryCss)).toEqual(extractLayerNames(devCss))
        const parity = colorTokenParity(binaryCss, devCss)
        expect(parity.binaryTokens.size).toBeGreaterThan(0)
        expect(parity.lostInBinary).toEqual([])
        expect(parity.consumedBinaryOnly).toEqual([])
        const binarySelectors = extractClassSelectors(binaryCss)
        const devSelectors = extractClassSelectors(devCss)
        expect(binarySelectors.size).toBeGreaterThan(0)
        expect([...binarySelectors].filter((s) => !devSelectors.has(s))).toEqual([])
      })
    }
  )
})
