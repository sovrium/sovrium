/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The desktop shell's UI test harness (ADR-092 A2).
 *
 * Drives the shell's front end in Chromium with the Rust side replaced by
 * Tauri's `mockIPC`. Per worker it builds the shell with `vite build --mode
 * harness` into a temporary directory and serves it on loopback with the CSP
 * the shell's window carries (`desktop/src-tauri/tauri.conf.json`), so a view
 * that needs an inline script or a foreign origin fails here as it would in the
 * window. A test then opens one of two things:
 *
 * - `{ page: '<name>' }`: `harness.html#<name>`, a fixture view of engine
 *   components compiled from source (`desktop/src/harness/main.tsx`, `PAGES`);
 * - `'shell'`: the shell's own `index.html`, as the window loads it.
 *
 * Every `invoke` is answered from the `ipc` fixture the test passes, written
 * into the page before any script runs; a command the fixture does not answer
 * rejects with its name, a command named in `pending` never settles, and
 * every call is readable afterwards through
 * `ipcCalls()`. Events are mocked too (`shouldMockEvents`). The page side of
 * that protocol is `desktop/src/harness/ipc-mock.ts`: the two change together.
 *
 * Needs `bun install --cwd desktop`. Never starts the engine, the builder or
 * Tauri: what it proves is the front end.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, normalize, sep } from 'node:path'
import { test as base } from '@/specs/fixtures'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const DESKTOP_ROOT = join(REPO_ROOT, 'desktop')
const TAURI_CONF = join(DESKTOP_ROOT, 'src-tauri', 'tauri.conf.json')

/**
 * Answers by IPC command name, failures (rejection messages) by name, and the
 * commands left unanswered (`pending`): recorded in `ipcCalls()`, never
 * settled, as a long run the native side is still doing (an import while its
 * progress arrives as events).
 */
export interface DesktopIpcFixture {
  readonly responses?: Readonly<Record<string, unknown>>
  readonly failures?: Readonly<Record<string, string>>
  readonly pending?: readonly string[]
}

/** One `invoke` the page made. */
export interface DesktopIpcCall {
  readonly cmd: string
  readonly payload: unknown
}

export interface DesktopShell {
  /** Open a harness fixture view, or the shell's own window document. */
  readonly open: (
    target: { readonly page: string } | 'shell',
    ipc?: DesktopIpcFixture
  ) => Promise<void>
  /** Every `invoke` the page has made so far, in order. */
  readonly ipcCalls: () => Promise<readonly DesktopIpcCall[]>
  /** Uncaught errors the page threw so far. */
  readonly pageErrors: () => readonly string[]
  /** The harness server's origin, for reading built assets. */
  readonly origin: string
}

interface HarnessServer {
  readonly origin: string
}

/** The window's CSP, read from the Tauri config so the harness cannot drift from it. */
const readWindowCsp = async (): Promise<string> => {
  const config = JSON.parse(await readFile(TAURI_CONF, 'utf8')) as {
    readonly app?: { readonly security?: { readonly csp?: unknown } }
  }
  const csp = config.app?.security?.csp
  if (typeof csp !== 'string' || csp.length === 0) {
    throw new Error(`${TAURI_CONF} carries no app.security.csp string; the harness mirrors it.`)
  }
  return csp
}

/**
 * Build the harness into `outDir`; throws with Vite's output on failure.
 *
 * `--bypass-lock` because every worker builds at once. Vite's command lock
 * (`node_modules/.vite/lock`) refuses a second build of the same root, config
 * and mode, and protects no file these builds share: each worker has an
 * `outDir` of its own, `vite build` reads and writes no dependency cache, and
 * the compiled config goes to a file named with a random suffix. The flag stays
 * here, not in the `build:harness` script, which writes one fixed directory.
 */
const buildHarness = async (outDir: string): Promise<void> => {
  const build = Bun.spawn(
    ['bun', 'run', 'build:harness', '--', '--bypass-lock', '--outDir', outDir, '--emptyOutDir'],
    { cwd: DESKTOP_ROOT, stdout: 'pipe', stderr: 'pipe' }
  )
  const [stdout, stderr, code] = await Promise.all([
    new Response(build.stdout).text(),
    new Response(build.stderr).text(),
    build.exited,
  ])
  if (code !== 0) {
    throw new Error(
      `The desktop harness build failed (exit ${code}). Is \`bun install --cwd desktop\` done?\n` +
        `${stdout}\n${stderr}`
    )
  }
}

export const test = base.extend<
  { readonly desktopShell: DesktopShell },
  { readonly desktopHarnessServer: HarnessServer }
>({
  desktopHarnessServer: [
    async ({}, use) => {
      const outDir = await mkdtemp(join(tmpdir(), 'sovrium-desktop-harness-'))
      try {
        await buildHarness(outDir)
        const csp = await readWindowCsp()
        const server = Bun.serve({
          hostname: '127.0.0.1',
          port: 0,
          fetch: (request) => {
            const { pathname } = new URL(request.url)
            const relativePath = pathname === '/' ? 'index.html' : decodeURIComponent(pathname)
            const file = normalize(join(outDir, relativePath))
            if (!file.startsWith(`${outDir}${sep}`))
              return new Response('Not found', { status: 404 })
            const body = Bun.file(file)
            return body.size === 0
              ? new Response('Not found', { status: 404 })
              : new Response(body, { headers: { 'Content-Security-Policy': csp } })
          },
        })
        try {
          await use({ origin: `http://127.0.0.1:${server.port}` })
        } finally {
          await server.stop(true)
        }
      } finally {
        await rm(outDir, { recursive: true, force: true })
      }
    },
    { scope: 'worker' },
  ],

  desktopShell: async ({ page, desktopHarnessServer }, use) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await use({
      origin: desktopHarnessServer.origin,
      open: async (target, ipc = {}) => {
        await page.addInitScript((fixture) => {
          ;(window as unknown as { __SOVRIUM_IPC__: unknown }).__SOVRIUM_IPC__ = fixture
        }, ipc)
        const path = target === 'shell' ? '/index.html' : `/harness.html#${target.page}`
        await page.goto(`${desktopHarnessServer.origin}${path}`)
      },
      ipcCalls: () =>
        page.evaluate(
          () =>
            (window as unknown as { __SOVRIUM_IPC_CALLS__?: DesktopIpcCall[] })
              .__SOVRIUM_IPC_CALLS__ ?? []
        ),
      pageErrors: () => [...errors],
    })
  },
})
