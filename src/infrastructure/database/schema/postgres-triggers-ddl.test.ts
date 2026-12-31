/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'
import { SECRET_SETTING_PREFIX } from '@/domain/models/app/postgres/secrets/secret-setting-service'
import { functionRoleName } from './postgres-functions-ddl'
import {
  ENGINE_SETTINGS,
  commentTriggerRoleDdl,
  createGuardTriggerDdl,
  createTriggerDdl,
  declaredTriggerName,
  guardDigestFunctionDdl,
  guardEndFunctionDdl,
  guardStartFunctionDdl,
  triggerContextName,
  triggerRoleName,
  watchedSettings,
} from './postgres-triggers-ddl'
import { resetSettingsOf, watchedSettingsOf } from './postgres-triggers-plan'
import type { App } from '@/domain/models/app'

describe('the trigger role and its context', () => {
  test('are one per database, named like a function role and apart from every one', () => {
    expect(triggerRoleName('shop')).toMatch(/^sovrium_[0-9a-f]{16}$/)
    expect(triggerRoleName('shop')).not.toBe(triggerRoleName('books'))
    expect(triggerRoleName('shop')).not.toBe(functionRoleName('shop', 'trigger'))
    expect(triggerContextName('shop')).toMatch(/^sovrium_trg_[0-9a-f]{12}$/)
  })

  test('the role carries the comment the database is found by', () => {
    expect(commentTriggerRoleDdl(triggerRoleName('shop'), "o'shop")).toBe(
      `COMMENT ON ROLE "${triggerRoleName('shop')}" IS 'Sovrium: runs the database triggers in the database "o''shop"'`
    )
  })
})

describe('createTriggerDdl', () => {
  test('writes a row trigger named before every engine trigger, skipped during upkeep', () => {
    expect(
      createTriggerDdl({
        name: 'contacts_normalise',
        relation: 'contacts',
        timing: 'before',
        events: ['insert', 'update'],
        context: 'sovrium_trg_0123456789ab',
        functionName: 'normalise_contact',
      })
    ).toBe(
      `CREATE OR REPLACE TRIGGER "_sovrium_t_contacts_normalise" BEFORE INSERT OR UPDATE ON "public"."contacts" FOR EACH ROW WHEN (current_setting('sovrium.upkeep', true) IS DISTINCT FROM 'on') EXECUTE FUNCTION "sovrium_trg_0123456789ab"."normalise_contact"()`
    )
    expect(declaredTriggerName('a') < 'a_trigger_contacts_created_at').toBe(true)
  })

  test('refuses an event or a name outside its rules', () => {
    const base = {
      name: 'x',
      relation: 'contacts',
      timing: 'after' as const,
      context: 'sovrium_trg_0123456789ab',
      functionName: 'f',
    }
    expect(() => createTriggerDdl({ ...base, events: ['delete'] })).toThrow()
    expect(() => createTriggerDdl({ ...base, events: ['insert'], relation: 'Bad"' })).toThrow()
  })
})

describe('the guard', () => {
  test('watches the engine settings and every custom setting a body names', () => {
    expect(
      watchedSettings([
        "PERFORM set_config('app.stash', NEW.label, false); SET LOCAL billing.mode = 'x';",
        "PERFORM set_config('search_path', '', true)",
      ])
    ).toEqual([
      'app.stash',
      'billing.mode',
      'sovrium.engine_write',
      'sovrium.inserted_id',
      'sovrium.requester_id',
      'sovrium.upkeep',
    ])
  })

  test('watches every declared secret by name, a body naming it or not', () => {
    expect(watchedSettings([], ['sovrium_secret.delivery_key'])).toContain(
      'sovrium_secret.delivery_key'
    )
  })

  test('its end empties each secret handed to triggers for the session, after the comparison', () => {
    const end = guardEndFunctionDdl('sovrium_00000000000000aa', ['sovrium_secret.seal_key'])
    const reset = [
      `"secret" := coalesce(pg_catalog.current_setting('sovrium_secret.seal_key', true), '');`,
      "PERFORM pg_catalog.set_config('sovrium_secret.seal_key', '', false);",
      `PERFORM pg_catalog.set_config('sovrium_secret.seal_key', "secret", true);`,
    ]
    const positions = reset.map((statement) => end.indexOf(statement))
    expect(positions.every((position) => position > end.lastIndexOf('END IF;'))).toBe(true)
    expect(positions).toEqual(positions.toSorted((left, right) => left - right))
    expect(end.indexOf('RETURN NULL;')).toBeGreaterThan(Math.max(...positions))
    expect(guardEndFunctionDdl('sovrium_00000000000000aa')).not.toContain('set_config(')
  })

  test('reads every watched setting in its digest, quoted as a value, an unset one as empty', () => {
    const digest = guardDigestFunctionDdl(['app.stash'])
    expect(digest).toContain("ARRAY['app.stash']::text[]")
    expect(digest).toContain('pg_catalog.pg_settings')
    expect(digest).toContain(`"n" || '=' || coalesce("v", '')`)
    expect(digest).not.toContain('<unset>')
  })

  test('its start releases the advisory locks before it keeps the digest', () => {
    const start = guardStartFunctionDdl()
    const released = start.indexOf('PERFORM pg_catalog.pg_advisory_unlock_all();')
    expect(released).toBeGreaterThan(start.indexOf('BEGIN'))
    expect(released).toBeLessThan(start.indexOf('SELECT "c"."relowner"'))
    expect(released).toBeLessThan(start.indexOf('INSERT INTO pg_temp.'))
  })

  test('its end releases the advisory locks and refuses with its own code, naming the role', () => {
    const end = guardEndFunctionDdl('sovrium_00000000000000aa')
    expect(end).toContain('pg_advisory_unlock_all()')
    expect(end).toContain(`to_regrole('"sovrium_00000000000000aa"')`)
    expect(end).toContain("ERRCODE = 'SV500'")
    expect(createGuardTriggerDdl('end', 'contacts')).toBe(
      'CREATE OR REPLACE TRIGGER "_sovrium_guard_end" AFTER INSERT OR UPDATE ON "public"."contacts" FOR EACH STATEMENT EXECUTE FUNCTION "system"."sovrium_trigger_guard_end"()'
    )
  })
})

