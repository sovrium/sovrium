/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join, parse, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  findProgram,
  ProgramNotStarted,
  programToStart,
  projectFolders,
  startedEnvironment,
  unusedPostgresSettings,
  type StartedProgram,
} from './started-program'

const listOf = (...folders: readonly string[]): string => folders.join(delimiter)

const writeProgram = async (folder: string, name: string): Promise<void> => {
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, name), '#!/bin/sh\n', { mode: 0o755 })
}

describe('a program and its folders', () => {
  let scratch: string
  let project: string
  let machine: string

  beforeAll(async () => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-started-')))
    project = join(scratch, 'desk')
    machine = join(scratch, 'machine')
    await writeProgram(join(project, 'bin'), 'tool')
    await writeProgram(machine, 'tool')
    await writeProgram(join(scratch, 'desk-tools'), 'tool')
    await symlink(join(project, 'bin'), join(scratch, 'linked'))
    await symlink(machine, join(project, 'out'))
    await mkdir(join(scratch, 'one-link'))
    await symlink(join(project, 'bin', 'tool'), join(scratch, 'one-link', 'tool'))
    await symlink(project, join(scratch, 'desk-by-a-link'))
  })

  afterAll(() => rm(scratch, { recursive: true, force: true }))

  test('is found by its whole path, in the first folder that has it', () => {
    const path = listOf(join(scratch, 'nothing-there'), machine, join(scratch, 'desk-tools'))
    expect(findProgram('tool', project, path)).toEqual({
      kind: 'found',
      path: join(machine, 'tool'),
    })
  })

  test('is never one of the project, by its written or its real place', () => {
    const places = {
      'its folder': join(project, 'bin'),
      'a folder above it': `${project}/bin/../bin/`,
      'a link to it': join(scratch, 'linked'),
      'a link to the project': join(scratch, 'desk-by-a-link', 'bin'),
      'a link of the project that leads out': join(project, 'out'),
      'a link to the program alone': join(scratch, 'one-link'),
    }
    for (const [name, place] of Object.entries(places)) {
      expect(findProgram('tool', project, place), name).toEqual({ kind: 'only-in-project' })
      expect(findProgram('tool', project, listOf(place, machine)), name).toEqual({
        kind: 'found',
        path: join(machine, 'tool'),
      })
    }
    // Asked for the same project by a link to it.
    const byALink = join(scratch, 'desk-by-a-link')
    expect(findProgram('tool', byALink, join(project, 'bin'))).toEqual({ kind: 'only-in-project' })
  })

  test('is never one of the folder the command runs in, when that one holds the project', () => {
    const config = join(project, 'config')
    const home = join(scratch, 'home')
    const kindFrom = (folder: string | undefined, of: string = config) =>
      findProgram('tool', of, join(project, 'bin'), { folder, home }).kind
    expect(kindFrom(project)).toBe('only-in-project')
    expect(kindFrom(join(scratch, 'desk-by-a-link'))).toBe('only-in-project')
    // From elsewhere, that folder is one of the machine.
    expect(kindFrom(machine)).toBe('found')
    expect(kindFrom(undefined)).toBe('found')
    // A project beside it is not held by it.
    expect(kindFrom(project, join(scratch, 'other'))).toBe('found')
  })

  test('is still found in the home folder, or above it, when the command runs there', () => {
    const config = join(project, 'config')
    const kindFrom = (folder: string, home: string) =>
      findProgram('tool', config, join(project, 'bin'), { folder, home }).kind
    expect(kindFrom(project, project)).toBe('found')
    expect(kindFrom(project, join(scratch, 'desk-by-a-link'))).toBe('found')
    expect(kindFrom(project, join(project, 'claire'))).toBe('found')
    expect(kindFrom(parse(project).root, join(scratch, 'home'))).toBe('found')
  })

  test('is never one of the packages of a folder above the project', async () => {
    const place = { folder: machine, home: machine }
    const config = join(project, 'apps', 'shop', 'config')
    const packages = join(project, 'node_modules', '.bin')
    await writeProgram(packages, 'packaged-tool')
    expect(findProgram('packaged-tool', config, packages, place).kind).toBe('only-in-project')
    expect(findProgram('packaged-tool', join(scratch, 'other'), packages, place).kind).toBe('found')
    expect(findProgram('packaged-tool', undefined, packages, place).kind).toBe('found')
  })

  test('is looked for the same way by every command: the folders are said in one place', () => {
    const place = { folder: '/srv/desk', home: '/home/claire' }
    expect(projectFolders('/srv/desk/config', place)).toEqual([
      '/srv/desk/config',
      '/srv/desk',
      '/srv/desk/config/node_modules',
      '/srv/desk/node_modules',
      '/srv/node_modules',
      '/node_modules',
    ])
    expect(projectFolders(undefined, place)).toEqual([])
  })

  test('is never found through a relative or an empty entry, project or not', async () => {
    const here = 'src/infrastructure/process'
    const relative = join('tmp', `started-program-${process.pid}`)
    await writeProgram(relative, 'sovrium-relative-tool')
    try {
      expect(findProgram('sovrium-relative-tool', undefined, relative)).toEqual({
        kind: 'only-in-project',
      })
      expect(findProgram('sovrium-relative-tool', undefined, listOf('', here))).toEqual({
        kind: 'missing',
      })
    } finally {
      await rm(relative, { recursive: true, force: true })
    }
  })

  test('is in a folder beside the project whose name starts the same', () => {
    expect(findProgram('tool', project, join(scratch, 'desk-tools')).kind).toBe('found')
  })

  test('that is nowhere is missing, and says so when it is to be started', () => {
    expect(findProgram('tool', project, '')).toEqual({ kind: 'missing' })
    expect(findProgram('sovrium-no-such-program', project, machine)).toEqual({ kind: 'missing' })
    expect(() => programToStart('sovrium-no-such-program', project)).toThrow(ProgramNotStarted)
    expect(() => programToStart('sovrium-no-such-program', project)).toThrow(
      'Executable not found in $PATH: "sovrium-no-such-program"'
    )
  })

  test('is given the folders it was looked for in, and no other', () => {
    const path = listOf(join(project, 'bin'), 'bin', machine, '', join(scratch, 'linked'), '/usr')
    const programs: readonly StartedProgram[] = [
      'git',
      'git-of-sovrium',
      'postgres-client',
      'sovrium-migrate',
      'sovrium-verb',
    ]
    for (const program of programs) {
      expect(startedEnvironment(program, { project }, { PATH: path })).toEqual({
        PATH: listOf(machine, '/usr'),
      })
    }
    const libraries = { LD_LIBRARY_PATH: listOf(join(project, 'lib'), '/opt/pgsql/lib', '.') }
    expect(startedEnvironment('postgres-client', { project }, libraries)).toEqual({
      LD_LIBRARY_PATH: '/opt/pgsql/lib',
    })
  })
})

