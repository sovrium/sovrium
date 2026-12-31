/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand, startCliInDirectory } from '@/specs/fixtures/cli'

/**
 * E2E Tests for config deprecation warnings
 *
 * Source: docs/user-stories/as-developer/cli/config-deprecations.md
 * Mechanism: src/domain/models/app/app-deprecated-keys.ts
 *
 * On 0.x a user-facing key is removed only after one release in which it is still
 * ACCEPTED and `validate` / `start` print a warning naming what to write instead and the
 * release that will refuse it.
 *
 * ## Why a fixture entry
 *
 * The production `DEPRECATED_KEYS` table is empty between deprecations (its
 * last entry, `disabledWhen` on a hosted form field, is refused from 0.44 —
 * asserted by `CLI-VALIDATE-080` below and `APP-FORMS-030`), so it cannot
 * stand in for the per-occurrence, per-path behaviour asserted here: this spec gives the
 * spawned CLI a test-only table holding exactly the entry below, which it
 * does through
 * `SOVRIUM_DEPRECATED_KEYS_FIXTURE` (a JSON array the CLI ADDS to the
 * production table). The assertions are written against that entry, so the
 * injected entry must carry these exact strings.
 *
 * `required` on a field was chosen because the schema accepts it today: a
 * deprecated key DECODES, which is the whole point — the config stays valid.
 */
const FIXTURE_DEPRECATION = {
  /** Every field of every table: the path with its indices left empty. */
  node: 'tables[].fields[]',
  key: 'required',
  replacement: 'Write `nullable: false` instead.',
  deprecatedIn: '0.31',
  removedIn: '0.32',
} as const

/** A config using the fixture's deprecated key twice, and once not at all. */
const configUsingDeprecatedKey = {
  name: 'deprecated-keys',
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'email', required: false },
        { id: 3, name: 'company', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** The same config without the deprecated key — the control. */
const configWithoutDeprecatedKey = {
  name: 'no-deprecated-keys',
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'email', type: 'email' },
        { id: 3, name: 'company', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** The environment handing the spawned CLI the fixture table. */
const FIXTURE_ENV = { SOVRIUM_DEPRECATED_KEYS_FIXTURE: JSON.stringify([FIXTURE_DEPRECATION]) }

const DEPRECATION_LINE = /is deprecated since/g

const countDeprecationLines = (text: string): number => text.match(DEPRECATION_LINE)?.length ?? 0

/** Write `app.yaml` into a fresh directory (JSON is valid YAML) and hand both back. */
const writeAppDirectory = async (config: object): Promise<{ dir: string; path: string }> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-deprecations-'))
  const path = join(dir, 'app.yaml')
  await writeFile(path, JSON.stringify(config, null, 2), 'utf-8')
  return { dir, path }
}

/**
 * The whole criterion of CLI-VALIDATE-060, shared by its @spec test and the
 * regression step. The `expect` prefix is load-bearing: the progress gate reads
 * a caller with no literal `expect…(` call as asserting nothing.
 */
const expectDeprecationWarnings = async (): Promise<void> => {
  // GIVEN: a config whose table uses the fixture's deprecated key on two
  // of its three fields, and the same config without it
  const deprecated = await writeAppDirectory(configUsingDeprecatedKey)
  const clean = await writeAppDirectory(configWithoutDeprecatedKey)

  try {
    // WHEN: validate runs against the config using the deprecated key
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [deprecated.path], {
      env: FIXTURE_ENV,
    })

    // THEN: it is VALID — a deprecated key is still accepted for one release
    expect(exitCode).toBe(0)
    expect(stdout).toContain('Valid configuration')

    // AND: one warning per occurrence, on stderr like every other validate
    // notice, so a gate piping stdout still reads only the success line
    expect(countDeprecationLines(stderr)).toBe(2)
    expect(stdout).not.toMatch(DEPRECATION_LINE)

    // AND: each warning names the key, its exact path, the replacement and
    // the release that will refuse it — "something is deprecated" is not
    // actionable in a config split across a dozen files
    for (const path of ['tables[0].fields[0]', 'tables[0].fields[1]']) {
      const line = stderr.split('\n').find((candidate) => candidate.includes(path))
      expect(line, `no deprecation warning names ${path}:\n${stderr}`).toBeDefined()
      expect(line).toContain(FIXTURE_DEPRECATION.key)
      expect(line).toContain(FIXTURE_DEPRECATION.removedIn)
      expect(line).toContain(FIXTURE_DEPRECATION.replacement)
    }

    // AND: the field that does not use the key earns no warning
    expect(stderr).not.toContain('tables[0].fields[2]')

    // WHEN: start boots the same config
    const server = await startCliInDirectory(deprecated.dir, { env: FIXTURE_ENV })
    try {
      // THEN: the app is serving, and the same two warnings appear once in
      // the startup output
      const response = await fetch(`${server.url}/api/health`)
      expect(response.status).toBe(200)
      expect(countDeprecationLines(server.output)).toBe(2)
      expect(server.output).toContain('tables[0].fields[0]')
      expect(server.output).toContain('tables[0].fields[1]')
    } finally {
      await server.cleanup()
    }

    // WHEN: validate and start run against the config with no deprecated key
    const control = await captureCliCommand('validate', [clean.path], { env: FIXTURE_ENV })
    const cleanServer = await startCliInDirectory(clean.dir, { env: FIXTURE_ENV })

    try {
      // THEN: valid, and neither command prints a deprecation line
      expect(control.exitCode).toBe(0)
      expect(control.stdout).toContain('Valid configuration')
      expect(countDeprecationLines(control.stdout + control.stderr)).toBe(0)
      expect(countDeprecationLines(cleanServer.output)).toBe(0)
    } finally {
      await cleanServer.cleanup()
    }
  } finally {
    await rm(deprecated.dir, { recursive: true, force: true })
    await rm(clean.dir, { recursive: true, force: true })
  }
}

