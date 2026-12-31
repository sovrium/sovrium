/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { TEST_ENCRYPTION_KEY } from '@/specs/fixtures/cli'
import { TEST_SERVER_BIND_HOST } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for `sovrium start --watch` following the split-config graph
 *
 * Source: src/cli/commands/start.ts, src/cli/commands/reload-server.ts,
 *         src/infrastructure/config/file-loader.ts,
 *         src/infrastructure/config/ref-resolver.ts
 *
 * Behaviour under test: a configuration split across several files — a `.ts`
 * root importing modules (the common shape of a larger app), or a `.yaml` root
 * pulling files in through `$ref` — must reload when ANY file of that graph
 * changes, not only the root file the command was given.
 *
 * Every assertion is on the SERVED HTML, never on the `[watch] …` log lines:
 * for a `.ts` root a watcher can log `Server reloaded` while Bun's ESM
 * registry hands back the module evaluated at boot, so the log proves nothing.
 * Each spec first proves the initial text is served (so a failure cannot be a
 * boot or fixture problem), then rewrites ONE file of the graph and waits for
 * the new text to appear.
 */

/**
 * Safety budget for a reload to be reflected in the served HTML. A real reload
 * cycle (stop, decode, boot) takes a few seconds on a cold worker; the budget
 * is generous so a failure is a genuine "never reloaded", not a race.
 */
const RELOAD_DEADLINE_MS = 15_000

interface WatchedServer {
  readonly url: string
  /**
   * Everything the CLI has printed so far.
   *
   * The five criteria below deliberately assert on the served HTML and never on
   * a `[watch] …` line (see the file header). This exists for SEQUENCING, not
   * for assertions: a reload is debounced by 300 ms, so a test that edits a
   * second file immediately after the first would have both reads folded into
   * one reload and would measure nothing. `waitForText` is how a step waits for
   * the previous save to have been dealt with before making the next one.
   */
  readonly output: () => string
  /** True once `needle` has been printed, false at the deadline. */
  readonly waitForText: (needle: string, budgetMs: number) => Promise<boolean>
  /**
   * The server's `SOVRIUM_DATA_DIR`.
   *
   * Exposed for the snapshot-history criteria (CLI-START-WATCH-GRAPH-008..011),
   * which assert on `<dataDir>/history/`. It is created per boot by the helper
   * below.
   */
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}

/**
 * Spawn `sovrium start <config> --watch` on `PORT=0` and resolve once BOTH the
 * bound URL and the `[watch] Watching` line have been seen. Lock dir and data
 * dir (SQLite) isolate the process from parallel workers.
 *
 * `PORT=0` rather than a port reserved up front: bind 0, read it, close, then
 * hand the number to a CLI that binds later is a time-of-check/time-of-use
 * race — under a loaded sweep another worker takes the port in the gap, and a
 * `PORT` set on purpose refuses a busy port ("Port N is in use; refusing to
 * start"). The URL read here stays valid across a reload because a reload
 * rebinds the port the listener ACTUALLY holds, never the requested 0
 * (`restartServer` in `src/cli/commands/reload-restart.ts`).
 *
 * Bound and dialled on ONE address: the default bind takes a single loopback
 * address, and `localhost` may reach another server holding the same port number
 * on the other one.
 */
async function bootWatchedConfig(configPath: string): Promise<WatchedServer> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  const child = spawn(...sovriumArgv(['start', configPath, '--watch']), {
    stdio: 'pipe',
    env: {
      ...process.env,
      PORT: '0',
      SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
        SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
      }),
    },
  })

  const cleanup = async () => {
    child.kill()
    await Promise.all([
      rm(lockDir, { recursive: true, force: true }),
      rm(dataDir, { recursive: true, force: true }),
    ]).catch(() => {})
  }

  const chunks: string[] = []
  const output = () => chunks.join('')
  const waitForText = async (needle: string, budgetMs: number): Promise<boolean> => {
    const deadline = Date.now() + budgetMs
    while (Date.now() < deadline) {
      if (output().includes(needle)) return true
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return false
  }
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let boundUrl = ''
      const handle = (data: Buffer) => {
        const text = data.toString()
        chunks.push(text)
        const portMatch = text.match(/http:\/\/[^:\s]+:(\d+)/)
        if (portMatch?.[1]) boundUrl = `http://${TEST_SERVER_BIND_HOST}:${portMatch[1]}`
        if (boundUrl && chunks.join('').includes('[watch] Watching')) resolve(boundUrl)
      }
      child.stdout?.on('data', handle)
      child.stderr?.on('data', handle)
      child.on('exit', (code) =>
        reject(new Error(`CLI exited (${code}) before the watcher was ready:\n${chunks.join('')}`))
      )
      setTimeout(
        () => reject(new Error(`Watcher not ready after 30s:\n${chunks.join('')}`)),
        30_000
      ).unref()
    })
    return { url, output, waitForText, dataDir, cleanup }
  } catch (error) {
    await cleanup()
    throw error
  }
}

/**
 * Poll the served root page until it contains `marker` or the deadline passes,
 * returning the LAST body fetched. A reload briefly closes the listener, so a
 * refused connection during the window is retried, not surfaced.
 */
async function fetchHtmlUntil(url: string, marker: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs
  let html = ''
  while (Date.now() < deadline) {
    html = await fetch(url)
      .then((response) => response.text())
      .catch(() => '')
    if (html.includes(marker)) return html
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return html
}

/** Write a file tree (relative paths → contents) under `dir`, creating parents. */
async function writeTree(dir: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(dir, relativePath)
    await mkdir(dirname(absolutePath), { recursive: true })
    await writeFile(absolutePath, content, 'utf-8')
  }
}

/**
 * One config-linking shape: the whole file tree as a function of the text the
 * page must serve, the root file handed to `sovrium start`, and the SINGLE file
 * rewritten on WHEN. Only that file changes — the root stays byte-identical —
 * so a reload can only come from the watcher following the graph.
 */
interface SplitConfigShape {
  readonly tempPrefix: string
  readonly root: string
  readonly editedFile: string
  readonly tree: (servedText: string) => Readonly<Record<string, string>>
}

/**
 * Boot the shape serving `before`, prove it is served, rewrite `editedFile` so
 * the page now says `after`, and assert the served HTML follows.
 */
