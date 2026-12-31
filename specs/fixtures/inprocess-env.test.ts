/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import {
  applyInProcessEnv,
  childBaseEnv,
  restoreInProcessEnv,
  cssFingerprintEnvOf,
  revertOverlays,
  withCompileCacheGuard,
  liveOverlayKeys,
  withPerBootResets,
} from './inprocess-env'
import type { EnvSnapshot } from './inprocess-env'

describe('revertOverlays', () => {
  test('no overlay live: the base is the env itself', () => {
    const env = { PATH: '/bin', SOVRIUM_E2E_BINARY: '/x/sovrium', SOVRIUM_LOCK_DIR: '/mine' }
    expect(revertOverlays(env, [])).toEqual(env)
  })

  test('an overlay is reverted: written keys go back, new keys go away, the worker keeps its own', () => {
    // As the worker stood before the in-process boot.
    const worker = {
      PATH: '/bin',
      HOME: '/home/t',
      TEST_PRECOMPILED_CSS_PATH: '/css/baseline.css',
      SOVRIUM_E2E_BINARY: '/x/sovrium',
      SOVRIUM_TAILWIND_CACHE_DIR: '/cache',
      DATABASE_URL: 'postgres://worker/db',
    }
    const overlay: EnvSnapshot = [
      ['SOVRIUM_LOCK_DIR', undefined],
      ['SOVRIUM_CSS_FILE', undefined],
      ['DATABASE_URL', 'postgres://worker/db'],
      ['APP_SCHEMA', undefined],
    ]
    const live = {
      ...worker,
      SOVRIUM_LOCK_DIR: '/tmp/sovrium-lock-inprocess',
      SOVRIUM_CSS_FILE: '/css/baseline.css',
      DATABASE_URL: 'postgres://inprocess/test_db',
      APP_SCHEMA: '{"name":"a"}',
    }
    expect(revertOverlays(live, [overlay])).toEqual(worker)
  })

  test('stacked overlays unwind newest first, so the oldest snapshot has the final word', () => {
    const first: EnvSnapshot = [['SOVRIUM_LOCK_DIR', undefined]]
    const second: EnvSnapshot = [
      ['SOVRIUM_LOCK_DIR', '/lock-1'],
      ['SOVRIUM_CONTENT_DIR', undefined],
    ]
    const live = { PATH: '/bin', SOVRIUM_LOCK_DIR: '/lock-2', SOVRIUM_CONTENT_DIR: '/content' }
    expect(revertOverlays(live, [first, second])).toEqual({ PATH: '/bin' })
  })

  test('undefined values are dropped, so the result is spawn-ready', () => {
    expect(revertOverlays({ A: 'a', B: undefined }, [])).toEqual({ A: 'a' })
  })
})

describe('childBaseEnv against the live registry', () => {
  const KEY = 'SOVRIUM_LOCK_DIR'
  const original = process.env[KEY]
  let pending: EnvSnapshot | undefined

  afterEach(() => {
    if (pending !== undefined) restoreInProcessEnv(pending)
    pending = undefined
  })

  test('with no in-process server live, it is process.env', () => {
    expect(childBaseEnv()[KEY]).toBe(original)
    expect(childBaseEnv().PATH).toBe(process.env.PATH)
  })

  test('while an in-process server is live, its lock dir does not reach the child', () => {
    pending = applyInProcessEnv({ [KEY]: '/tmp/inprocess-lock', SOVRIUM_E2E_PROBE: 'x' })
    expect(process.env[KEY]).toBe('/tmp/inprocess-lock')
    expect(childBaseEnv()[KEY]).toBe(original)
    expect(childBaseEnv().SOVRIUM_E2E_PROBE).toBeUndefined()
    expect(childBaseEnv().PATH).toBe(process.env.PATH)
  })

  test('once restored, the registry is empty again and process.env is the worker’s', () => {
    const snapshot = applyInProcessEnv({ [KEY]: '/tmp/inprocess-lock' })
    restoreInProcessEnv(snapshot)
    expect(process.env[KEY]).toBe(original)
    expect(childBaseEnv()).toEqual(revertOverlays(process.env, []))
  })
})

