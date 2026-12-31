/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { test as base } from '@playwright/test'
import { servePackage, type PackageLink } from './desktop-package-server'
import type { ChildProcess } from 'node:child_process'

/**
 * The `@desktop-bundle` tier's harness (ADR-015 A1): launch the BUILT desktop
 * app, drive its real windows, read their native layout.
 *
 * The app is the bundle `bun run test:desktop:bundle --build` makes: the shell
 * compiled with the `scripted-ui` feature (`desktop/src-tauri/src/scripted_ui.rs`)
 * under its own identifier, the real engine inside it. Each request is a file
 * `in/<n>.json` in a private session folder; the app answers in `out/<n>.json`.
 * Every wait here is on an EVENT with a deadline (the answer file appearing,
 * the process exiting), never an unbounded poll.
 *
 * Isolation, per launch: a fresh HOME (with the XDG and Windows folders under
 * it), a settings file that turns the update check off (no network), an
 * environment built from scratch (no AI key, no `OLLAMA_*`, no `AI_*` reach the
 * app), the interface language pinned to English, and the local model the
 * spec's fake one (`SOVRIUM_DESKTOP_SCRIPT_OLLAMA_URL`). The scripted build never
 * touches a keychain (the macOS Keychain does not follow HOME): it keeps
 * passwords and keys in a test store of its own, a file in its data folder
 * under the test HOME ({@link testSecretsFile}), which a relaunch with the same
 * HOME finds again. Every app launched is tracked by its PID and ended by it:
 * `quit`, then a kill of its process group if it did not exit in time.
 */

/** Set by `bun run test:desktop:bundle`: the tier runs only through it. */
export const BUNDLE_TIER_ENV = 'SOVRIUM_DESKTOP_BUNDLE_TIER'
/** The shell executable inside the built bundle, set by the same script. */
export const BUNDLE_EXE_ENV = 'SOVRIUM_DESKTOP_BUNDLE_EXE'
/** Show the windows while the tier runs (they are invisible and click-through otherwise). */
export const BUNDLE_SHOW_ENV = 'SOVRIUM_DESKTOP_BUNDLE_SHOW'

/** The scripted build's identifier: its settings folder is named after it. */
export const SCRIPTED_IDENTIFIER = 'com.sovrium.desktop.scripted'

/**
 * Generous on purpose: the tier may run beside other work on a loaded machine, and the
 * first launch of a bundle verifies its signature and warms the engine. No timing here
 * is evidence of anything; a deadline only stops a test that would never end.
 */
export const BUNDLE_DEADLINES = {
  /** From spawn to the session's `ready.json`. */
  launchMs: 120_000,
  /** One request's answer, beyond the request's own timeout. */
  answerSlackMs: 30_000,
  /** A request that names no timeout. */
  stepMs: 30_000,
  /** From `quit` to the process exit. */
  exitMs: 60_000,
  /** The whole session, after which the app exits by itself (code 3). */
  sessionMs: 20 * 60_000,
} as const

/**
 * Skip unless the tier was asked for and its bundle exists, with one line
 * saying how to run it (as `requireSnapshotGate` does). Answers the executable.
 */
export function requireDesktopBundle(): string {
  const exe = process.env[BUNDLE_EXE_ENV] ?? ''
  base.skip(
    process.env[BUNDLE_TIER_ENV] !== '1',
    `${BUNDLE_TIER_ENV}=1 is not set: the desktop bundle tier runs only through \`bun run test:desktop:bundle\``
  )
  base.skip(
    exe === '' || !existsSync(exe),
    `no built desktop bundle at ${exe || '(unset)'}: run \`bun run test:desktop:bundle --build\``
  )
  return exe
}

/** A webview's or window's native rectangle, in logical pixels. */
export interface NativeRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** One window's native layout: its inner size, its panel and its app pane. */
export interface NativeGeometry {
  readonly window: { readonly width: number; readonly height: number }
  readonly scale: number
  readonly panel: NativeRect | null
  readonly pane: NativeRect | null
}

/** One window as the app lists it. */
export interface NativeWindow {
  readonly label: string
  readonly title: string
  readonly visible: boolean
  readonly inner: { readonly width: number; readonly height: number } | null
  readonly scale: number
  readonly webviews: ReadonlyArray<{
    readonly label: string
    readonly url: string
    readonly bounds: NativeRect | null
  }>
}