/** `src/`, every layer: a setting may be named by a constant anywhere. */
const SOURCE = join(import.meta.dir, '..', '..', '..')

/**
 * Every string literal that reads as one of Sovrium's own settings: exactly
 * `sovrium.<name>` or `sovrium_secret.<name>` between quotes of any kind, the
 * bare prefix a name could be joined to (in a string's quotes: a backtick one
 * is how prose names the prefix), or such a name built from a part.
 */
const SETTING_LITERALS = [
  /(['"`])(sovrium\.[a-z_][a-z0-9_]*)\1/g,
  /(['"])(sovrium\.)\1/g,
  /(['"`])(sovrium_secret\.[a-z0-9_]*)\1/g,
  /(['"`])(sovrium(?:_secret)?\.\$\{)/g,
] as const

/** Literals of that shape that are not settings a server sets or reads, each with what it is. */
const NOT_SETTINGS: Readonly<Record<string, string>> = {
  'sovrium.seed': 'the format name on the first line of a seed file',
  'sovrium.consent': "the browser storage key of a visitor's consent choice",
  'sovrium.session': 'the symbol the browser keeps the latest session read under',
  'sovrium.security': 'the scope name of exported security events',
  'sovrium.bytes': 'a span attribute',
  'sovrium.user_id': 'a span attribute',
  'sovrium.table': 'a log attribute',
  'sovrium.record_id': 'a log attribute',
  'sovrium.field': 'a log attribute',
  'sovrium.whole':
    'set and read by one restore alone, in the transaction of its replay, to a key drawn for it',
  'sovrium.${': 'the attribute names of an exported security event, built from its fields',
  [SECRET_SETTING_PREFIX]: 'the one prefix every secret setting name is built with',
  'sovrium.': 'the prefix an author overrides an engine translation key under',
}

/** The files allowed to hold a built name or a bare prefix: one each. */
const ONLY_IN: Readonly<Record<string, string>> = {
  'sovrium.${': 'infrastructure/telemetry/security-events/security-event-wire.ts',
  [SECRET_SETTING_PREFIX]: 'domain/models/app/postgres/secrets/secret-setting-service.ts',
  'sovrium.': 'domain/models/app/languages/interpreter-ui-strings.ts',
}

const settingLiterals = (): readonly { readonly literal: string; readonly path: string }[] =>
  [...new Glob('**/*.{ts,tsx}').scanSync(SOURCE)]
    .filter((path) => !/\.test\.tsx?$/.test(path))
    .flatMap((path) => {
      const text = readFileSync(join(SOURCE, path), 'utf8')
      return SETTING_LITERALS.flatMap((pattern) =>
        [...text.matchAll(pattern)].map((match) => ({ literal: match[2] ?? '', path }))
      )
    })

describe('the engine settings the guard reads by name', () => {
  test('hold every sovrium setting any source file names, in any quoting', () => {
    const found = settingLiterals()
    const engine = ENGINE_SETTINGS as readonly string[]
    // The scan sees the engine's own settings where their constants are assigned.
    expect(engine.filter((name) => !found.some((one) => one.literal === name))).toEqual([])
    expect(
      found.filter(
        (one) => !engine.includes(one.literal) && NOT_SETTINGS[one.literal] === undefined
      )
    ).toEqual([])
    expect(
      found.filter((one) => ONLY_IN[one.literal] !== undefined && ONLY_IN[one.literal] !== one.path)
    ).toEqual([])
  })

  test('are read whatever a trigger body names', () => {
    expect(watchedSettings([])).toEqual([...ENGINE_SETTINGS].toSorted())
  })

  test('hold every declared secret, under the one prefix the engine builds its name with', () => {
    const app = {
      name: 'depot',
      postgres: {
        secrets: [
          { name: 'delivery_key', env: 'DELIVERY_SIGNING_KEY', roles: ['member'] },
          { name: 'seal_key', env: 'COURIER_SEAL_KEY', roles: ['member'], triggers: true },
        ],
      },
    } as unknown as App
    expect(watchedSettingsOf(app)).toEqual(
      expect.arrayContaining([
        `${SECRET_SETTING_PREFIX}delivery_key`,
        `${SECRET_SETTING_PREFIX}seal_key`,
      ])
    )
    expect(resetSettingsOf(app)).toEqual([`${SECRET_SETTING_PREFIX}seal_key`])
  })

  test('name no secret setting outside the prefix constant', () => {
    const named = settingLiterals().filter(
      (one) =>
        one.literal.startsWith(SECRET_SETTING_PREFIX) && one.literal !== SECRET_SETTING_PREFIX
    )
    expect(named).toEqual([])
  })
})