const MINIO_ENV = {
  STORAGE_PROVIDER: 's3',
  STORAGE_S3_ENDPOINT: 'http://127.0.0.1:9000',
  STORAGE_S3_BUCKET: 'test-bucket',
}

describe('withPerBootResets (GitHub #241)', () => {
  test('a key a previous boot wrote and this boot omits goes away when the baseline has none', () => {
    const current = { PATH: '/bin', ...MINIO_ENV }
    expect(
      withPerBootResets({ DATABASE_URL: 'postgres://b' }, current, { PATH: '/bin' }, [
        ...Object.keys(MINIO_ENV),
        'DATABASE_URL',
      ])
    ).toEqual({
      STORAGE_PROVIDER: undefined,
      STORAGE_S3_ENDPOINT: undefined,
      STORAGE_S3_BUCKET: undefined,
      DATABASE_URL: 'postgres://b',
    })
  })

  test('the boot’s own keys win, and an omitted key returns to the baseline value', () => {
    const current = { ...MINIO_ENV, STORAGE_MAX_FILE_SIZE: '10' }
    const baseline = { STORAGE_MAX_FILE_SIZE: '99' }
    expect(
      withPerBootResets({ STORAGE_PROVIDER: 'local' }, current, baseline, Object.keys(current))
    ).toEqual({
      STORAGE_PROVIDER: 'local',
      STORAGE_S3_ENDPOINT: undefined,
      STORAGE_S3_BUCKET: undefined,
      STORAGE_MAX_FILE_SIZE: '99',
    })
  })

  test('an eco lever and the compile path a previous boot wrote go back to the baseline', () => {
    const current = {
      ECO_MODE: 'strict',
      ECO_INDEX_HEADER: 'on',
      SOVRIUM_FORCE_NATIVE_FREE_CSS: '1',
    }
    const baseline = { ECO_INDEX_HEADER: 'off' }
    expect(
      withPerBootResets(
        { ECO_LOW_DATA_DEFAULT: 'respect-client' },
        current,
        baseline,
        Object.keys(current)
      )
    ).toEqual({
      ECO_MODE: undefined,
      ECO_INDEX_HEADER: 'off',
      SOVRIUM_FORCE_NATIVE_FREE_CSS: undefined,
      ECO_LOW_DATA_DEFAULT: 'respect-client',
    })
  })

  test('a key no earlier boot wrote is left alone, and an unchanged key is not rewritten', () => {
    const current = { SOVRIUM_CONTENT_DIR: '/c', STORAGE_TRANSFORM_PRESETS: 'x' }
    const baseline = { STORAGE_TRANSFORM_PRESETS: 'x' }
    expect(withPerBootResets({}, current, baseline, ['STORAGE_TRANSFORM_PRESETS'])).toEqual({})
  })

  test('any key an earlier boot wrote is reset, not only a listed family', () => {
    const current = { SOVRIUM_DEV_CLOCK: '2026-01-05T09:00:00Z', SOVRIUM_TIMEZONE: 'Asia/Tokyo' }
    expect(
      withPerBootResets({ PORT: '0' }, current, {}, ['SOVRIUM_DEV_CLOCK', 'SOVRIUM_TIMEZONE'])
    ).toEqual({ SOVRIUM_DEV_CLOCK: undefined, SOVRIUM_TIMEZONE: undefined, PORT: '0' })
  })
})