/** A cookie as the native store holds it: never its value. */
export interface NativeCookie {
  readonly name: string
  readonly httpOnly: boolean | null
  readonly secure: boolean | null
  readonly sameSite: string | null
  readonly path: string | null
  readonly domain: string | null
  readonly hasExpiry: boolean
}

export interface LaunchOptions {
  /** Reuse a HOME (a relaunch); a fresh one is made otherwise. */
  readonly home?: string
  /** The fake model's Ollama address (`FakeLlmServer.ollamaUrl`). */
  readonly ollamaUrl?: string
  /**
   * The memory, in GiB, the AI step reads in place of this computer's, so the
   * model it proposes is the one the spec pins (16 proposes `ministral-3:8b`).
   * A positive whole number; the computer's own memory when absent.
   */
  readonly memoryGb?: number
  /**
   * The file the scripted file picker answers with, in place of the system's
   * dialog: an absolute path, or a name under {@link DESKTOP_EXPORTS_DIR}.
   * Taken by the first pick; `DesktopApp.pick` places the next one.
   */
  readonly pickFile?: string
  /**
   * A `sovrium://` link the app is launched with, handed over through the
   * session folder: never through the operating system, whose handler may be
   * another copy of the app.
   */
  readonly openLink?: string
  /** The answer to that link's native confirmation, `yes` or `no`. Default `no`. */
  readonly answerLink?: string
  /**
   * A package link the app is launched with: the placed app of that name under
   * `specs/fixtures/desktop-packages/`, packed by `sovrium bundle` with its
   * sample data, served over HTTPS on loopback for this launch, and delivered
   * as `sovrium://new?bundle=<address>` (`desktop-package-server.ts`). Not with
   * `openLink`: a launch takes one link.
   */
  readonly openBundle?: string
}

/** Where the export files `pickFile` names by a bare name live. */
export const DESKTOP_EXPORTS_DIR = join(import.meta.dir, 'desktop-exports')

/**
 * The files a launch writes in its session folder before the app starts, by
 * name: the picked file (`pick.txt`), the launching link (`open-link.txt`)
 * and the answer to its confirmation (`link-answer.txt`). The shell reads
 * each once (`scripted_ui.rs`). A picked file that does not exist throws.
 */
export const sessionInputs = (
  options: LaunchOptions,
  exportsDir: string = DESKTOP_EXPORTS_DIR
): Readonly<Record<string, string>> => {
  const inputs: Record<string, string> = {}
  if (options.pickFile !== undefined) inputs['pick.txt'] = pickedPath(options.pickFile, exportsDir)
  if (options.openLink !== undefined) {
    if (!options.openLink.startsWith('sovrium:')) {
      throw new Error(`openLink must be a sovrium: link, got ${options.openLink}`)
    }
    const answer = options.answerLink ?? 'no'
    if (answer !== 'yes' && answer !== 'no') {
      throw new Error(`answerLink must be yes or no, got ${answer}`)
    }
    inputs['open-link.txt'] = options.openLink
    inputs['link-answer.txt'] = answer
  }
  return inputs
}

/** The absolute path of a file to pick; throws when it does not exist. */
const pickedPath = (file: string, exportsDir: string): string => {
  const path = isAbsolute(file) ? file : join(exportsDir, file)
  if (!existsSync(path)) throw new Error(`pickFile: no file at ${path}`)
  return path
}

/**
 * The process ids of the builders (`sovrium assist`) under the app `root`,
 * read from a `ps -A -o pid=,ppid=,command=` listing: every descendant of
 * `root` whose command runs `assist --apps`.
 */