/**
 * A hosted sign-up form whose `company` field carries `disabledWhen`, which a
 * hosted form has never applied, and whose other fields carry none.
 */
const signupWithDisabledWhen = {
  name: 'signup-app',
  tables: [
    {
      id: 1,
      name: 'signups',
      fields: [
        { id: 1, name: 'plan', type: 'single-select', options: ['free', 'pro'] },
        { id: 2, name: 'company', type: 'single-line-text' },
        { id: 3, name: 'email', type: 'email' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'signup',
      title: 'Sign up',
      access: { require: 'all' },
      submitTo: { table: 'signups' },
      fields: [
        { kind: 'table-field', column: 'plan', label: 'Plan' },
        {
          kind: 'table-field',
          column: 'company',
          label: 'Company',
          disabledWhen: { field: 'plan', operator: 'eq', value: 'free' },
        },
        { kind: 'table-field', column: 'email', label: 'Email' },
      ],
    },
  ],
}

/**
 * The same sign-up form with the key rewritten the way the refusal says:
 * `visibleWhen` takes the company field out for the free plan.
 */
const signupWithVisibleWhen = {
  ...signupWithDisabledWhen,
  forms: [
    {
      ...signupWithDisabledWhen.forms[0],
      fields: [
        { kind: 'table-field', column: 'plan', label: 'Plan' },
        {
          kind: 'table-field',
          column: 'company',
          label: 'Company',
          visibleWhen: { field: 'plan', operator: 'neq', value: 'free' },
        },
        { kind: 'table-field', column: 'email', label: 'Email' },
      ],
    },
  ],
}

/**
 * A hosted form field carrying `disabledWhen` is refused by `validate`, the
 * message naming the field and `visibleWhen`; the form rewritten with
 * `visibleWhen` validates with no deprecation line left.
 */
async function expectHostedFormDisabledWhenRefused(): Promise<void> {
  // GIVEN: a sign-up form whose company field carries `disabledWhen`, and the
  // same form rewritten with `visibleWhen`
  const refused = await writeAppDirectory(signupWithDisabledWhen)
  const rewritten = await writeAppDirectory(signupWithVisibleWhen)

  try {
    // WHEN: validate runs against the form carrying the key
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [refused.path])

    // THEN: refused — the key was deprecated in 0.43 and is gone from 0.44
    expect(exitCode).toBe(1)
    expect(stdout).not.toContain('Valid configuration')

    // AND: the message names the key, the field that carries it, that it has
    // been removed, and what to write instead
    expect(stderr).toContain('forms[0].fields[1]')
    expect(stderr).toContain('`disabledWhen` has been removed')
    expect(stderr).toContain('visibleWhen')

    // AND: it is a refusal, not a deprecation warning
    expect(countDeprecationLines(stderr)).toBe(0)

    // WHEN: validate runs against the form rewritten with `visibleWhen`
    const control = await captureCliCommand('validate', [rewritten.path])

    // THEN: valid, with no deprecation line
    expect(control.exitCode).toBe(0)
    expect(control.stdout).toContain('Valid configuration')
    expect(countDeprecationLines(control.stdout + control.stderr)).toBe(0)
  } finally {
    await rm(refused.dir, { recursive: true, force: true })
    await rm(rewritten.dir, { recursive: true, force: true })
  }
}

/** Reminders for what is due before a date a month away, written as no relative date is. */
const MONTH_AHEAD_CONFIG = {
  name: 'print-shop',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'due_on', type: 'date' },
        { id: 3, name: 'soon', type: 'checkbox' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  automations: [
    {
      name: 'mark-soon',
      trigger: {
        type: 'record',
        table: 'orders',
        events: ['create'],
        condition: {
          conditions: [{ field: 'due_on', operator: 'lessThan', value: '$today+1m' }],
        },
      },
      actions: [
        {
          name: 'mark',
          type: 'record',
          operator: 'update',
          props: { table: 'orders', id: '{{trigger.data.record.id}}', data: { soon: true } },
        },
      ],
    },
  ],
}

/** The warnings that name the value which only looks like a relative date. */
const lookalikeWarnings = (text: string): readonly string[] =>
  text.split('\n').filter((line) => line.includes('Warning:') && line.includes('$today+1m'))

async function expectLookalikeDateToWarn(): Promise<void> {
  // GIVEN: an automation comparing a date with $today+1m, which is no relative date
  const root = await mkdtemp(join(tmpdir(), 'sovrium-lookalike-date-'))
  const configPath = join(root, 'app.yaml')
  await writeFile(configPath, JSON.stringify(MONTH_AHEAD_CONFIG), 'utf-8')
  try {
    // WHEN: the config is validated
    const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

    // THEN: it is accepted, with one line naming the automation, the field and the value
    expect(exitCode, stderr).toBe(0)
    expect(lookalikeWarnings(stderr)).toHaveLength(1)
    expect(lookalikeWarnings(stderr)[0]).toMatch(/mark-soon.*due_on/)

    // AND: the app starts, and says the same
    const server = await startCliInDirectory(root)
    try {
      expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
      expect(lookalikeWarnings(server.output)).toHaveLength(1)
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test.describe('US-CLI-CONFIG-DEPRECATIONS: A Deprecated Key Warns for One Release Before It Is Refused', () => {
  test(
    'CLI-VALIDATE-060: a config using a deprecated key validates and starts, with one warning per occurrence naming the path, the replacement and the removal release',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a config using the fixture's deprecated key on two of its three
      // fields, and the same config without it
      // WHEN: validate and start run against each
      // THEN: both are valid; the first earns one warning per occurrence naming
      // path, replacement and removal release, the second earns none
      await expectDeprecationWarnings()
    }
  )

  test(
    'CLI-VALIDATE-080: a hosted form field carrying disabledWhen is refused by validate, the message naming the form field and visibleWhen as the replacement',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a hosted sign-up form whose company field carries disabledWhen
      // WHEN: validate runs against it
      // THEN: refused, naming the field and visibleWhen; the same form
      // rewritten with visibleWhen validates
      await expectHostedFormDisabledWhenRefused()
    }
  )

  test(
    'CLI-VALIDATE-081: should warn about a value that only looks like a relative date, and start',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an automation comparing a date with $today+1m
      // WHEN: the config is validated, then started
      // THEN: both print one warning naming the automation, the field and the value, and it runs
      await expectLookalikeDateToWarn()
    }
  )

  test(
    'CLI-CONFIG-DEPRECATIONS-REGRESSION: a deprecated key warns from validate and start without invalidating the config',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-VALIDATE-060: a config using a deprecated key validates and starts, with one warning per occurrence naming the path, the replacement and the removal release', async () => {
        await expectDeprecationWarnings()
      })

      await test.step('CLI-VALIDATE-080: a hosted form field carrying disabledWhen is refused by validate, the message naming the form field and visibleWhen as the replacement', async () => {
        await expectHostedFormDisabledWhenRefused()
      })

      await test.step('CLI-VALIDATE-081: a value that only looks like a relative date is a warning', async () => {
        await expectLookalikeDateToWarn()
      })
    }
  )
})