describe('withCompileCacheGuard', () => {
  const latched = cssFingerprintEnvOf({})

  test('a boot compiling under the latched env keeps the shared cache', () => {
    expect(withCompileCacheGuard({ ECO_MODE: 'strict' }, { ECO_MODE: 'strict' }, latched)).toEqual({
      ECO_MODE: 'strict',
    })
  })

  test('a boot under another design layer or compile path compiles around the cache', () => {
    for (const env of [{ ECO_DESIGN_LAYER: 'off' }, { SOVRIUM_FORCE_NATIVE_FREE_CSS: '1' }]) {
      expect(withCompileCacheGuard(env, env, latched)).toEqual({
        ...env,
        SOVRIUM_TAILWIND_CACHE: 'off',
      })
    }
  })

  test('the comparison is against the latched env, not the baseline', () => {
    const nativeFree = cssFingerprintEnvOf({ SOVRIUM_FORCE_NATIVE_FREE_CSS: '1' })
    expect(withCompileCacheGuard({}, {}, nativeFree)).toEqual({ SOVRIUM_TAILWIND_CACHE: 'off' })
  })

  test('a boot naming the cache switch keeps its own value', () => {
    const env = { ECO_DESIGN_LAYER: 'off', SOVRIUM_TAILWIND_CACHE: 'on' }
    expect(withCompileCacheGuard(env, env, latched)).toEqual(env)
  })
})

/** What `startInProcessServer` does with a boot's env. */
const boot = (env: Record<string, string>): EnvSnapshot =>
  applyInProcessEnv(withPerBootResets(env, process.env, childBaseEnv(), liveOverlayKeys()))

describe('two consecutive in-process boots in one worker see their own storage env', () => {
  const STORAGE_KEYS = ['STORAGE_PROVIDER', ...Object.keys(MINIO_ENV), 'STORAGE_LOCAL_DIRECTORY']
  const before = Object.fromEntries(STORAGE_KEYS.map((key) => [key, process.env[key]]))

  test('MinIO, then local, then bytea — and teardown restores the worker', () => {
    // Boot 1: the default, MinIO.
    const first = boot(MINIO_ENV)
    expect(process.env.STORAGE_PROVIDER).toBe('s3')

    // Boot 2, same test, first overlay still live: `useStorage: false` + local.
    const second = boot({ STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: '/tmp/files' })
    expect(process.env.STORAGE_PROVIDER).toBe('local')
    expect(process.env.STORAGE_LOCAL_DIRECTORY).toBe('/tmp/files')
    expect(process.env.STORAGE_S3_ENDPOINT).toBeUndefined()
    expect(process.env.STORAGE_S3_BUCKET).toBeUndefined()

    // Boot 3: no storage keys at all — the database (bytea) provider.
    const third = boot({})
    for (const key of STORAGE_KEYS) expect(process.env[key]).toBe(before[key])

    // Teardown, last-first, as the fixture does.
    for (const snapshot of [third, second, first]) restoreInProcessEnv(snapshot)
    for (const key of STORAGE_KEYS) expect(process.env[key]).toBe(before[key])
    expect(childBaseEnv()).toEqual(revertOverlays(process.env, []))
  })
})

describe('a regression step’s boot env does not reach the next step’s boot', () => {
  const KEYS = ['SOVRIUM_DEV_CLOCK', 'SOVRIUM_TIMEZONE', 'SOVRIUM_TAILWIND_CACHE']
  const before = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]))

  test('the dev clock and the timezone of step 1 are gone in step 2, and teardown restores', () => {
    const first = boot({
      SOVRIUM_DEV_CLOCK: '2026-01-05T09:00:00Z',
      SOVRIUM_TIMEZONE: 'Asia/Tokyo',
      SOVRIUM_TAILWIND_CACHE: 'off',
    })
    expect(liveOverlayKeys()).toEqual(expect.arrayContaining(KEYS))
    expect(process.env.SOVRIUM_DEV_CLOCK).toBe('2026-01-05T09:00:00Z')

    const second = boot({ PORT: '0' })
    for (const key of KEYS) expect(process.env[key]).toBe(before[key])

    for (const snapshot of [second, first]) restoreInProcessEnv(snapshot)
    for (const key of KEYS) expect(process.env[key]).toBe(before[key])
    expect(liveOverlayKeys()).toEqual([])
  })
})