export const builderPidsIn = (listing: string, root: number): readonly number[] => {
  const rows = listing
    .split('\n')
    .map((row) => row.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((match): match is RegExpMatchArray => match !== null)
    .map(([, pid, ppid, command]) => ({ pid: Number(pid), ppid: Number(ppid), command: command! }))
  const under = new Set<number>([root])
  let grew = true
  while (grew) {
    grew = false
    for (const row of rows) {
      if (under.has(row.ppid) && !under.has(row.pid)) {
        under.add(row.pid)
        grew = true
      }
    }
  }
  return rows
    .filter((row) => row.pid !== root && under.has(row.pid))
    .filter((row) => / assist (.* )?--apps /.test(` ${row.command} `))
    .map((row) => row.pid)
}

/** One running app, driven through its session folder. */
export interface DesktopApp {
  readonly pid: number
  readonly home: string
  readonly sessionDir: string
  /** Run `body` (a function body; `return …`, may `await`) in a webview, by label. */
  readonly eval: <T = unknown>(webview: string, body: string, timeoutMs?: number) => Promise<T>
  /** Run `body` until it returns a truthy value; answers that value. */
  readonly waitFor: <T = unknown>(webview: string, body: string, timeoutMs?: number) => Promise<T>
  readonly geometry: (window: string) => Promise<NativeGeometry>
  readonly windows: () => Promise<ReadonlyArray<NativeWindow>>
  readonly resize: (window: string, width: number, height: number) => Promise<void>
  readonly close: (window: string) => Promise<void>
  readonly cookies: (webview: string, url: string) => Promise<ReadonlyArray<NativeCookie>>
  /** Quit as "Quit Sovrium" does, and wait for the process to end. Answers its exit code. */
  readonly quit: () => Promise<number | null>
  /** The app's stdout and stderr so far (its log lines). */
  readonly output: () => string
  /** Place the file the scripted file picker answers with next (see `LaunchOptions.pickFile`). */
  readonly pick: (file: string) => void
  /**
   * End the app's builders (`sovrium assist`) as a crash would, by PID with
   * SIGKILL. Answers how many were ended. Not on Windows.
   */
  readonly endBuilder: () => number
  /**
   * The scripted build's test store of passwords and keys, by keychain
   * account (`app-secret/<app id>/<NAME>`): test values only, never a keychain.
   * Read from {@link testSecretsFile} under this launch's HOME.
   */
  readonly testSecrets: () => Readonly<Record<string, string>>
}

/** Where a fresh HOME keeps the app's settings, per OS. */
export const settingsDirOf = (
  home: string,
  platform: NodeJS.Platform = process.platform
): string =>
  platform === 'darwin'
    ? join(home, 'Library', 'Application Support', SCRIPTED_IDENTIFIER)
    : platform === 'win32'
      ? join(home, 'AppData', 'Roaming', SCRIPTED_IDENTIFIER)
      : join(home, '.local', 'share', SCRIPTED_IDENTIFIER)

/**
 * The scripted build's store of passwords and keys under `home`: a file of its
 * data folder, beside its settings (`scripted_ui::TEST_SECRETS_FILE`).
 */
export const testSecretsFile = (
  home: string,
  platform: NodeJS.Platform = process.platform
): string => join(settingsDirOf(home, platform), 'test-secrets.json')

/**
 * The app's environment, from scratch: what a person's session would give
 * a freshly installed app, pointed at the test's HOME. Nothing of the caller's
 * environment reaches it but `PATH`, the user name and the shell.
 */
export const bundleEnv = (input: {
  readonly home: string
  readonly sessionDir: string
  readonly ollamaUrl?: string
  readonly memoryGb?: number
  readonly show: boolean
  readonly inherited: Readonly<Record<string, string | undefined>>
  /** What a served package adds for this launch alone (`PackageLink.env`). */
  readonly extra?: Readonly<Record<string, string>>
}): Record<string, string> => {
  const { home, inherited } = input
  const env: Record<string, string> = {
    PATH: inherited.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: home,
    USER: inherited.USER ?? 'sovrium',
    LOGNAME: inherited.LOGNAME ?? inherited.USER ?? 'sovrium',
    SHELL: inherited.SHELL ?? '/bin/sh',
    TMPDIR: join(home, 'tmp'),
    LANG: 'en_US.UTF-8',
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    USERPROFILE: home,
    SOVRIUM_DESKTOP_SCRIPT: '1',
    SOVRIUM_DESKTOP_SCRIPT_DIR: input.sessionDir,
    SOVRIUM_DESKTOP_SCRIPT_DEADLINE_MS: String(BUNDLE_DEADLINES.sessionMs),
  }
  for (const name of ['DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'SystemRoot', 'windir']) {
    const value = inherited[name]
    if (value !== undefined) env[name] = value
  }
  if (input.ollamaUrl !== undefined) env.SOVRIUM_DESKTOP_SCRIPT_OLLAMA_URL = input.ollamaUrl
  if (input.memoryGb !== undefined) {
    if (!Number.isInteger(input.memoryGb) || input.memoryGb <= 0) {
      throw new Error(`memoryGb must be a positive whole number of GiB: ${input.memoryGb}`)
    }
    env.SOVRIUM_DESKTOP_SCRIPT_MEMORY_GB = String(input.memoryGb)
  }
  if (input.show) env.SOVRIUM_DESKTOP_SCRIPT_SHOW = '1'
  return { ...env, ...input.extra }
}

/** Make a fresh HOME: its folders, and a settings file with the update check off. */
export const prepareHome = (home: string): void => {
  for (const dir of [
    join(home, 'tmp'),
    join(home, 'Documents'),
    join(home, 'Downloads'),
    join(home, '.config'),
    join(home, '.local', 'share'),
    join(home, '.cache'),
    join(home, 'AppData', 'Roaming'),
    join(home, 'AppData', 'Local'),
  ]) {
    mkdirSync(dir, { recursive: true })
  }
  const settings = settingsDirOf(home)
  mkdirSync(settings, { recursive: true })
  const file = join(settings, 'settings.json')
  if (!existsSync(file)) {
    writeFileSync(file, `${JSON.stringify({ settings: { checkUpdates: false } }, null, 2)}\n`)
  }
}

/** How often {@link waitForFile} looks for the file when no event came. */
export const FILE_RECHECK_MS = 250

/**
 * Resolve when `path` exists, reject at the deadline or when `gone` settles
 * first. Watches the folder (an event), checks once after the watch is set so
 * a file written in between is not missed, and checks again every
 * {@link FILE_RECHECK_MS}.
 *
 * Any event in the folder triggers the check, whatever file it names: the app writes
 * `<n>.tmp` and renames it, and macOS may report that rename under the old name only,
 * or fold it into one event. And a busy machine's FSEvents drops events outright, so
 * the event is the fast path and never the only one.
 */
export const waitForFile = (
  path: string,
  deadlineMs: number,
  gone: Promise<string>
): Promise<void> =>
  new Promise((resolve, reject) => {
    const dir = join(path, '..')
    const name = path.slice(dir.length + 1)
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearInterval(recheck)
      watcher.close()
      if (error === undefined) resolve()
      else reject(error)
    }
    const check = (): void => {
      if (existsSync(path)) finish()
    }
    const watcher = watch(dir, check)
    const recheck = setInterval(check, FILE_RECHECK_MS)
    const timer = setTimeout(
      () => finish(new Error(`no ${name} within ${deadlineMs} ms`)),
      deadlineMs
    )
    gone.then((why) => finish(new Error(`the app ended before ${name}: ${why}`)))
    if (existsSync(path)) finish()
  })

/** The answer a request got. */
interface Answer {
  readonly ok: boolean
  readonly value?: unknown
  readonly error?: string
}

/** The macOS argument that pins the interface language, read by `NSLocale`. */
const LANGUAGE_ARGS: readonly string[] =
  process.platform === 'darwin' ? ['-AppleLanguages', '(en)'] : []

/** End a process group by its leader's PID (never a name pattern). */
const killGroup = (pid: number): void => {
  try {
    process.kill(process.platform === 'win32' ? pid : -pid, 'SIGKILL')
  } catch {
    // already gone
  }
}

/** Launch the built app once. */
export async function launchDesktopApp(
  exe: string,
  options: LaunchOptions = {}
): Promise<DesktopApp & { readonly child: ChildProcess; readonly ended: Promise<string> }> {
  const home = options.home ?? mkdtempSync(join(tmpdir(), 'sovrium-bundle-home-'))
  prepareHome(home)
  const sessionDir = mkdtempSync(join(tmpdir(), 'sovrium-bundle-session-'))
  if (options.openBundle !== undefined && options.openLink !== undefined) {
    throw new Error('openBundle and openLink: a launch takes one link')
  }
  const served: PackageLink | undefined =
    options.openBundle === undefined ? undefined : servePackage(options.openBundle)
  const inputs = {
    ...sessionInputs(options),
    ...(served === undefined ? {} : { 'open-link.txt': served.link }),
  }
  // mkdtemp makes it 0700 already; the shell refuses anything wider.
  for (const [name, text] of Object.entries(inputs)) {
    writeFileSync(join(sessionDir, name), `${text}\n`, { mode: 0o600 })
  }
  const show = process.env[BUNDLE_SHOW_ENV] === '1'
  const child = spawn(exe, [...LANGUAGE_ARGS], {
    env: bundleEnv({
      home,
      sessionDir,
      ollamaUrl: options.ollamaUrl,
      memoryGb: options.memoryGb,
      show,
      inherited: process.env,
      extra: served?.env,
    }),
    cwd: home,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const pid = child.pid
  if (pid === undefined) {
    served?.close()
    throw new Error(`the desktop app did not start: ${exe}`)
  }
  const chunks: string[] = []
  child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))
  const output = (): string => chunks.join('')
  let exitCode: number | null | undefined
  const ended = new Promise<string>((resolve) => {
    child.on('exit', (code, signal) => {
      served?.close()
      exitCode = code
      resolve(`exit code ${code ?? 'none'}${signal ? `, signal ${signal}` : ''}`)
    })
    child.on('error', (error) => {
      served?.close()
      resolve(`spawn error: ${error.message}`)
    })
  })

  await waitForFile(join(sessionDir, 'ready.json'), BUNDLE_DEADLINES.launchMs, ended).catch(
    (error: Error) => {
      killGroup(pid)
      throw new Error(`${error.message}\n--- app output ---\n${output().slice(-4000)}`)
    }
  )

  let next = 0
  const request = async (op: Record<string, unknown>, timeoutMs?: number): Promise<unknown> => {
    next += 1
    const n = next
    const budget = timeoutMs ?? BUNDLE_DEADLINES.stepMs
    const inbox = join(sessionDir, 'in')
    const answerPath = join(sessionDir, 'out', `${n}.json`)
    const body = JSON.stringify({ ...op, timeoutMs: budget })
    writeFileSync(join(inbox, `${n}.tmp`), body)
    // Renamed into place, so the app never reads half a request.
    renameSync(join(inbox, `${n}.tmp`), join(inbox, `${n}.json`))
    await waitForFile(answerPath, budget + BUNDLE_DEADLINES.answerSlackMs, ended)
    const answer = JSON.parse(readFileSync(answerPath, 'utf8')) as Answer
    if (!answer.ok) throw new Error(`desktop app: ${String(op.op)} failed: ${answer.error}`)
    return answer.value
  }

  const quit = async (): Promise<number | null> => {
    if (exitCode !== undefined) return exitCode
    await request({ op: 'quit' }).catch(() => undefined)
    const timer = new Promise<string>((resolve) =>
      setTimeout(() => resolve('timeout'), BUNDLE_DEADLINES.exitMs)
    )
    if ((await Promise.race([ended, timer])) === 'timeout') {
      killGroup(pid)
      await ended
    }
    return exitCode ?? null
  }

  return {
    pid,
    home,
    sessionDir,
    child,
    ended,
    output,
    eval: async <T>(webview: string, body: string, timeoutMs?: number) =>
      (await request({ op: 'eval', webview, body }, timeoutMs)) as T,
    waitFor: async <T>(webview: string, body: string, timeoutMs?: number) =>
      (await request({ op: 'wait', webview, body }, timeoutMs)) as T,
    geometry: async (window) => (await request({ op: 'geometry', window })) as NativeGeometry,
    windows: async () => (await request({ op: 'windows' })) as ReadonlyArray<NativeWindow>,
    resize: async (window, width, height) => {
      await request({ op: 'resize', window, width, height })
    },
    close: async (window) => {
      await request({ op: 'close', window })
    },
    cookies: async (webview, url) =>
      (await request({ op: 'cookies', webview, url })) as ReadonlyArray<NativeCookie>,
    quit,
    pick: (file) => {
      writeFileSync(join(sessionDir, 'pick.txt'), `${pickedPath(file, DESKTOP_EXPORTS_DIR)}\n`, {
        mode: 0o600,
      })
    },
    endBuilder: () => {
      if (process.platform === 'win32') throw new Error('endBuilder: not on Windows')
      const listing = Bun.spawnSync(['ps', '-A', '-o', 'pid=,ppid=,command=']).stdout.toString()
      const pids = builderPidsIn(listing, pid)
      for (const builder of pids) {
        try {
          process.kill(builder, 'SIGKILL')
        } catch {
          // already gone
        }
      }
      return pids.length
    },
    testSecrets: () => {
      const file = testSecretsFile(home)
      return existsSync(file)
        ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)
        : {}
    },
  }
}