async function expectEditToBeServed(
  shape: SplitConfigShape,
  before: string,
  after: string
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${shape.tempPrefix}`))
  try {
    await writeTree(dir, shape.tree(before))
    const server = await bootWatchedConfig(join(dir, shape.root))
    try {
      // Positive control: the linked file's text is what the server boots with.
      const initialHtml = await fetchHtmlUntil(server.url, before, 10_000)
      expect(initialHtml).toContain(before)

      const editedContent = shape.tree(after)[shape.editedFile]
      if (editedContent === undefined) throw new Error(`${shape.editedFile} is not in the tree`)
      await writeFile(join(dir, shape.editedFile), editedContent, 'utf-8')

      const reloadedHtml = await fetchHtmlUntil(server.url, after, RELOAD_DEADLINE_MS)
      expect(reloadedHtml).toContain(after)
      expect(reloadedHtml).not.toContain(before)
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// ─── The five config-linking shapes ──────────────────────────────────────────

const pagesModule = (text: string): string =>
  [
    'export default [',
    '  {',
    "    name: 'pricing',",
    "    path: '/',",
    `    components: [{ type: 'text', content: '${text}' }],`,
    '  },',
    ']',
    '',
  ].join('\n')

/** `app.ts` → `./config/pages.ts` (one import level, the common shape). */
const tsImportShape: SplitConfigShape = {
  tempPrefix: 'watch-ts-import-',
  root: 'app.ts',
  editedFile: 'config/pages.ts',
  tree: (text) => ({
    'app.ts': [
      "import pages from './config/pages'",
      '',
      'export default {',
      "  name: 'ts-import-graph-app',",
      '  pages,',
      '}',
      '',
    ].join('\n'),
    'config/pages.ts': pagesModule(text),
  }),
}

/** `app.ts` → `./config/pages.ts` → `./config/copy/hero.ts` (two import levels). */
const tsNestedImportShape: SplitConfigShape = {
  tempPrefix: 'watch-ts-nested-',
  root: 'app.ts',
  editedFile: 'config/copy/hero.ts',
  tree: (text) => ({
    'app.ts': [
      "import pages from './config/pages'",
      '',
      'export default {',
      "  name: 'ts-nested-import-graph-app',",
      '  pages,',
      '}',
      '',
    ].join('\n'),
    'config/pages.ts': [
      "import { heroText } from './copy/hero'",
      '',
      'export default [',
      '  {',
      "    name: 'home',",
      "    path: '/',",
      "    components: [{ type: 'text', content: heroText }],",
      '  },',
      ']',
      '',
    ].join('\n'),
    'config/copy/hero.ts': `export const heroText = '${text}'\n`,
  }),
}

/** A single `app.ts` with no imports: the root IS the edited file. */
const tsSingleFileShape: SplitConfigShape = {
  tempPrefix: 'watch-ts-single-',
  root: 'app.ts',
  editedFile: 'app.ts',
  tree: (text) => ({
    'app.ts': [
      'export default {',
      "  name: 'ts-single-file-app',",
      '  pages: [',
      '    {',
      "      name: 'home',",
      "      path: '/',",
      `      components: [{ type: 'text', content: '${text}' }],`,
      '    },',
      '  ],',
      '}',
      '',
    ].join('\n'),
  }),
}

const pageYaml = (text: string): string =>
  ['name: home', 'path: /', 'components:', '  - type: text', `    content: ${text}`, ''].join('\n')

/** `app.yaml` → `pages: { $ref: ./pages.yaml }` (root-level `$ref`). */
const yamlRefShape: SplitConfigShape = {
  tempPrefix: 'watch-yaml-ref-',
  root: 'app.yaml',
  editedFile: 'pages.yaml',
  tree: (text) => ({
    'app.yaml': ['name: yaml-ref-app', 'pages:', '  $ref: ./pages.yaml', ''].join('\n'),
    'pages.yaml': [
      '- name: home',
      '  path: /',
      '  components:',
      '    - type: text',
      `      content: ${text}`,
      '',
    ].join('\n'),
  }),
}

/** `app.yaml` → `pages.yaml` → `- $ref: ./pages/home.yaml` (a `$ref` inside a `$ref`-ed file). */
const yamlNestedRefShape: SplitConfigShape = {
  tempPrefix: 'watch-yaml-nested-',
  root: 'app.yaml',
  editedFile: 'pages/home.yaml',
  tree: (text) => ({
    'app.yaml': ['name: yaml-nested-ref-app', 'pages:', '  $ref: ./pages.yaml', ''].join('\n'),
    'pages.yaml': '- $ref: ./pages/home.yaml\n',
    'pages/home.yaml': pageYaml(text),
  }),
}

// ─── Saves the watcher must survive (GRAPH-006, GRAPH-007) ──────────────────

/**
 * Replace `target` the way an editor with atomic-save enabled and every AI
 * coding tool does it: write a sibling temp file, then `rename` it over the
 * target. The write is all-or-nothing, so a reader never sees a half-written
 * config — which is precisely why tools do it.
 *
 * The temp file lands in the config directory and is not part of the graph, so
 * creating it triggers nothing: only the rename is observable.
 */
async function saveAtomically(target: string, content: string): Promise<void> {
  const temp = `${target}.sovrium-atomic-${Date.now()}`
  await writeFile(temp, content, 'utf-8')
  await rename(temp, target)
}

/** A single-file YAML root whose home page serves `text`. */
const atomicSaveConfig = (text: string): string =>
  [
    'name: atomic-save-app',
    'pages:',
    '  - name: home',
    '    path: /',
    '    components:',
    '      - type: text',
    `        content: ${text}`,
    '',
  ].join('\n')

/**
 * CLI-START-WATCH-GRAPH-006 — an atomically-saved config must reload, and must
 * keep reloading afterwards.
 *
 * GIVEN a watched single-file YAML config serving `Atomic save, first edition`
 * WHEN the file is replaced twice by temp-file-plus-`rename`, and then once by
 *      an ordinary in-place write
 * THEN every one of the three saves is served.
 *
 * ## Why one watched handle is not enough
 *
 * `createConfigGraphWatcher` (`src/cli/commands/config-graph-watcher.ts`) installs one `fs.watch`
 * handle PER FILE, and what such a handle reports for a file replaced by rename depends on the
 * platform:
 *
 * | platform            | atomic save #1                | atomic save #2 | later in-place write |
 * | ------------------- | ----------------------------- | -------------- | -------------------- |
 * | macOS (host)        | `change`                      | `change`       | `change`             |
 * | Linux (alpine, CI)  | `change`, then `rename` twice | NOTHING        | NOTHING              |
 *
 * So on Linux a handle sees the first atomic save, and is then left on an inode nothing writes
 * to. A watcher that kept it would silently drop every later edit while `[watch] Watching …` is
 * still on screen, so the handle must be re-established after a rename.
 *
 * The third save is an ordinary write for that reason: it is the assertion that
 * the handle was RE-ESTABLISHED rather than merely that one `rename` was
 * followed once.
 *
 * ## Where this criterion bites
 *
 * On macOS `fs.watch` re-resolves the path and nothing is lost, so the criterion can only fail on
 * Linux, which is also where the container runs.
 */
async function expectAtomicSavesToBeServed(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-watch-atomic-'))
  try {
    const configPath = join(dir, 'app.yaml')
    await writeFile(configPath, atomicSaveConfig('Atomic save, first edition'), 'utf-8')
    const server = await bootWatchedConfig(configPath)
    try {
      // Positive control: the server is up and serving the first edition.
      const initial = await fetchHtmlUntil(server.url, 'Atomic save, first edition', 10_000)
      expect(initial).toContain('Atomic save, first edition')

      await saveAtomically(configPath, atomicSaveConfig('Atomic save, second edition'))
      const afterFirst = await fetchHtmlUntil(
        server.url,
        'Atomic save, second edition',
        RELOAD_DEADLINE_MS
      )
      expect(
        afterFirst.includes('Atomic save, second edition'),
        'a config replaced by temp-file-plus-rename — what every editor with atomic save ' +
          'and every AI coding tool does — was never noticed'
      ).toBe(true)

      await saveAtomically(configPath, atomicSaveConfig('Atomic save, third edition'))
      const afterSecond = await fetchHtmlUntil(
        server.url,
        'Atomic save, third edition',
        RELOAD_DEADLINE_MS
      )
      expect(
        afterSecond.includes('Atomic save, third edition'),
        'the first atomic save was followed and the second was not: the watch handle was ' +
          'left on the replaced inode instead of being re-established on the path'
      ).toBe(true)

      await writeFile(configPath, atomicSaveConfig('Atomic save, fourth edition'), 'utf-8')
      const afterPlain = await fetchHtmlUntil(
        server.url,
        'Atomic save, fourth edition',
        RELOAD_DEADLINE_MS
      )
      expect(
        afterPlain.includes('Atomic save, fourth edition'),
        'after a rename-over, an ordinary in-place save stopped being noticed too — the ' +
          'watcher is dead for the rest of the session'
      ).toBe(true)
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The `$ref`-ed page list, in the form `AppSchema` refuses and the fixed one. */
const refPagesYaml = (componentType: string, text: string): string =>
  [
    '- name: home',
    '  path: /',
    '  components:',
    `    - type: ${componentType}`,
    `      content: ${text}`,
    '',
  ].join('\n')

/** The root, either with its pages inline or pulled in through a `$ref`. */
const refRootYaml = (inlineText?: string): string =>
  inlineText === undefined
    ? ['name: ref-after-failure-app', 'pages:', '  $ref: ./pages.yaml', ''].join('\n')
    : [
        'name: ref-after-failure-app',
        'pages:',
        '  - name: home',
        '    path: /',
        '    components:',
        '      - type: text',
        `        content: ${inlineText}`,
        '',
      ].join('\n')

/** Run `sovrium validate <config>` once and return its stdout, stderr and code. */
async function runValidate(configPath: string): Promise<{ output: string; exitCode: number }> {
  return new Promise((resolve) => {
    const child = spawn(...sovriumArgv(['validate', configPath]), {
      stdio: 'pipe',
      env: { ...process.env, SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
    })
    const chunks: string[] = []
    const handle = (data: Buffer) => {
      chunks.push(data.toString())
    }
    child.stdout?.on('data', handle)
    child.stderr?.on('data', handle)
    child.on('exit', (code) => resolve({ output: chunks.join(''), exitCode: code ?? 1 }))
  })
}

/**
 * CLI-START-WATCH-GRAPH-007 — a file a FAILING save brought into the graph must
 * become watched.
 *
 * GIVEN a watched `app.yaml` serving its pages inline
 * WHEN one save both introduces `pages: { $ref: ./pages.yaml }` and refers to a
 *      `pages.yaml` `AppSchema` refuses, so the reload fails and the server
 *      keeps serving the inline page
 * AND   `pages.yaml` — and ONLY `pages.yaml` — is then corrected
 * THEN the corrected page is served.
 *
 * ## Which files are watched
 *
 * The watched set must grow from a FAILED reload as well as from a successful
 * one. A save that adds a `$ref` and fails would otherwise leave that file
 * unwatched — and the file left unwatched is exactly the one the operator is
 * about to edit, because it is the one that was wrong.
 *
 * The operator cannot be expected to touch the root again: nothing says so, and
 * the whole loop would look like an editor that has stopped saving. Splitting a
 * config into `$ref` files and getting one of them wrong on the first go is the
 * ordinary case, not the corner one.
 *
 * ## The control
 *
 * The corrected tree is validated out-of-band with `sovrium validate`, which
 * shares the decode path and none of the watcher. Without it, "the page never
 * appeared" would be ambiguous between "the file was not watched" and "the
 * correction was itself invalid" — and the first is the finding.
 */
async function expectRefFileAddedByFailedSaveToBeWatched(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-watch-ref-after-failure-'))
  try {
    const configPath = join(dir, 'app.yaml')
    const refPath = join(dir, 'pages.yaml')
    await writeFile(configPath, refRootYaml('Inline home, before the split'), 'utf-8')
    const server = await bootWatchedConfig(configPath)
    try {
      // Positive control: the inline page is what the server booted with.
      const initial = await fetchHtmlUntil(server.url, 'Inline home, before the split', 10_000)
      expect(initial).toContain('Inline home, before the split')

      // WHEN: one save splits the pages out into a file AppSchema refuses.
      await writeFile(
        refPath,
        refPagesYaml('no-such-component-type', 'Split home, broken'),
        'utf-8'
      )
      await writeFile(configPath, refRootYaml(), 'utf-8')

      // Wait for the refusal to have been REPORTED before touching anything
      // else. The reload is debounced by 300 ms, so correcting `pages.yaml`
      // straight away would fold both writes into a single reload that reads
      // the corrected file and succeeds — a green run in which the failure
      // under test never happened.
      expect(
        await server.waitForText('Sovrium refused this configuration', RELOAD_DEADLINE_MS),
        `the split save was never refused, so this run cannot say anything about what a ` +
          `failed save leaves watched:\n${server.output()}`
      ).toBe(true)

      // The refusal keeps the server serving (CLI-START-WATCH-005), which is
      // what makes the next step the operator's real next move rather than a
      // contrivance: they still have a page, and a file to fix.
      const stillServing = await fetchHtmlUntil(
        server.url,
        'Inline home, before the split',
        RELOAD_DEADLINE_MS
      )
      expect(stillServing).toContain('Inline home, before the split')

      // AND: only the new file is corrected.
      await writeFile(refPath, refPagesYaml('text', 'Split home, corrected'), 'utf-8')

      // Control: the corrected graph really does decode, so a page that never
      // arrives means it was never re-read — not that it was still wrong.
      const validated = await runValidate(configPath)
      expect(
        validated.exitCode,
        `the corrected config does not validate, so this run could not have told a ` +
          `missing watcher from a bad fixture:\n${validated.output}`
      ).toBe(0)
      expect(validated.output).toContain('Valid configuration')

      // THEN
      const corrected = await fetchHtmlUntil(
        server.url,
        'Split home, corrected',
        RELOAD_DEADLINE_MS
      )
      expect(
        corrected.includes('Split home, corrected'),
        'the $ref file introduced by the failed save was never watched, so correcting it ' +
          'changed nothing: the only file the operator has reason to edit is the one file ' +
          'the watcher is not following'
      ).toBe(true)
      expect(
        corrected.includes('Inline home, before the split'),
        'the corrected page is served, but the inline one it replaced is still there too'
      ).toBe(false)
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// ─── A `$ref` saved before the file it names (GRAPH-013..015) ────────────────
//
// The order an operator expects is to create the partial, then save the `$ref`
// to it. These three criteria are about the other order, which is the one an
// editor or an AI tool produces whenever it writes the parent first: the save
// naming a file that does not exist yet is REFUSED (the server keeps serving),
// and the author then creates the file while `[watch] Watching` is still on
// screen.
//
// ## Which files are watched
//
// The missing path joins the watched set
// (`src/cli/commands/watch-reload-outcome.ts`), so creating the file reloads
// without any OTHER watched file being saved. CLI-START-WATCH-GRAPH-007 holds
// the same for a file that exists but is refused; this is the file that does not
// exist.
//
// ## Why the served page, again
//
// Same rule as the rest of this file: a reload is proven by the page it serves,
// never by a `[watch]` line. The only lines read are the REFUSAL, to sequence
// the steps (the debounce would otherwise fold the refused save and the file's
// creation into one successful reload, and the failure under test would never
// happen), and — in GRAPH-015 — the refusal's own wording, which is the
// criterion.

/** One page partial: `name`, `path`, and one text component saying `text`. */
const pagePartialYaml = (name: string, path: string, text: string): string =>
  [
    `name: ${name}`,
    `path: ${path}`,
    'components:',
    '  - type: text',
    `    content: ${text}`,
    '',
  ].join('\n')

/** The root: a page list of `$ref`s to `config/*.yaml`. */
const refListRootYaml = (partials: ReadonlyArray<string>): string =>
  [
    'name: missing-ref-app',
    'pages:',
    ...partials.map((partial) => `  - $ref: ./config/${partial}.yaml`),
    '',
  ].join('\n')

/**
 * Poll `url` until it answers `status` or the deadline passes, returning the
 * last status seen (0 while the listener is briefly closed by a reload).
 */
async function fetchStatusUntil(url: string, status: number, timeoutMs: number): Promise<number> {
  const deadline = Date.now() + timeoutMs
  let seen = 0
  while (Date.now() < deadline) {
    seen = await fetch(url)
      .then((response) => response.status)
      .catch(() => 0)
    if (seen === status) return seen
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return seen
}

/** How many times `needle` appears in `haystack`. */
const occurrences = (haystack: string, needle: string): number => haystack.split(needle).length - 1

/** The refusal a `$ref` to a missing file prints. */
const MISSING_REF_REFUSAL = 'Referenced file not found'

/**
 * Boot `app.yaml` → `config/home.yaml`, prove the home page is served, then save
 * `app.yaml` with a second `$ref` to `config/about.yaml`, which does not exist,
 * and wait until that save has been REFUSED. Hands the running server to `body`.
 */
async function withRefusedMissingRefSave(
  tempPrefix: string,
  body: (context: { readonly dir: string; readonly server: WatchedServer }) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${tempPrefix}`))
  try {
    await writeTree(dir, {
      'app.yaml': refListRootYaml(['home']),
      'config/home.yaml': pagePartialYaml('home', '/', 'Pottery studio, home'),
    })
    const server = await bootWatchedConfig(join(dir, 'app.yaml'))
    try {
      // Positive control: the partial the root already names is served.
      expect(await fetchHtmlUntil(server.url, 'Pottery studio, home', 10_000)).toContain(
        'Pottery studio, home'
      )
      // Control: the page about to be added does not exist yet.
      expect(await fetchStatusUntil(`${server.url}/about`, 404, 10_000)).toBe(404)

      // WHEN: the root is saved naming a partial that has not been written.
      await writeFile(join(dir, 'app.yaml'), refListRootYaml(['home', 'about']), 'utf-8')
      expect(
        await server.waitForText(MISSING_REF_REFUSAL, RELOAD_DEADLINE_MS),
        `the save naming a missing partial was never refused, so this run cannot say ` +
          `anything about what a refused save leaves watched:\n${server.output()}`
      ).toBe(true)

      await body({ dir, server })
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-WATCH-GRAPH-013 — creating the file a refused `$ref` named reloads.
 *
 * GIVEN `app.yaml` → `config/home.yaml`, served by `sovrium start --watch`
 * WHEN  `app.yaml` is saved with `- $ref: ./config/about.yaml` and that file
 *       does not exist (the save is refused, the home page keeps serving)
 * AND   `config/about.yaml` is created a while later, nothing else touched
 * THEN  `/about` answers 200 with the new page's text.
 *
 * The pause before the file is created is longer than the watcher's last
 * post-sync re-check (5 s): a file created inside the re-check window could be
 * found by the re-check alone. What this criterion pins is that the missing
 * path is WATCHED, for as long as it takes the author to write it.
 */
async function expectMissingRefFileToReloadOnceCreated(): Promise<void> {
  await withRefusedMissingRefSave('watch-missing-ref-', async ({ dir, server }) => {
    // The refusal keeps the server serving (CLI-START-WATCH-005).
    expect(await fetchHtmlUntil(server.url, 'Pottery studio, home', RELOAD_DEADLINE_MS)).toContain(
      'Pottery studio, home'
    )

    await new Promise((resolve) => setTimeout(resolve, 6000))
    await writeFile(
      join(dir, 'config', 'about.yaml'),
      pagePartialYaml('about', '/about', 'About the studio, written after the save'),
      'utf-8'
    )

    expect(
      await fetchStatusUntil(`${server.url}/about`, 200, RELOAD_DEADLINE_MS),
      `creating the partial the refused save named reloaded nothing: the file the refusal ` +
        `pointed the author at is the one file the watcher is not following:\n${server.output()}`
    ).toBe(200)
    expect(
      await fetchHtmlUntil(
        `${server.url}/about`,
        'About the studio, written after the save',
        RELOAD_DEADLINE_MS
      )
    ).toContain('About the studio, written after the save')
    // The page the root already named survives the reload.
    expect(await fetchHtmlUntil(server.url, 'Pottery studio, home', RELOAD_DEADLINE_MS)).toContain(
      'Pottery studio, home'
    )
  })
}

/**
 * CLI-START-WATCH-GRAPH-014 — the same, when the missing file is named two
 * `$ref` levels down.
 *
 * GIVEN `app.yaml` → `pages.yaml` → `pages/home.yaml`, served with `--watch`
 * WHEN  `pages.yaml` — a `$ref`-ed file, not the root — is saved with a second
 *       entry `- $ref: ./pages/about.yaml`, and that leaf does not exist
 * AND   `pages/about.yaml` is then created, nothing else touched
 * THEN  `/about` answers 200 with the leaf's text.
 */
async function expectNestedMissingRefFileToReloadOnceCreated(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-watch-missing-nested-ref-'))
  try {
    await writeTree(dir, {
      'app.yaml': ['name: missing-nested-ref-app', 'pages:', '  $ref: ./pages.yaml', ''].join('\n'),
      'pages.yaml': '- $ref: ./pages/home.yaml\n',
      'pages/home.yaml': pagePartialYaml('home', '/', 'Ceramics journal, home'),
    })
    const server = await bootWatchedConfig(join(dir, 'app.yaml'))
    try {
      expect(await fetchHtmlUntil(server.url, 'Ceramics journal, home', 10_000)).toContain(
        'Ceramics journal, home'
      )
      expect(await fetchStatusUntil(`${server.url}/about`, 404, 10_000)).toBe(404)

      // WHEN: the intermediate file names a leaf that has not been written.
      await writeFile(
        join(dir, 'pages.yaml'),
        '- $ref: ./pages/home.yaml\n- $ref: ./pages/about.yaml\n',
        'utf-8'
      )
      expect(
        await server.waitForText(MISSING_REF_REFUSAL, RELOAD_DEADLINE_MS),
        `the save naming a missing leaf was never refused:\n${server.output()}`
      ).toBe(true)

      // AND: only the leaf is created.
      await writeFile(
        join(dir, 'pages', 'about.yaml'),
        pagePartialYaml('about', '/about', 'About the journal, two levels down'),
        'utf-8'
      )

      // THEN
      expect(
        await fetchStatusUntil(`${server.url}/about`, 200, RELOAD_DEADLINE_MS),
        `creating the missing leaf of a nested $ref reloaded nothing:\n${server.output()}`
      ).toBe(200)
      expect(
        await fetchHtmlUntil(
          `${server.url}/about`,
          'About the journal, two levels down',
          RELOAD_DEADLINE_MS
        )
      ).toContain('About the journal, two levels down')
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-WATCH-GRAPH-015 — while the file stays missing, every save is
 * refused again, and the refusal says the file will be picked up.
 *
 * GIVEN the refused save of GRAPH-013, `config/about.yaml` never created
 * WHEN  the already-watched `config/home.yaml` is edited
 * THEN  the refusal is printed a second time, naming the missing file and
 *       saying it reloads once that file exists; the process is still running
 *       and still serves the last accepted home page — not the edit, which
 *       belongs to the refused graph.
 *
 * "Once it exists" tells the author that writing the file is all that is left
 * to do. The repetition and the survival are pinned beside it.
 */
async function expectMissingRefRefusalToRepeatUntilCreated(): Promise<void> {
  await withRefusedMissingRefSave('watch-missing-ref-repeat-', async ({ dir, server }) => {
    const missingPath = join(dir, 'config', 'about.yaml')
    expect(occurrences(server.output(), MISSING_REF_REFUSAL)).toBe(1)

    // WHEN: another watched file changes while the partial is still missing.
    await writeFile(
      join(dir, 'config', 'home.yaml'),
      pagePartialYaml('home', '/', 'Pottery studio, home, second draft'),
      'utf-8'
    )

    // THEN: refused again, not crashed.
    const deadline = Date.now() + RELOAD_DEADLINE_MS
    while (Date.now() < deadline && occurrences(server.output(), MISSING_REF_REFUSAL) < 2) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const output = server.output()
    expect(
      occurrences(output, MISSING_REF_REFUSAL),
      `editing another watched file while the partial is missing was not refused again:\n${output}`
    ).toBe(2)
    expect(output).toContain(missingPath.split('/').slice(-2).join('/'))
    expect(
      output,
      'the refusal does not say that creating the missing file is all that is left to do'
    ).toMatch(/once it exists/i)
    expect(await fetchHtmlUntil(server.url, 'Pottery studio, home', RELOAD_DEADLINE_MS)).toContain(
      'Pottery studio, home'
    )
    expect(await fetch(server.url).then((response) => response.text())).not.toContain(
      'second draft'
    )
    expect(output).not.toContain('Server reloaded')
  })
}

// ─── Snapshot history: undo that does not require git (ADR-036 D7) ──────────
//
// A user who asks an AI to change their app and gets a worse app needs to go
// back, and the desktop app serves people with no git, no GitHub account and no
// idea what a commit is. So the engine keeps the history itself: under
// `--watch`, every config that is ACCEPTED AND SERVED is copied into
// `<dataDir>/history/<ISO-timestamp>-<configHash>/`, whole graph, at the
// relative paths it occupies in the project.
//
// The BOOT counts. Without a boot snapshot the history after one edit holds
// exactly one entry — the state the user is trying to leave — and undo has
// nowhere to go. That is the difference between the feature working and the
// feature merely existing, which is why CLI-START-WATCH-GRAPH-008 asserts two
// entries after one edit rather than one.

/** Where a `--watch` boot keeps its accepted-config snapshots. */
const historyDirOf = (dataDir: string): string => join(dataDir, 'history')

/**
 * Snapshot directory names, oldest first. The names carry an ISO timestamp, so lexical
 * order IS chronological. A version still being written sits in a dotted folder and is not one yet.
 */
async function listSnapshots(dataDir: string): Promise<readonly string[]> {
  const historyDir = historyDirOf(dataDir)
  if (!existsSync(historyDir)) return []
  const entries = await readdir(historyDir, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .toSorted()
}

/**
 * Poll until the history holds at least `count` snapshots, or the deadline
 * passes. Returns whatever it last saw, so the assertion reports the real
 * number rather than a timeout.
 */
async function waitForSnapshotCount(
  dataDir: string,
  count: number,
  budgetMs: number
): Promise<readonly string[]> {
  const deadline = Date.now() + budgetMs
  let seen: readonly string[] = []
  while (Date.now() < deadline) {
    seen = await listSnapshots(dataDir)
    if (seen.length >= count) return seen
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return seen
}

test.describe('US-CLI-STARTING-SERVER-WATCH-CONFIG-GRAPH: CLI start --watch follows the config graph', () => {
  test(
    'CLI-START-WATCH-GRAPH-001: editing a TypeScript module imported by the .ts root is reflected in the served HTML',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: `app.ts` imports its pages from `./config/pages.ts`, whose only
      //        page serves "Pricing plans, first edition"; the server is booted
      //        with `sovrium start app.ts --watch` and proven to serve that text.
      // WHEN: ONLY `config/pages.ts` is rewritten to serve "Pricing plans,
      //       second edition" — `app.ts` is not touched.
      // THEN: the served HTML shows the second edition and no longer the first.
      await expectEditToBeServed(
        tsImportShape,
        'Pricing plans, first edition',
        'Pricing plans, second edition'
      )
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-002: editing a TypeScript module two import levels below the .ts root is reflected in the served HTML',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: `app.ts` → `./config/pages.ts` → `./config/copy/hero.ts`, where
      //        the leaf exports the hero text "Build apps from one config file";
      //        the server is booted with `--watch` and proven to serve that text.
      // WHEN: ONLY the leaf `config/copy/hero.ts` is rewritten to export
      //       "Build apps from a config you can read" — neither `app.ts` nor
      //       `config/pages.ts` changes.
      // THEN: the served HTML shows the new hero text and no longer the old one.
      await expectEditToBeServed(
        tsNestedImportShape,
        'Build apps from one config file',
        'Build apps from a config you can read'
      )
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-003: editing a single-file .ts root is reflected in the served HTML',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a single `app.ts` with no imports whose home page serves
      //        "Welcome, the doors open at nine"; booted with `--watch`.
      // WHEN: `app.ts` itself is rewritten so the page serves "Welcome, the doors
      //       open at ten". The root IS watched, so this isolates the reload path
      //       from the watcher: a reload that re-imports the cached ESM module logs
      //       "Server reloaded" and serves the old text.
      // THEN: the served HTML shows "open at ten" and no longer "open at nine".
      await expectEditToBeServed(
        tsSingleFileShape,
        'Welcome, the doors open at nine',
        'Welcome, the doors open at ten'
      )
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-004: editing a YAML file pulled in by a root-level $ref is reflected in the served HTML',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: `app.yaml` declares `pages: { $ref: ./pages.yaml }` and
      //        `pages.yaml` serves "Our story began in a garage"; booted with
      //        `--watch` and proven to serve that text.
      // WHEN: ONLY `pages.yaml` is rewritten to serve "Our story began in a
      //       kitchen" — `app.yaml` is not touched.
      // THEN: the served HTML shows the kitchen line and no longer the garage one.
      await expectEditToBeServed(
        yamlRefShape,
        'Our story began in a garage',
        'Our story began in a kitchen'
      )
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-005: editing a YAML file pulled in by a nested $ref is reflected in the served HTML',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: `app.yaml` → `pages.yaml` (a root-level `$ref`) whose single
      //        element is itself `- $ref: ./pages/home.yaml`, and that leaf
      //        serves "Open Monday to Friday"; booted with `--watch`.
      // WHEN: ONLY the leaf `pages/home.yaml` is rewritten to serve "Open seven
      //       days a week" — neither `app.yaml` nor `pages.yaml` changes.
      // THEN: the served HTML shows the seven-days line and no longer the
      //       weekday one.
      await expectEditToBeServed(
        yamlNestedRefShape,
        'Open Monday to Friday',
        'Open seven days a week'
      )
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-006: a config replaced by an atomic temp-file-plus-rename save is reflected in the served HTML',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a single-file `app.yaml` serving "Atomic save, first edition",
      //        booted with `--watch` and proven to serve it.
      // WHEN: the file is replaced twice by writing a sibling temp file and
      //       renaming it over the target — the save every editor with atomic
      //       save and every AI coding tool performs — and then once by an
      //       ordinary in-place write.
      // THEN: all three editions are served in turn.
      await expectAtomicSavesToBeServed()
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-007: a $ref file introduced by a failed save becomes watched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: `app.yaml` serving its home page inline, booted with `--watch`.
      // WHEN: one save both introduces `pages: { $ref: ./pages.yaml }` and
      //       writes a `pages.yaml` AppSchema refuses — so the reload fails and
      //       the inline page keeps being served — and `pages.yaml` alone is
      //       then corrected.
      // THEN: the corrected page is served.
      await expectRefFileAddedByFailedSaveToBeWatched()
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-008: a watch boot and each accepted reload write a snapshot of the whole graph',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a split YAML config booted with --watch, serving its first text
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-history-008-'))
      try {
        await writeTree(dir, yamlRefShape.tree('History, first edition'))
        const server = await bootWatchedConfig(join(dir, yamlRefShape.root))
        try {
          expect(await fetchHtmlUntil(server.url, 'History, first edition', 10_000)).toContain(
            'History, first edition'
          )

          // The boot itself is an accepted config, so it is snapshotted. Undo
          // after the very first edit has to land HERE.
          const afterBoot = await waitForSnapshotCount(server.dataDir, 1, 10_000)
          expect(afterBoot).toHaveLength(1)

          // WHEN: one linked file is edited and the reload is served
          await writeFile(
            join(dir, yamlRefShape.editedFile),
            yamlRefShape.tree('History, second edition')[yamlRefShape.editedFile]!,
            'utf-8'
          )
          expect(
            await fetchHtmlUntil(server.url, 'History, second edition', RELOAD_DEADLINE_MS)
          ).toContain('History, second edition')

          // THEN: a second snapshot exists, and it holds the WHOLE graph at the
          // relative paths the project uses — root and $ref alike. Copying only
          // the edited file would make a restore a merge rather than a
          // directory copy, and a restore that has to merge is a restore that
          // can half-fail.
          const afterReload = await waitForSnapshotCount(server.dataDir, 2, RELOAD_DEADLINE_MS)
          expect(afterReload).toHaveLength(2)

          const latest = join(historyDirOf(server.dataDir), afterReload.at(-1)!)
          expect(await readFile(join(latest, 'app.yaml'), 'utf-8')).toContain('yaml-ref-app')
          expect(await readFile(join(latest, 'pages.yaml'), 'utf-8')).toContain(
            'History, second edition'
          )

          // AND: the earlier entry still carries the earlier text — which is
          // what makes it an undo target rather than a second copy of now.
          const earliest = join(historyDirOf(server.dataDir), afterReload[0]!)
          expect(await readFile(join(earliest, 'pages.yaml'), 'utf-8')).toContain(
            'History, first edition'
          )
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-009: a refused reload writes no snapshot',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a booted watch server whose boot snapshot already exists
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-history-009-'))
      try {
        await writeTree(dir, yamlRefShape.tree('Kept through a bad save'))
        const server = await bootWatchedConfig(join(dir, yamlRefShape.root))
        try {
          expect(await fetchHtmlUntil(server.url, 'Kept through a bad save', 10_000)).toContain(
            'Kept through a bad save'
          )
          const afterBoot = await waitForSnapshotCount(server.dataDir, 1, 10_000)
          expect(afterBoot).toHaveLength(1)

          // WHEN: a save AppSchema refuses lands, and the last-good config keeps
          //       being served
          await writeFile(
            join(dir, yamlRefShape.editedFile),
            '- name: home\n  path: /\n  not_a_real_property: true\n',
            'utf-8'
          )
          await server.waitForText('pages.yaml', RELOAD_DEADLINE_MS)
          expect(await fetchHtmlUntil(server.url, 'Kept through a bad save', 5000)).toContain(
            'Kept through a bad save'
          )

          // THEN: the history is unchanged. It is a list of configs that
          // SERVED, not of configs that were attempted — an entry that never
          // booted would be an undo target that breaks the app, which is the
          // one thing an undo may not be.
          expect(await listSnapshots(server.dataDir)).toEqual(afterBoot)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-010: the history is pruned to the twenty most recent snapshots',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a booted watch server whose history has been pre-seeded with 25
      //        older entries. Seeding rather than driving 21 real reloads is
      //        deliberate: the cap is a property of the WRITE, so one accepted
      //        reload is enough to exercise it, and twenty-one boot-and-reload
      //        cycles would cost minutes to assert a single number.
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-history-010-'))
      try {
        await writeTree(dir, yamlRefShape.tree('Pruning, first edition'))
        const server = await bootWatchedConfig(join(dir, yamlRefShape.root))
        try {
          expect(await fetchHtmlUntil(server.url, 'Pruning, first edition', 10_000)).toContain(
            'Pruning, first edition'
          )
          await waitForSnapshotCount(server.dataDir, 1, 10_000)

          const seeded = Array.from(
            { length: 25 },
            (_, index) =>
              `2020-01-01T00-00-${String(index).padStart(2, '0')}-000Z-${String(index).padStart(12, '0')}`
          )
          for (const name of seeded) {
            await mkdir(join(historyDirOf(server.dataDir), name), { recursive: true })
            await writeFile(
              join(historyDirOf(server.dataDir), name, 'app.yaml'),
              `name: seeded-${name}\n`,
              'utf-8'
            )
          }

          // WHEN: one more config is accepted and served
          await writeFile(
            join(dir, yamlRefShape.editedFile),
            yamlRefShape.tree('Pruning, second edition')[yamlRefShape.editedFile]!,
            'utf-8'
          )
          expect(
            await fetchHtmlUntil(server.url, 'Pruning, second edition', RELOAD_DEADLINE_MS)
          ).toContain('Pruning, second edition')

          // THEN: exactly twenty entries remain, and the survivors are the
          // NEWEST ones. Asserting the count alone would pass for an
          // implementation that pruned the wrong end and threw away the undo
          // target the user is most likely to want.
          const deadline = Date.now() + RELOAD_DEADLINE_MS
          let remaining = await listSnapshots(server.dataDir)
          while (remaining.length > 20 && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 250))
            remaining = await listSnapshots(server.dataDir)
          }
          expect(remaining).toHaveLength(20)
          expect(remaining).not.toContain(seeded[0])
          expect(remaining).toContain(seeded.at(-1))
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-011: restoring a snapshot over the graph reloads back to that config',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: a booted watch server that has served one edit, so the history
      //        holds the state BEFORE it
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-history-011-'))
      try {
        await writeTree(dir, yamlRefShape.tree('The page they want back'))
        const server = await bootWatchedConfig(join(dir, yamlRefShape.root))
        try {
          expect(await fetchHtmlUntil(server.url, 'The page they want back', 10_000)).toContain(
            'The page they want back'
          )
          const afterBoot = await waitForSnapshotCount(server.dataDir, 1, 10_000)
          expect(afterBoot).toHaveLength(1)
          const undoTarget = join(historyDirOf(server.dataDir), afterBoot[0]!)

          await writeFile(
            join(dir, yamlRefShape.editedFile),
            yamlRefShape.tree('The change they regret')[yamlRefShape.editedFile]!,
            'utf-8'
          )
          expect(
            await fetchHtmlUntil(server.url, 'The change they regret', RELOAD_DEADLINE_MS)
          ).toContain('The change they regret')

          // WHEN: the shell copies that snapshot back over the project files —
          //       which is all "restore" is. There is no restore API on the
          //       engine side, deliberately.
          for (const relativePath of ['app.yaml', 'pages.yaml']) {
            await writeFile(
              join(dir, relativePath),
              await readFile(join(undoTarget, relativePath), 'utf-8'),
              'utf-8'
            )
          }

          // THEN: the watcher sees the writes and the ordinary reload path
          // serves the restored config. This is the criterion that proves the
          // LOOP closes: a history nothing can be restored from is a directory
          // of copies, not an undo.
          const restoredHtml = await fetchHtmlUntil(
            server.url,
            'The page they want back',
            RELOAD_DEADLINE_MS
          )
          expect(restoredHtml).toContain('The page they want back')
          expect(restoredHtml).not.toContain('The change they regret')
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-012: a TypeScript project reached through a symbolic link records its boot and each accepted reload in the history, with no history warning',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a TypeScript config (app.ts importing ./config/pages.ts) whose
      // project folder is opened through a symbolic link — the shape of every
      // project under the macOS temporary directory, where /var is a link to
      // /private/var, made explicit here so it holds on every platform
      const base = await mkdtemp(join(tmpdir(), 'sovrium-history-symlink-'))
      const realDir = join(base, 'studio-site')
      const linkedDir = join(base, 'studio-site-link')
      try {
        await writeTree(realDir, tsImportShape.tree('Linked history, first edition'))
        await symlink(realDir, linkedDir, 'dir')
        const server = await bootWatchedConfig(join(linkedDir, tsImportShape.root))
        try {
          expect(
            await fetchHtmlUntil(server.url, 'Linked history, first edition', 10_000)
          ).toContain('Linked history, first edition')

          // THEN: the boot is recorded — the graph's files are judged inside
          // the project even though they resolve to the link's target
          const afterBoot = await waitForSnapshotCount(server.dataDir, 1, 10_000)
          expect(afterBoot, server.output()).toHaveLength(1)

          // WHEN: the imported module is edited through the link and the reload is served
          await writeFile(
            join(linkedDir, tsImportShape.editedFile),
            tsImportShape.tree('Linked history, second edition')[tsImportShape.editedFile]!,
            'utf-8'
          )
          expect(
            await fetchHtmlUntil(server.url, 'Linked history, second edition', RELOAD_DEADLINE_MS)
          ).toContain('Linked history, second edition')

          // THEN: the history holds one more snapshot, carrying the whole graph
          const afterReload = await waitForSnapshotCount(server.dataDir, 2, RELOAD_DEADLINE_MS)
          expect(afterReload, server.output()).toHaveLength(2)
          const latest = join(historyDirOf(server.dataDir), afterReload.at(-1)!)
          expect(await readFile(join(latest, 'app.ts'), 'utf-8')).toContain('ts-import-graph-app')
          expect(await readFile(join(latest, 'config', 'pages.ts'), 'utf-8')).toContain(
            'Linked history, second edition'
          )

          // AND: neither the boot nor the reload printed the history warning
          expect(server.output()).not.toContain('Could not record this config in the history')
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(base, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-013: creating the file a refused $ref named reloads the server',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: app.yaml → config/home.yaml, booted with --watch, serving home.
      // WHEN: app.yaml is saved with `- $ref: ./config/about.yaml`, a file that
      //       does not exist, so the save is refused and home keeps serving —
      //       and config/about.yaml is created six seconds later, nothing else
      //       touched.
      // THEN: /about answers 200 with the new page's text.
      await expectMissingRefFileToReloadOnceCreated()
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-014: creating the missing leaf of a nested $ref reloads the server',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: app.yaml → pages.yaml → pages/home.yaml, booted with --watch.
      // WHEN: pages.yaml is saved with `- $ref: ./pages/about.yaml`, a leaf that
      //       does not exist, so the save is refused — and the leaf alone is
      //       then created.
      // THEN: /about answers 200 with the leaf's text.
      await expectNestedMissingRefFileToReloadOnceCreated()
    }
  )

  test(
    'CLI-START-WATCH-GRAPH-015: while a $ref names a missing file, every save is refused again and the refusal says the file reloads once it exists',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the refused save of GRAPH-013, config/about.yaml never created.
      // WHEN: the already-watched config/home.yaml is edited.
      // THEN: the refusal is printed a second time, names config/about.yaml and
      //       says it reloads once it exists; the process keeps serving the
      //       last accepted home page.
      await expectMissingRefRefusalToRepeatUntilCreated()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE integration test walking the five config-linking shapes as test.step()
  // sections. Each step spawns a cold `bun run src/cli/index.ts start --watch`
  // and waits for a reload to be served, so the budget is a SAFETY budget for
  // five spawn + reload cycles, not a target.
  // ============================================================================
  test(
    'CLI-STARTING-SERVER-WATCH-CONFIG-GRAPH-REGRESSION: split-config watch workflows reload on every linked file',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(600_000)
      // Fourteen spawn + reload cycles, and GRAPH-006 alone drives four reloads
      // through one boot while GRAPH-007 additionally spawns a `sovrium validate`
      // control.

      await test.step('CLI-START-WATCH-GRAPH-001: a TypeScript module imported by the root is followed', async () => {
        await expectEditToBeServed(
          tsImportShape,
          'Pricing plans, first edition',
          'Pricing plans, second edition'
        )
      })

      await test.step('CLI-START-WATCH-GRAPH-002: a TypeScript module two import levels down is followed', async () => {
        await expectEditToBeServed(
          tsNestedImportShape,
          'Build apps from one config file',
          'Build apps from a config you can read'
        )
      })

      await test.step('CLI-START-WATCH-GRAPH-003: a single-file .ts root reload serves the new module', async () => {
        await expectEditToBeServed(
          tsSingleFileShape,
          'Welcome, the doors open at nine',
          'Welcome, the doors open at ten'
        )
      })

      await test.step('CLI-START-WATCH-GRAPH-004: a root-level $ref YAML file is followed', async () => {
        await expectEditToBeServed(
          yamlRefShape,
          'Our story began in a garage',
          'Our story began in a kitchen'
        )
      })

      await test.step('CLI-START-WATCH-GRAPH-005: a nested $ref YAML file is followed', async () => {
        await expectEditToBeServed(
          yamlNestedRefShape,
          'Open Monday to Friday',
          'Open seven days a week'
        )
      })

      await test.step('CLI-START-WATCH-GRAPH-006: atomic temp-file-plus-rename saves keep being followed', async () => {
        await expectAtomicSavesToBeServed()
      })

      await test.step('CLI-START-WATCH-GRAPH-007: a $ref file added by a failed save becomes watched', async () => {
        await expectRefFileAddedByFailedSaveToBeWatched()
      })

      await test.step('CLI-START-WATCH-GRAPH-013: creating the file a refused $ref named reloads the server', async () => {
        await expectMissingRefFileToReloadOnceCreated()
      })

      await test.step('CLI-START-WATCH-GRAPH-014: creating the missing leaf of a nested $ref reloads the server', async () => {
        await expectNestedMissingRefFileToReloadOnceCreated()
      })

      await test.step('CLI-START-WATCH-GRAPH-015: while a $ref names a missing file, every save is refused again and says it reloads once it exists', async () => {
        await expectMissingRefRefusalToRepeatUntilCreated()
      })

      {
        await test.step('CLI-STARTING-SERVER-WATCH-CONFIG-GRAPH-REGRESSION-2: accepted configs are snapshotted, capped, and restorable — CLI-START-WATCH-GRAPH-008 / CLI-START-WATCH-GRAPH-009: boot and accepted reloads snapshot, refusals do not', async () => {
          const dir = await mkdtemp(join(tmpdir(), 'sovrium-history-reg-008-'))
          try {
            await writeTree(dir, yamlRefShape.tree('Regression, first edition'))
            const server = await bootWatchedConfig(join(dir, yamlRefShape.root))
            try {
              await fetchHtmlUntil(server.url, 'Regression, first edition', 10_000)
              expect(await waitForSnapshotCount(server.dataDir, 1, 10_000)).toHaveLength(1)

              await writeFile(
                join(dir, yamlRefShape.editedFile),
                yamlRefShape.tree('Regression, second edition')[yamlRefShape.editedFile]!,
                'utf-8'
              )
              await fetchHtmlUntil(server.url, 'Regression, second edition', RELOAD_DEADLINE_MS)
              const accepted = await waitForSnapshotCount(server.dataDir, 2, RELOAD_DEADLINE_MS)
              expect(accepted).toHaveLength(2)

              await writeFile(
                join(dir, yamlRefShape.editedFile),
                '- name: home\n  path: /\n  not_a_real_property: true\n',
                'utf-8'
              )
              await server.waitForText('pages.yaml', RELOAD_DEADLINE_MS)
              expect(await listSnapshots(server.dataDir)).toEqual(accepted)
            } finally {
              await server.cleanup()
            }
          } finally {
            await rm(dir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-START-WATCH-GRAPH-010: the history is capped at twenty, newest kept', async () => {
          const dir = await mkdtemp(join(tmpdir(), 'sovrium-history-reg-010-'))
          try {
            await writeTree(dir, yamlRefShape.tree('Cap, first edition'))
            const server = await bootWatchedConfig(join(dir, yamlRefShape.root))
            try {
              await fetchHtmlUntil(server.url, 'Cap, first edition', 10_000)
              await waitForSnapshotCount(server.dataDir, 1, 10_000)

              const seeded = Array.from(
                { length: 25 },
                (_, index) =>
                  `2020-01-01T00-00-${String(index).padStart(2, '0')}-000Z-${String(index).padStart(12, '0')}`
              )
              for (const name of seeded) {
                await mkdir(join(historyDirOf(server.dataDir), name), { recursive: true })
                await writeFile(
                  join(historyDirOf(server.dataDir), name, 'app.yaml'),
                  `name: seeded-${name}\n`,
                  'utf-8'
                )
              }

              await writeFile(
                join(dir, yamlRefShape.editedFile),
                yamlRefShape.tree('Cap, second edition')[yamlRefShape.editedFile]!,
                'utf-8'
              )
              await fetchHtmlUntil(server.url, 'Cap, second edition', RELOAD_DEADLINE_MS)

              const deadline = Date.now() + RELOAD_DEADLINE_MS
              let remaining = await listSnapshots(server.dataDir)
              while (remaining.length > 20 && Date.now() < deadline) {
                await new Promise((resolve) => setTimeout(resolve, 250))
                remaining = await listSnapshots(server.dataDir)
              }
              expect(remaining).toHaveLength(20)
              expect(remaining).not.toContain(seeded[0])
            } finally {
              await server.cleanup()
            }
          } finally {
            await rm(dir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-START-WATCH-GRAPH-011: restoring a snapshot reloads back to it', async () => {
          const dir = await mkdtemp(join(tmpdir(), 'sovrium-history-reg-011-'))
          try {
            await writeTree(dir, yamlRefShape.tree('Restored, first edition'))
            const server = await bootWatchedConfig(join(dir, yamlRefShape.root))
            try {
              await fetchHtmlUntil(server.url, 'Restored, first edition', 10_000)
              const afterBoot = await waitForSnapshotCount(server.dataDir, 1, 10_000)
              const undoTarget = join(historyDirOf(server.dataDir), afterBoot[0]!)

              await writeFile(
                join(dir, yamlRefShape.editedFile),
                yamlRefShape.tree('Restored, regretted edition')[yamlRefShape.editedFile]!,
                'utf-8'
              )
              await fetchHtmlUntil(server.url, 'Restored, regretted edition', RELOAD_DEADLINE_MS)

              for (const relativePath of ['app.yaml', 'pages.yaml']) {
                await writeFile(
                  join(dir, relativePath),
                  await readFile(join(undoTarget, relativePath), 'utf-8'),
                  'utf-8'
                )
              }
              const restored = await fetchHtmlUntil(
                server.url,
                'Restored, first edition',
                RELOAD_DEADLINE_MS
              )
              expect(restored).toContain('Restored, first edition')
              expect(restored).not.toContain('Restored, regretted edition')
            } finally {
              await server.cleanup()
            }
          } finally {
            await rm(dir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-START-WATCH-GRAPH-012: a TypeScript project opened through a symbolic link records its boot and reloads with no history warning', async () => {
          const base = await mkdtemp(join(tmpdir(), 'sovrium-history-reg-012-'))
          const realDir = join(base, 'studio-site')
          const linkedDir = join(base, 'studio-site-link')
          try {
            await writeTree(realDir, tsImportShape.tree('Linked regression, first edition'))
            await symlink(realDir, linkedDir, 'dir')
            const server = await bootWatchedConfig(join(linkedDir, tsImportShape.root))
            try {
              await fetchHtmlUntil(server.url, 'Linked regression, first edition', 10_000)
              expect(await waitForSnapshotCount(server.dataDir, 1, 10_000)).toHaveLength(1)

              await writeFile(
                join(linkedDir, tsImportShape.editedFile),
                tsImportShape.tree('Linked regression, second edition')[tsImportShape.editedFile]!,
                'utf-8'
              )
              await fetchHtmlUntil(
                server.url,
                'Linked regression, second edition',
                RELOAD_DEADLINE_MS
              )
              const afterReload = await waitForSnapshotCount(server.dataDir, 2, RELOAD_DEADLINE_MS)
              expect(afterReload).toHaveLength(2)
              const latest = join(historyDirOf(server.dataDir), afterReload.at(-1)!)
              expect(await readFile(join(latest, 'config', 'pages.ts'), 'utf-8')).toContain(
                'Linked regression, second edition'
              )
              expect(server.output()).not.toContain('Could not record this config in the history')
            } finally {
              await server.cleanup()
            }
          } finally {
            await rm(base, { recursive: true, force: true })
          }
        })
      }
    }
  )
})
