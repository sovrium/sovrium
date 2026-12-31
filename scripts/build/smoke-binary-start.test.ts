/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { checkBinaryStart, parseArgs, START_CHECK_APP, startEnv } from './smoke-binary-start'

const PROJECT_ROOT = join(import.meta.dir, '..', '..')
const dirs: string[] = []

/**
 * Most tests here start two to four real processes, and Bun's default of 5 s
 * ran out on a busy machine. One check may spend 20 s on `--version`, 20 s
 * waiting for the server and 15 s stopping it, and a test runs up to two: a
 * server that does not start or stop is named by the script, not by a timeout.
 */
setDefaultTimeout(120_000)

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/**
 * A stand-in for the compiled binary: an executable that runs a Bun script.
 * Bun itself loads the `bunfig.toml` of the folder it runs in, so the stand-in
 * names another one, unless the test wants the folder's.
 */
const fakeBinary = (
  body: string,
  { version = `console.log('1.2.3')`, loadsBunfig = false } = {}
): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-fake-binary-'))
  dirs.push(dir)
  const path = join(dir, 'sovrium')
  const script = join(dir, 'main.js')
  writeFileSync(join(dir, 'empty.toml'), '')
  writeFileSync(script, `if (process.argv[2] === '--version') { ${version} } else { ${body} }`)
  const config = loadsBunfig ? '' : `--config="${join(dir, 'empty.toml')}"`
  writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" ${config} "${script}" "$@"\n`)
  chmodSync(path, 0o755)
  return path
}

const server = (answers: { page?: string; code?: string }): string => `
  console.log('fake server on', process.env.PORT)
  Bun.serve({ hostname: 'localhost', port: Number(process.env.PORT), fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/health') return Response.json({ status: 'ok' })
    if (pathname === '/') return new Response(${JSON.stringify(answers.page ?? 'Start check page')})
    return new Response(${
      answers.code === undefined
        ? `JSON.stringify({ doubled: 42, note: process.env.START_CHECK_NOTE })`
        : JSON.stringify(answers.code)
    })
  } })`

const check = (exe: string, readyTimeoutMs = 20_000) => checkBinaryStart({ exe, readyTimeoutMs })

describe('parseArgs', () => {
  test('refuses to guess which binary to test, and ignores a malformed budget', () => {
    expect(() => parseArgs([])).toThrow(/--exe/)
    expect(parseArgs(['--exe', '/x', '--ready-timeout-ms', 'soon']).readyTimeoutMs).toBe(120_000)
    expect(parseArgs(['--exe', '/x', '--ready-timeout-ms', '5000']).readyTimeoutMs).toBe(5000)
  })
})

describe('startEnv', () => {
  test('leaves no database address or Sovrium setting to change the default start', () => {
    const env = startEnv(
      { PATH: '/bin', DATABASE_URL: 'postgres://x', SOVRIUM_ALLOW_DEV_KEY: '1', NODE_ENV: 'test' },
      4321
    )
    expect(env).toEqual({ PATH: '/bin', PORT: '4321' })
  })
})