/** The app's own windows, as the specs name them. */
export const WINDOW = { main: 'main', paneOf: (window: string) => `pane-${window}` } as const

/**
 * Page script bodies for `eval` and `waitFor`, one per gesture a spec needs.
 *
 * Each is the BODY of an async function run in the named webview: it must
 * `return` a plain value. `waitFor` repeats it until the value is truthy (an
 * error counts as "not yet"), so `click` doubles as "wait until it can be clicked".
 */
export const DOM = {
  /** Whether an element matches. */
  has: (selector: string): string => `return !!document.querySelector(${JSON.stringify(selector)})`,
  /** Click the first match; `false` while there is none (or it is disabled). */
  click: (selector: string): string =>
    `const el = document.querySelector(${JSON.stringify(selector)});` +
    ` if (!el || el.disabled) return false; el.click(); return true`,
  /**
   * Put text in a field as typing does: through the element's own value setter,
   * so React's controlled input sees the change, then an `input` event.
   */
  type: (selector: string, text: string): string =>
    `const el = document.querySelector(${JSON.stringify(selector)});` +
    ` if (!el || el.disabled) return false;` +
    ` const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set;` +
    ` set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true }));` +
    ` return true`,
  /** The visible text of the first match, or `null`. */
  text: (selector: string): string =>
    `const el = document.querySelector(${JSON.stringify(selector)}); return el ? el.innerText : null`,
  /** The rendered width of the first match in CSS px, or `null`. */
  width: (selector: string): string =>
    `const el = document.querySelector(${JSON.stringify(selector)});` +
    ` return el ? el.getBoundingClientRect().width : null`,
} as const

