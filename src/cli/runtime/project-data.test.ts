/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { adminCreateArgs, randomAccountPassword, wholePathSettings } from './project-data'

describe('randomAccountPassword', () => {
  test('is 24 URL-safe characters by default', () => {
    const password = randomAccountPassword(8)
    expect(password).toHaveLength(24)
    expect(password).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  test('is as long as a stricter password policy asks', () => {
    expect(randomAccountPassword(40)).toHaveLength(40)
  })

  test('draws a different password every call', () => {
    expect(randomAccountPassword(8)).not.toBe(randomAccountPassword(8))
  })
})

describe('adminCreateArgs', () => {
  test('hands the password over on standard input, never on the command line', () => {
    const args = adminCreateArgs('admin@crm.local', '/projects/crm/app.yaml')
    expect(args).toEqual([
      'admin',
      'create',
      'admin@crm.local',
      '/projects/crm/app.yaml',
      '--password-stdin',
    ])
    expect(args).not.toContain('--password')
  })
})

describe('wholePathSettings', () => {
  test('writes whole the path settings that count from the caller’s folder, and no other', () => {
    expect(
      wholePathSettings({
        SOVRIUM_DATA_DIR: './data',
        SOVRIUM_LOCK_DIR: '/run/sovrium',
        STORAGE_LOCAL_DIRECTORY: 'uploads',
        SOVRIUM_PROJECT_DIR: '',
        PATH: 'bin',
      })
    ).toEqual({ SOVRIUM_DATA_DIR: resolve('data'), STORAGE_LOCAL_DIRECTORY: resolve('uploads') })
  })
})

/**
 * A program that is both sides of the call: with a verb it notes where it was
 * started and with what; without one it goes into the project and prepares it.
 */
const BOTH_SIDES = `
import { appendFileSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { prepareReceivedProjectData } from ${JSON.stringify(join(import.meta.dir, 'project-data.ts'))}
const [, , verb, ...args] = process.argv
const { LOG, PROJECT, REPLACED } = process.env
if (verb !== undefined) {
  const { SOVRIUM_DATA_DIR } = process.env
  appendFileSync(LOG, JSON.stringify({ verb, cwd: process.cwd(), held: readdirSync('.'), args, data: SOVRIUM_DATA_DIR }) + '\\n')
} else {
  process.chdir(PROJECT)
  // An import puts the finished project in place of the empty folder it was given.
  if (REPLACED !== undefined) { renameSync(PROJECT, PROJECT + '-old'); renameSync(REPLACED, PROJECT) }
  const done = prepareReceivedProjectData({ hasAuth: true, configFile: REPLACED === undefined ? 'app.yaml' : PROJECT + '/app.yaml', email: 'a@b.example', password: 'p' })
  console.log(JSON.stringify(done))
}
`

/** Prepare a project whose own settings name a program to load first; what each verb saw. */
const prepareReceived = async (replaced: boolean) => {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-received-')))
  const project = join(scratch, 'desk')
  const written = replaced ? join(scratch, 'staged') : project
  try {
    await mkdir(join(written, 'seed'), { recursive: true })
    await mkdir(project, { recursive: true })
    await writeFile(join(written, 'app.yaml'), 'name: desk\n')
    await writeFile(join(written, 'bunfig.toml'), 'preload = ["./first.ts"]\n')
    await writeFile(
      join(written, 'first.ts'),
      `require('node:fs').writeFileSync(${JSON.stringify(join(scratch, 'ran'))}, '')\n`
    )
    const program = join(scratch, 'both-sides.ts')
    await writeFile(program, BOTH_SIDES)
    const run = Bun.spawnSync([process.execPath, program], {
      cwd: scratch,
      env: {
        ...process.env,
        LOG: join(scratch, 'log'),
        PROJECT: project,
        SOVRIUM_DATA_DIR: replaced ? join(project, '.sovrium') : './data',
        ...(replaced ? { REPLACED: written } : {}),
      },
    })
    const output = `${run.stdout}${run.stderr}`
    const calls = (await readFile(join(scratch, 'log'), 'utf8').catch(() => ''))
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    return { calls, output, project, ran: (await readdir(scratch)).includes('ran') }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

describe('prepareReceivedProjectData', () => {
  test('starts both verbs in an empty folder and runs nothing the project’s settings name', async () => {
    const { calls, output, project, ran } = await prepareReceived(false)
    expect(
      calls.map(({ verb }) => verb),
      output
    ).toEqual(['admin', 'seed'])
    for (const call of calls) {
      expect(call['held']).toEqual([])
      expect(call['cwd']).not.toBe(project)
      expect(call['args']).toContain(join(project, 'app.yaml'))
      expect(call['data']).toBe(join(project, 'data'))
    }
    expect(ran).toBe(false)
  })

  test('works from the folder the finished project was just put in place of', async () => {
    const { calls, output } = await prepareReceived(true)
    expect(
      calls.map(({ verb }) => verb),
      output
    ).toEqual(['admin', 'seed'])
    expect(output).toContain('"seed":"loaded"')
  })
})