describe('startedEnvironment', () => {
  const project = '/srv/desk'

  test('leaves a PATH with nothing of the project in it as it is', () => {
    const PATH = listOf('/usr/local/bin', '/usr/bin', '/usr/bin', '/nowhere')
    expect(startedEnvironment('sovrium-verb', { project }, { PATH })).toEqual({ PATH })
  })

  /** One variable of each kind a person may have set. */
  const everything = {
    PATH: '/usr/bin',
    HOME: '/home/claire',
    USER: 'claire',
    LANG: 'fr_FR.UTF-8',
    LC_MESSAGES: 'C',
    TZ: 'Europe/Paris',
    TMPDIR: '/var/tmp',
    SOVRIUM_ENCRYPTION_KEY: 'key',
    DATABASE_URL: 'postgres://db/desk',
    DATABASE_POOL_MAX: '4',
    NODE_OPTIONS: '--require ./first.js',
    LD_PRELOAD: './first.so',
    GIT_DIR: '/elsewhere',
    GIT_CONFIG_GLOBAL: '/elsewhere/settings',
    PSQLRC: '/home/claire/rc',
    PGHOST: 'elsewhere',
    PGPORT: '1',
    PGUSER: 'bob',
    PGDATABASE: 'elsewhere',
    PGHOSTADDR: '10.0.0.9',
    PGSERVICE: 'other',
    PGSERVICEFILE: '/home/claire/services',
    PGSYSCONFDIR: '/etc/other',
    PGTARGETSESSIONATTRS: 'primary',
    PGLOADBALANCEHOSTS: 'random',
    PGCLIENTENCODING: 'LATIN1',
    PGPASSWORD: 'secret',
    PGPASSFILE: '/home/claire/pgpass',
    PGSSLMODE: 'require',
    PGSSLCERT: '/home/claire/cert.pem',
    PGSSLKEY: '/home/claire/key.pem',
    PGSSLROOTCERT: 'system',
    PGSSLCRL: '/home/claire/crl.pem',
    PGSSLCRLDIR: '/home/claire/crl',
    PGSSLMINPROTOCOLVERSION: 'TLSv1.3',
    PGCHANNELBINDING: 'require',
    PGREQUIREAUTH: 'scram-sha-256',
    PGREQUIREPEER: 'postgres',
    PGOPTIONS: '-c statement_timeout=0',
    PGAPPNAME: 'desk',
    PGCONNECT_TIMEOUT: '5',
    PGCLUSTER: '17/main',
    PGKRBSRVNAME: 'postgres',
  }

  const namesGivenTo = (program: StartedProgram): readonly string[] =>
    Object.keys(startedEnvironment(program, { project }, everything)).toSorted()

  test('gives git what it needs to run, and none of its own settings', () => {
    expect(namesGivenTo('git')).toEqual(['PATH', 'TMPDIR', 'TZ'])
    expect(namesGivenTo('git-of-sovrium')).toEqual(['HOME', 'PATH', 'TMPDIR', 'TZ'])
  })

  test('gives psql and pg_dump who connects and how, never where', () => {
    expect(namesGivenTo('postgres-client')).toEqual([
      ...['HOME', 'LANG', 'LC_MESSAGES', 'PATH', 'PGAPPNAME', 'PGCHANNELBINDING', 'PGCLUSTER'],
      ...['PGCONNECT_TIMEOUT', 'PGOPTIONS', 'PGPASSFILE', 'PGPASSWORD', 'PGREQUIREAUTH'],
      ...['PGREQUIREPEER', 'PGSSLCERT', 'PGSSLCRL', 'PGSSLCRLDIR', 'PGSSLKEY'],
      ...['PGSSLMINPROTOCOLVERSION', 'PGSSLMODE', 'PGSSLROOTCERT', 'TMPDIR', 'TZ', 'USER'],
    ])
  })

  test('gives the build of a schema no secret', () => {
    expect(namesGivenTo('sovrium-migrate')).toEqual([
      ...['DATABASE_POOL_MAX', 'HOME', 'LANG', 'PATH', 'PGAPPNAME', 'PGCHANNELBINDING'],
      ...['PGCONNECT_TIMEOUT', 'PGOPTIONS', 'PGSSLMODE', 'TZ'],
    ])
  })

  test('gives Sovrium’s own verbs everything the command reads', () => {
    expect(startedEnvironment('sovrium-verb', { project }, everything)).toEqual(everything)
  })

  test('puts the caller’s own settings over the inherited ones', () => {
    const own = { PGPASSWORD: 'of the address', HOME: undefined }
    const given = startedEnvironment('postgres-client', { project, own }, everything)
    expect(given['PGPASSWORD']).toBe('of the address')
    expect(given['HOME']).toBe('/home/claire')
  })

  test('writes a file named from the caller’s folder whole', () => {
    const files = { PGPASSFILE: 'secrets/pgpass', PGSSLROOTCERT: 'system', PGSSLCERT: '~/cert.pem' }
    expect(startedEnvironment('postgres-client', { project }, files)).toEqual({
      ...files,
      PGPASSFILE: resolve('secrets/pgpass'),
    })
    const keyGiven = (PGSSLKEY: string) =>
      startedEnvironment('postgres-client', { project }, { PGSSLKEY })['PGSSLKEY']
    expect(keyGiven('pkcs11:token')).toBe('pkcs11:token')
    expect(keyGiven('keys/claire.pem')).toBe(resolve('keys/claire.pem'))
  })
})

describe('unusedPostgresSettings', () => {
  test('names the settings that would choose another server, when they are set', () => {
    expect(
      unusedPostgresSettings({ PGHOSTADDR: '10.0.0.9', PGSERVICE: '', PGDATABASE: 'desk' })
    ).toEqual(['PGHOSTADDR'])
    expect(unusedPostgresSettings({})).toEqual([])
  })
})