/** `[data-testid="<id>"]`. */
export const byTestId = (id: string): string => `[data-testid="${id}"]`

/**
 * The first-run path a person takes with a local model, to the chat: Welcome,
 * "from a description", the local model, the first proposed model ("Download
 * and set up"), then the panel with its chat box and the app pane serving.
 *
 * The local model is the fake one the test passed as `ollamaUrl`; nothing is
 * downloaded and no key is written. Answers once the pane serves the app.
 */
export async function reachChat(
  app: DesktopApp,
  window: string = WINDOW.main,
  deadlineMs: number = 5 * 60_000
): Promise<void> {
  await app.waitFor(window, DOM.has(byTestId('welcome')), BUNDLE_DEADLINES.launchMs)
  await app.waitFor(window, DOM.click('[data-testid="welcome-door"][data-door="describe"]'))
  // A second window reuses the AI already chosen and goes straight to the panel.
  const step = await app.waitFor<string>(
    window,
    `if (document.querySelector('[data-testid="chat-input"]')) return 'chat';` +
      ` if (document.querySelector('[data-testid="ai-choice-local"]')) return 'choice'; return null`
  )
  if (step === 'choice') {
    await app.waitFor(window, DOM.click(byTestId('ai-choice-local')))
    await app.waitFor(window, DOM.click(`${byTestId('model-proposal')} button`))
  }
  await app.waitFor(window, DOM.has(`${byTestId('chat-input')}:not([disabled])`), deadlineMs)
  await app.waitFor(
    WINDOW.paneOf(window),
    `return location.protocol === 'http:' && document.readyState === 'complete'`,
    deadlineMs
  )
}

/**
 * The tier's fixture: `desktopBundle.launch()` starts the built app; every app
 * started is quit (then killed by PID) at teardown, and its output is attached
 * to the test when the test failed.
 */
export const test = base.extend<{
  desktopBundle: {
    readonly exe: string
    readonly launch: (options?: LaunchOptions) => Promise<DesktopApp>
  }
}>({
  desktopBundle: async ({}, use, testInfo) => {
    const exe = requireDesktopBundle()
    testInfo.setTimeout(Math.max(testInfo.timeout, 15 * 60_000))
    const launched: Array<Awaited<ReturnType<typeof launchDesktopApp>>> = []
    await use({
      exe,
      launch: async (options) => {
        const app = await launchDesktopApp(exe, options)
        launched.push(app)
        return app
      },
    })
    for (const app of launched) {
      await app.quit()
      if (testInfo.status !== testInfo.expectedStatus) {
        await testInfo.attach(`desktop-app-${app.pid}.log`, {
          body: app.output(),
          contentType: 'text/plain',
        })
      }
    }
  },
})

export { expect } from '@playwright/test'