describe('checkBinaryStart', () => {
  test('passes a binary that serves the app and runs its code step', async () => {
    const result = await check(fakeBinary(server({})))
    expect(result.failure).toBeUndefined()
    expect(result.passed).toHaveLength(5)
  })

  test('refuses a binary that loads the bunfig.toml of its folder', async () => {
    const result = await check(fakeBinary(server({}), { loadsBunfig: true }))
    expect(result.failure).toBe('it loaded the bunfig.toml of the folder it ran in')
    expect(result.passed).toHaveLength(0)
  })

  test('refuses a binary that does not load the .env of its folder', async () => {
    const result = await check(fakeBinary(server({ code: '{"doubled":42}' })))
    expect(result.failure).toContain('the .env of the folder it ran in was not loaded')
    expect(result.passed).toHaveLength(4)
  })

  test('refuses a binary whose --version fails or answers nothing', async () => {
    const dies = await check(fakeBinary('', { version: `console.error('no'); process.exit(4)` }))
    expect(dies.failure).toBe('--version ended with code 4: no\n')
    expect((await check(fakeBinary('', { version: '' }))).failure).toContain('ended with code 0')
  })

  test('refuses a binary that dies at start, at once, and hands back what it printed', async () => {
    const started = Date.now()
    const result = await check(
      fakeBinary(
        `console.log('out'); console.error('Could not find the entry point'); process.exit(3)`
      )
    )
    expect(result.failure).toBe('the server exited with code 3')
    expect(result.log).toContain('out')
    expect(result.log).toContain('Could not find the entry point')
    // Less than the 20 s `check` gives the server to answer: it did not wait for them.
    expect(Date.now() - started).toBeLessThan(15_000)
  })

  test('refuses a binary the system kills, without waiting for the whole budget', async () => {
    const result = await check(fakeBinary(`process.kill(process.pid, 'SIGKILL')`))
    expect(result.failure).toBe('the server was killed by SIGKILL')
  })

  test('refuses a binary that never answers', async () => {
    // `--version` gets this budget too, so it must outlast a slow process start.
    const result = await check(fakeBinary('setInterval(() => {}, 1000)'), 5000)
    expect(result.failure).toContain('/api/health gave no 200')
  })

  test('refuses a page without its text, and a code step that did not run', async () => {
    const page = await check(fakeBinary(server({ page: 'Something went wrong' })))
    expect(page.failure).toContain('the page answered 200 without its own text')
    const code = await check(fakeBinary(server({ code: '{"status":"failed"}' })))
    expect(code.passed).toHaveLength(3)
    expect(code.failure).toContain('code step did not answer 42')
    expect(code.log).toContain('fake server on')
  })

  test('refuses a missing binary', async () => {
    expect((await check('/nowhere/sovrium')).failure).toContain('no binary at')
  })
})

describe('the workflows that run it', () => {
  type Step = {
    readonly name?: string
    readonly run?: string
    readonly 'continue-on-error'?: boolean
  }
  type Job = {
    readonly steps?: readonly Step[]
    readonly needs?: string | readonly string[]
    readonly if?: string
  }
  const jobsOf = (name: string): Readonly<Record<string, Job>> =>
    (
      Bun.YAML.parse(readFileSync(join(PROJECT_ROOT, '.github', 'workflows', name), 'utf8')) as {
        readonly jobs: Readonly<Record<string, Job>>
      }
    ).jobs
  const indexOf = (job: Job | undefined, text: string): number =>
    (job?.steps ?? []).findIndex((step) => step.run?.includes(text) === true)

  test('the Windows lane runs it before it uploads anything, and publication needs that lane', () => {
    const jobs = jobsOf('release.yml')
    const lane = jobs['build-binary-windows']
    const at = indexOf(lane, 'smoke-binary-start.ts --exe ./sovrium-windows-x64.exe')
    expect(at).toBeGreaterThan(indexOf(lane, 'build:binary'))
    expect(at).toBeLessThan((lane?.steps ?? []).findIndex((s) => s.name?.startsWith('Upload')))
    expect(at).toBeLessThan(indexOf(lane, 'gh release upload'))
    expect(lane?.steps?.[at]?.['continue-on-error']).toBeUndefined()
    const publish = jobs['publish-release']
    expect(publish?.needs).toContain('build-binary-windows')
    expect(publish?.if).toContain("needs.build-binary-windows.result == 'success'")
  })

  test('the macOS and Linux lanes and the dry build run it too', () => {
    const jobs = jobsOf('release.yml')
    expect(indexOf(jobs['build-binary-macos'], 'smoke-binary-start.ts')).toBeGreaterThan(0)
    expect(indexOf(jobs['build-binary-linux'], 'smoke-binary-start.ts')).toBeGreaterThan(0)
    expect(indexOf(jobsOf('desktop-build.yml')['build'], 'smoke-binary-start.ts')).toBeGreaterThan(
      0
    )
  })

  test('the app asks for a code step, which --version, init and validate never run', () => {
    const app = Bun.YAML.parse(START_CHECK_APP) as {
      readonly automations: readonly { readonly actions: readonly { readonly type: string }[] }[]
    }
    expect(app.automations[0]?.actions.map((action) => action.type)).toEqual(['code', 'webhook'])
  })
})
