/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile, readFile, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test, expect } from '@playwright/test'
import { captureCliCommand, requireExecutableBinary } from '@/specs/fixtures/cli'

/**
 * E2E Tests for Binary Packaging Tier — TypeScript config authoring (@packaging)
 *
 * Source: docs/user-stories/as-developer/infrastructure/binary-packaging-tier.md
 * US: US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-007
 *
 * These specs pin the contract that a Sovrium app can be authored in TypeScript
 * with ZERO npm: no `package.json`, no `node_modules`, no install step. The
 * types come out of the binary itself via `sovrium types`.
 *
 * WHY THIS TIER, AND NOWHERE ELSE. What these specs prevent is a
 * source-mode/binary-mode divergence, and this is the only tier that runs the
 * compiled artifact — `cli-command-parity.spec.ts` states the contract: "They
 * consume the binary built by CLI-PACKAGING-RUNTIME-001 (`bun run
 * build:binary`)." A spec for this placed in any other tier would test the
 * source tree, where the `lib.*.d.ts` corpus, the `Buffer` ambient declaration
 * and the types resolve off disk whether or not the binary embeds them.
 *
 * Two disciplines are load-bearing here and must not be "simplified" away:
 *
 *   1. NEVER invoke the CLI through `bun run`. Bun auto-installs a bare
 *      specifier from npm, so a `bun run` variant of these tests would go green
 *      having proven nothing about the shipped binary. Every command below is
 *      the absolute BINARY_PATH.
 *   2. The temp workspace lives under os.tmpdir(), NOT inside the repo, so no
 *      parent `node_modules/` and no parent `tsconfig.json` can be walked up to
 *      and silently satisfy a resolution the binary must satisfy on its own.
 */

const execFileAsync = promisify(execFile)

const PROJECT_ROOT = process.cwd()
const BINARY_PATH = join(PROJECT_ROOT, 'sovrium')
// TS 6 by explicit path. `tsc` on PATH is TypeScript 7, which rejects this
// repo's tsconfig outright — see the note at the top of docs/infrastructure/language/typescript.md.
const TSC_PATH = join(PROJECT_ROOT, 'node_modules', 'typescript', 'bin', 'tsc')

async function binaryRunnable(): Promise<boolean> {
  return requireExecutableBinary(BINARY_PATH)
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

/** Run TS 6 over a directory. Returns combined output plus the real exit code. */
async function typecheck(cwd: string): Promise<{ exitCode: number; output: string }> {
  return execFileAsync(process.execPath, [TSC_PATH, '--noEmit'], { cwd }).then(
    () => ({ exitCode: 0, output: '' }),
    (error: { code?: number; stdout?: string; stderr?: string }) => ({
      exitCode: error.code ?? 1,
      output: `${error.stdout ?? ''}${error.stderr ?? ''}`,
    })
  )
}

const VALID_APP_TS = `import type { AppConfig } from 'sovrium'

export default {
  name: 'zero-npm-app',
  description: 'authored with no package.json and no node_modules',
} satisfies AppConfig
`

// ---------------------------------------------------------------------------
// The config as it is WRITTEN (TYPES-007..009).
//
// A schema has two sides: the shape an author writes, and the shape the engine
// holds after decoding — defaults filled in, `trigger` folded into `triggers`.
// The binary validates the written side, the manual documents it, and
// `sovrium schema` emits it, so the declaration must describe it too.
// Otherwise a config the binary accepts fails in the editor.
//
// Each check is a criterion helper shared by its @spec and by its regression
// step. Named `expect*` so a criterion run through it is recognised as an
// assertion.
// ---------------------------------------------------------------------------

/** An automation with a single `trigger`. */
const SINGULAR_TRIGGER_TS = `import type { AutomationConfig } from 'sovrium'

export const notify = {
  name: 'notify',
  trigger: { type: 'form', form: 'waitlist' },
  actions: [{ name: 'mail', type: 'email', operator: 'send', props: { to: 'a@b.c', subject: 's', body: 'b' } }],
} satisfies AutomationConfig
`

/** The same automation with the list form. */
const PLURAL_TRIGGERS_TS = `import type { AutomationConfig } from 'sovrium'

export const notify = {
  name: 'notify',
  triggers: [{ type: 'form', form: 'waitlist' }],
  actions: [{ name: 'mail', type: 'email', operator: 'send', props: { to: 'a@b.c', subject: 's', body: 'b' } }],
} satisfies AutomationConfig
`

/**
 * An automation step that calls an action template by `$ref` and leaves out
 * `type`. The key has a default (`ref`) — the `$ref` already says what the step
 * is — so `sovrium validate` accepts the step as written here.
 */
const DEFAULTED_TYPE_TS = `import type { AutomationConfig } from 'sovrium'

export const onboard = {
  name: 'onboard',
  triggers: [{ type: 'cron', expression: '0 9 * * *' }],
  actions: [{ name: 'welcome', $ref: 'send-welcome' }],
} satisfies AutomationConfig
`

/** TYPES-007: `trigger` and `triggers` both type-check; a misspelling does not. */
async function expectBothTriggerFormsTypeCheck(dir: string): Promise<void> {
  // The automation with `trigger` (singular). The decoded side has only
  // `triggers`, so a declaration of that side would fail here with TS2561.
  await writeFile(join(dir, 'automation.ts'), SINGULAR_TRIGGER_TS)
  const singular = await typecheck(dir)
  expect(singular.output).toBe('')
  expect(singular.exitCode).toBe(0)

  // The list form type-checks too: both keys are legal.
  await writeFile(join(dir, 'automation.ts'), PLURAL_TRIGGERS_TS)
  const plural = await typecheck(dir)
  expect(plural.output).toBe('')
  expect(plural.exitCode).toBe(0)

  // The control that makes both clean runs mean anything: a misspelled
  // trigger key is still REJECTED. An open or `any`-shaped automation type
  // would pass the two runs above and this one too.
  await writeFile(join(dir, 'automation.ts'), SINGULAR_TRIGGER_TS.replace('trigger:', 'triggr:'))
  const typo = await typecheck(dir)
  expect(typo.exitCode).not.toBe(0)
  expect(typo.output).toContain('triggr')

  await rm(join(dir, 'automation.ts'), { force: true })
}

/** TYPES-008: a key with a default may be omitted; a misspelled key is refused. */
async function expectDefaultedKeysMayBeOmitted(dir: string): Promise<void> {
  // The step's `type` defaults to `ref`, so leaving it out is how the step is
  // meant to be written. The decoded side requires it, so a declaration of that
  // side would fail here with TS2322 ("Property 'type' is missing").
  await writeFile(join(dir, 'automation.ts'), DEFAULTED_TYPE_TS)
  const omitted = await typecheck(dir)
  expect(omitted.output).toBe('')
  expect(omitted.exitCode).toBe(0)

  // Control: the step is still a CLOSED shape. Loosening the action type to an
  // open record would pass the run above; it would not refuse this misspelling.
  await writeFile(join(dir, 'automation.ts'), DEFAULTED_TYPE_TS.replace('$ref:', '$reff:'))
  const typo = await typecheck(dir)
  expect(typo.exitCode).not.toBe(0)
  expect(typo.output).toContain('$reff')

  await rm(join(dir, 'automation.ts'), { force: true })
}

/** TYPES-009: `docs config` answers for the written key, and still refuses a made-up one. */
async function expectDocsConfigDescribesTrigger(dir: string): Promise<void> {
  const answer = await captureCliCommand(BINARY_PATH, ['docs', 'config', 'automations[].trigger'], {
    cwd: dir,
  })
  expect(answer.stdout).not.toContain('No config option')
  expect(answer.exitCode).toBe(0)
  expect(answer.stdout).toContain('# `automations[].trigger`')
  expect(answer.stdout).toContain('Documented in `sovrium docs')

  // Control: the lookup still refuses a key no config can hold, so the answer
  // above cannot come from a lookup that has stopped refusing anything.
  const refused = await captureCliCommand(BINARY_PATH, ['docs', 'config', 'automations[].triggr'], {
    cwd: dir,
  })
  expect(refused.exitCode).not.toBe(0)
  expect(`${refused.stdout}${refused.stderr}`).toContain('No config option')
}

/**
 * A whole app typed `satisfies AppConfig`, with two automations: one creating a
 * lead record from a form, one calling an action template by `$ref` with its
 * `type` left to its default. `STEP` is replaced by each run below.
 */
const APP_WITH_STEPS_TS = `import type { AppConfig } from 'sovrium'

export default {
  name: 'lead-intake',
  tables: [{ id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] }],
  automations: [
    {
      name: 'capture-lead',
      trigger: { type: 'form', form: 'contact' },
      actions: [STEP],
    },
    {
      name: 'nightly-digest',
      triggers: [{ type: 'cron', expression: '0 6 * * *' }],
      actions: [{ name: 'digest', $ref: 'send-digest' }],
    },
  ],
} satisfies AppConfig
`

const CREATE_LEAD_STEP = `{ name: 'save', type: 'record', operator: 'create', props: { table: 'leads', data: { email: '{{trigger.data.email}}' } } }`

/** TYPES-010: `AppConfig` checks automation steps as `AutomationConfig` does. */
async function expectAppConfigChecksSteps(dir: string): Promise<void> {
  // The step written correctly, beside a `$ref` step that omits its defaulted
  // `type`: both are how an author writes them, so both type-check clean.
  await writeFile(join(dir, 'app.ts'), APP_WITH_STEPS_TS.replace('STEP', CREATE_LEAD_STEP))
  const clean = await typecheck(dir)
  expect(clean.output).toBe('')
  expect(clean.exitCode).toBe(0)

  // A misspelled step `type`: refused, as it is under `satisfies AutomationConfig`.
  // A step union whose written side is erased to `unknown` would compile it.
  await writeFile(
    join(dir, 'app.ts'),
    APP_WITH_STEPS_TS.replace('STEP', CREATE_LEAD_STEP.replace("type: 'record'", "type: 'recrod'"))
  )
  const typeTypo = await typecheck(dir)
  expect(typeTypo.exitCode).not.toBe(0)
  expect(typeTypo.output).toContain('recrod')

  // A misspelled `operator` on a real type: refused too.
  await writeFile(
    join(dir, 'app.ts'),
    APP_WITH_STEPS_TS.replace(
      'STEP',
      CREATE_LEAD_STEP.replace("operator: 'create'", "operator: 'craete'")
    )
  )
  const operatorTypo = await typecheck(dir)
  expect(operatorTypo.exitCode).not.toBe(0)
  expect(operatorTypo.output).toContain('craete')

  await rm(join(dir, 'app.ts'), { force: true })
}

/**
 * A whole app with one `loop` step. `LOOP` is replaced by each run below: an
 * `each` loop, which walks a list and runs a nested step per item.
 */
const APP_WITH_LOOP_TS = `import type { AppConfig } from 'sovrium'

export default {
  name: 'loop-types',
  automations: [
    {
      name: 'each-item',
      triggers: [{ type: 'manual' }],
      actions: [LOOP],
    },
  ],
} satisfies AppConfig
`

const EACH_LOOP_STEP = `{ name: 'each', type: 'loop', operator: 'each', props: { items: '{{trigger.data.items}}', maxIterations: 50, actions: [{ name: 'now', type: 'date', operator: 'now', props: {} }] } }`

const REPEAT_LOOP_STEP = `{ name: 'thrice', type: 'loop', operator: 'repeat', props: { times: 3, maxTimes: 5, actions: [{ name: 'welcome', $ref: 'send-welcome' }] } }`

/** TYPES-011: a `loop` step type-checks with its own operator's props, and only those. */
async function expectLoopStepsTypeCheck(dir: string): Promise<void> {
  // The `each` loop: `items` and `maxIterations` belong to `each`. Omitting
  // `actions` from the union of the two operators' props would keep only the
  // keys they share, and refuse `items` with TS2353.
  await writeFile(join(dir, 'app.ts'), APP_WITH_LOOP_TS.replace('LOOP', EACH_LOOP_STEP))
  const each = await typecheck(dir)
  expect(each.output).toBe('')
  expect(each.exitCode).toBe(0)

  // The other operator: a `repeat` loop takes `times` and `maxTimes`, and its
  // nested `$ref` step leaves its defaulted `type` out.
  await writeFile(join(dir, 'app.ts'), APP_WITH_LOOP_TS.replace('LOOP', REPEAT_LOOP_STEP))
  const repeat = await typecheck(dir)
  expect(repeat.output).toBe('')
  expect(repeat.exitCode).toBe(0)

  // Control: the props are still a closed shape. An open record would pass both
  // runs above; it would not refuse this misspelling.
  await writeFile(
    join(dir, 'app.ts'),
    APP_WITH_LOOP_TS.replace('LOOP', EACH_LOOP_STEP.replace('items:', 'itemz:'))
  )
  const typo = await typecheck(dir)
  expect(typo.exitCode).not.toBe(0)
  expect(typo.output).toContain('itemz')

  // Control: `operator` still decides which props are legal. Props widened to
  // either operator's keys would accept `times` here.
  await writeFile(
    join(dir, 'app.ts'),
    APP_WITH_LOOP_TS.replace(
      'LOOP',
      REPEAT_LOOP_STEP.replace("operator: 'repeat'", "operator: 'each'")
    )
  )
  const crossed = await typecheck(dir)
  expect(crossed.exitCode).not.toBe(0)

  await rm(join(dir, 'app.ts'), { force: true })
}

test.describe('US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-007: TypeScript config authoring @packaging', () => {
  test(
    'CLI-PACKAGING-TYPES-001: `sovrium types` emits both the declaration and a tsconfig into an empty directory',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      // GIVEN: an empty directory — no package.json, no node_modules, no tsconfig.
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-001-'))
      try {
        // WHEN: `sovrium types` runs there.
        const { exitCode } = await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

        // THEN: it exits 0 and writes BOTH files. Emitting only the .d.ts is
        // not sufficient: without a tsconfig whose default glob pulls the
        // declaration into the program, `tsc` cannot resolve 'sovrium' at all
        // and every config fails with TS2307. TYPES-004 pins that dependency.
        expect(exitCode).toBe(0)
        expect(await exists(join(dir, 'sovrium.d.ts'))).toBe(true)
        expect(await exists(join(dir, 'tsconfig.json'))).toBe(true)

        // AND: the declaration carries the types an author actually imports,
        // scoped to the bare `sovrium` specifier.
        const declaration = await readFile(join(dir, 'sovrium.d.ts'), 'utf8')
        expect(declaration).toContain("declare module 'sovrium'")
        expect(declaration).toContain('AppConfig')
        expect(declaration).toContain('CodeContext')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-002: the generated declaration exports types only — never a value',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      // GIVEN: a generated declaration.
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-002-'))
      try {
        await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

        // WHEN/THEN: it declares no runtime value.
        //
        // This is the single most important property of the emitted file. A
        // declaration exporting both `AppConfig` and a `defineConfig` helper
        // type-checks clean (tsc exit 0) and then fails at boot (binary exit 1),
        // because the binary leaves bare-package specifiers unresolved while `import
        // type` is erased before it ever looks. That is a type-checks-then-dies trap,
        // strictly worse than a plain failure because it defers the error to runtime.
        //
        // Keeping values out makes a value import unreachable BY CONSTRUCTION:
        // it fails type-check for the ordinary reason that no such export
        // exists. TYPES-005 asserts that failure from the author's side.
        const declaration = await readFile(join(dir, 'sovrium.d.ts'), 'utf8')
        expect(declaration).not.toMatch(/export\s+declare\s+(const|function|var|let|class)\b/)
        expect(declaration).not.toMatch(/export\s+(const|function|var|let|class)\b/)
        expect(declaration).not.toContain('defineConfig')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-003: a generated workspace type-checks clean AND catches a misspelled property',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-003-'))
      try {
        await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

        // GIVEN: a valid config authored against the generated declaration.
        await writeFile(join(dir, 'app.ts'), VALID_APP_TS)

        // WHEN/THEN: tsc is clean.
        const clean = await typecheck(dir)
        expect(clean.output).toBe('')
        expect(clean.exitCode).toBe(0)

        // AND — the half that makes the assertion above mean anything — a
        // misspelled property is REJECTED. "tsc exits 0" is satisfied just as
        // well by a declaration that declares nothing useful, so a clean run
        // alone would let an empty or `any`-shaped emit pass this spec.
        await writeFile(join(dir, 'app.ts'), VALID_APP_TS.replace('description:', 'descriptionn:'))
        const typo = await typecheck(dir)
        expect(typo.exitCode).not.toBe(0)
        expect(typo.output).toContain('descriptionn')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-006: the documented `context.actions` call compiles under the tsconfig the same command emits',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-006-'))
      try {
        await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

        // GIVEN: the exact call the published docs give for a code action.
        //
        // The two halves of one command's output have to agree: the tsconfig this SAME
        // command writes sets `noUncheckedIndexedAccess: true`, so an `actions` typed
        // as an open index signature would gain `| undefined` at every hop and fail
        // the documented call with TS18048 + TS2722.
        await writeFile(
          join(dir, 'probe.ts'),
          [
            "import type { CodeContext } from 'sovrium'",
            '',
            'export const body = String(async function execute(context: CodeContext) {',
            "  return await context.actions.http.request({ url: 'https://x', method: 'POST' })",
            '})',
            '',
            '// All-optional props: a no-arg call must stay legal.',
            'export const noArg = String(async function execute(context: CodeContext) {',
            '  return await context.actions.date.now()',
            '})',
            '',
            '// `ref` is a reserved METHOD on `actions`, not a family.',
            'export const viaRef = String(async function execute(context: CodeContext) {',
            "  return await context.actions.ref('tpl', { a: 1 })",
            '})',
            '',
          ].join('\n')
        )

        // WHEN/THEN: tsc is clean.
        const clean = await typecheck(dir)
        expect(clean.output).toBe('')
        expect(clean.exitCode).toBe(0)

        // AND — the half that stops an open signature satisfying this spec — a
        // misspelled OPERATOR is rejected. An index signature accepts every name,
        // so a clean run alone would pass just as well against the shape this
        // test exists to prevent.
        await writeFile(
          join(dir, 'probe.ts'),
          [
            "import type { CodeContext } from 'sovrium'",
            'export const body = String(async function execute(context: CodeContext) {',
            '  return await context.actions.record.lst({})',
            '})',
            '',
          ].join('\n')
        )
        const typo = await typecheck(dir)
        expect(typo.exitCode).not.toBe(0)
        expect(typo.output).toContain('lst')

        // AND a misspelled PROP on a real operator is rejected too — the props
        // are per-operator, not `Record<string, unknown>`.
        await writeFile(
          join(dir, 'probe.ts'),
          [
            "import type { CodeContext } from 'sovrium'",
            'export const body = String(async function execute(context: CodeContext) {',
            "  return await context.actions.http.request({ urls: 'https://x', method: 'POST' })",
            '})',
            '',
          ].join('\n')
        )
        const badProp = await typecheck(dir)
        expect(badProp.exitCode).not.toBe(0)
        expect(badProp.output).toContain('urls')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-004: `sovrium validate app.ts` exits 0 with no package.json and no node_modules',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-004-'))
      try {
        await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })
        await writeFile(join(dir, 'app.ts'), VALID_APP_TS)

        // GIVEN: the workspace has no npm surface whatsoever.
        expect(await exists(join(dir, 'package.json'))).toBe(false)
        expect(await exists(join(dir, 'node_modules'))).toBe(false)

        // WHEN/THEN: the binary loads and validates the config anyway. It can,
        // because `import type` is erased at transpile time — the binary never
        // attempts to resolve 'sovrium', so its inability to resolve bare
        // specifiers is simply not on the path.
        const { exitCode, stderr } = await captureCliCommand(BINARY_PATH, ['validate', 'app.ts'], {
          cwd: dir,
        })
        expect(stderr).not.toContain('Cannot find package')
        expect(exitCode).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-005: a VALUE import from `sovrium` fails at type-check, not at boot',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-005-'))
      try {
        await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

        // GIVEN: a config that imports a VALUE rather than a type — a `defineConfig`
        // helper, as other tools offer.
        await writeFile(
          join(dir, 'app.ts'),
          `import { defineConfig } from 'sovrium'\n\nexport default defineConfig({ name: 'v' })\n`
        )

        // WHEN/THEN: the author is stopped in their editor, by an ordinary
        // "no such export" error, before anything is ever run. This is the
        // author-facing consequence of TYPES-002 and the reason that property
        // is worth enforcing: the alternative is a config that type-checks,
        // ships, and only then refuses to boot.
        const result = await typecheck(dir)
        expect(result.exitCode).not.toBe(0)
        expect(result.output).toContain('defineConfig')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-007: an automation type-checks with `trigger` and with `triggers` alike',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-007-'))
      try {
        // GIVEN: freshly written types, in a directory with nothing else in it.
        await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

        // WHEN: an automation is written with `trigger`, then with `triggers`, then
        // with the key misspelled.
        // THEN: the first two type-check clean; the misspelling is refused.
        await expectBothTriggerFormsTypeCheck(dir)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-008: an automation step that omits a key with a default type-checks clean',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-008-'))
      try {
        // GIVEN: freshly written types.
        await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

        // WHEN: a step calls an action template by `$ref` and leaves out
        // `type`, which defaults to `ref`.
        // THEN: tsc reports nothing — and a misspelled step key is still refused.
        await expectDefaultedKeysMayBeOmitted(dir)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-009: `sovrium docs config` describes `automations[].trigger`',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-009-'))
      try {
        // GIVEN: the option the automations article lists beside `triggers`.
        // WHEN: the reader looks it up by the path they write it at.
        // THEN: the binary answers with the option — not "No config option" —
        // and still refuses a key that does not exist.
        await expectDocsConfigDescribesTrigger(dir)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-010: a config typed `satisfies AppConfig` refuses a misspelled automation step type or operator, and type-checks the same step written correctly',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-010-'))
      try {
        // GIVEN: freshly written types, in a directory with nothing else in it.
        await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

        // WHEN: a whole app is typed `satisfies AppConfig`, its lead-capture
        // step written correctly, then with its `type` misspelled, then with
        // its `operator` misspelled.
        // THEN: the first type-checks clean; both misspellings are refused.
        await expectAppConfigChecksSteps(dir)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-TYPES-011: a `loop` step type-checks with the props of its own operator, and refuses a misspelt key or the props of the other operator',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-011-'))
      try {
        // GIVEN: freshly written types, in a directory with nothing else in it.
        await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

        // WHEN: a whole app typed `satisfies AppConfig` holds an `each` loop
        // over `items`, then a `repeat` loop over `times`, then the `each` loop
        // with `items` misspelt, then `repeat`'s props under `operator: 'each'`.
        // THEN: the first two type-check clean; the last two are refused.
        await expectLoopStepsTypeCheck(dir)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // @regression — the zero-npm authoring workflow, end to end, in ONE workspace.
  //
  // Unlike the @spec tests above, which each build a throwaway directory to
  // isolate a single property, this walks the sequence an author actually
  // performs: generate the types once, author a config against them, watch the
  // editor reject a typo, watch it reject a value import, and confirm the
  // binary validates the surviving config — all in the SAME directory, with no
  // package.json and no node_modules at any point.
  //
  // Sharing one workspace is the point, not an economy: TYPES-004's "the binary
  // validates it" is only interesting for the exact file TYPES-003 type-checked,
  // and a fresh directory per step would let the two drift apart.
  // ==========================================================================
  test(
    'CLI-PACKAGING-TYPES-REGRESSION: an author gets types out of the binary, is caught by tsc on both mistakes, and ships a config the binary validates — with zero npm',
    { tag: ['@regression', '@domain:packaging'] },
    async () => {
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      test.setTimeout(180_000)

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-regression-'))
      try {
        await test.step('CLI-PACKAGING-TYPES-001: `sovrium types` emits both the declaration and a tsconfig into an empty directory', async () => {
          const { exitCode } = await captureCliCommand(BINARY_PATH, ['types'], { cwd: dir })

          // BOTH files. Without a tsconfig whose default glob pulls the
          // declaration into the program, tsc cannot resolve 'sovrium' at all.
          expect(exitCode).toBe(0)
          expect(await exists(join(dir, 'sovrium.d.ts'))).toBe(true)
          expect(await exists(join(dir, 'tsconfig.json'))).toBe(true)

          const declaration = await readFile(join(dir, 'sovrium.d.ts'), 'utf8')
          expect(declaration).toContain("declare module 'sovrium'")
          expect(declaration).toContain('AppConfig')
          expect(declaration).toContain('CodeContext')
        })

        await test.step('CLI-PACKAGING-TYPES-002: the generated declaration exports types only — never a value', async () => {
          // The load-bearing property: a declaration exporting a `defineConfig` helper
          // type-checks clean and then fails at boot, because the binary leaves
          // bare-package specifiers unresolved while `import type` is erased before it
          // ever looks. Keeping values out makes a value import unreachable BY
          // CONSTRUCTION.
          const declaration = await readFile(join(dir, 'sovrium.d.ts'), 'utf8')
          expect(declaration).not.toMatch(/export\s+declare\s+(const|function|var|let|class)\b/)
          expect(declaration).not.toMatch(/export\s+(const|function|var|let|class)\b/)
          expect(declaration).not.toContain('defineConfig')
        })

        await test.step('CLI-PACKAGING-TYPES-003: a generated workspace type-checks clean AND catches a misspelled property', async () => {
          await writeFile(join(dir, 'app.ts'), VALID_APP_TS)

          const clean = await typecheck(dir)
          expect(clean.output).toBe('')
          expect(clean.exitCode).toBe(0)

          // The half that makes the clean run mean anything: "tsc exits 0" is
          // satisfied just as well by a declaration that declares nothing
          // useful, so the typo must be REJECTED.
          await writeFile(
            join(dir, 'app.ts'),
            VALID_APP_TS.replace('description:', 'descriptionn:')
          )
          const typo = await typecheck(dir)
          expect(typo.exitCode).not.toBe(0)
          expect(typo.output).toContain('descriptionn')
        })

        await test.step('CLI-PACKAGING-TYPES-006: the documented `context.actions` call compiles under the tsconfig the same command emits', async () => {
          // The step above deliberately left a typo in app.ts. tsc walks the
          // WHOLE directory under the glob this same command emitted, so that
          // sibling would fail every check below for the wrong reason. Restore
          // it first — the probe must be the only thing under test.
          await writeFile(join(dir, 'app.ts'), VALID_APP_TS)

          // The exact call the published docs give for a code action. The emitted
          // tsconfig sets `noUncheckedIndexedAccess: true`, so an `actions` typed as an
          // open index signature would fail it with TS18048 + TS2722.
          await writeFile(
            join(dir, 'probe.ts'),
            [
              "import type { CodeContext } from 'sovrium'",
              '',
              'export const body = String(async function execute(context: CodeContext) {',
              "  return await context.actions.http.request({ url: 'https://x', method: 'POST' })",
              '})',
              '',
              '// All-optional props: a no-arg call must stay legal.',
              'export const noArg = String(async function execute(context: CodeContext) {',
              '  return await context.actions.date.now()',
              '})',
              '',
              '// `ref` is a reserved METHOD on `actions`, not a family.',
              'export const viaRef = String(async function execute(context: CodeContext) {',
              "  return await context.actions.ref('tpl', { a: 1 })",
              '})',
              '',
            ].join('\n')
          )

          const clean = await typecheck(dir)
          expect(clean.output).toBe('')
          expect(clean.exitCode).toBe(0)

          // The half that stops an open signature satisfying this step: an
          // index signature accepts every name, so a misspelled OPERATOR must
          // be REJECTED for the clean run above to mean anything.
          await writeFile(
            join(dir, 'probe.ts'),
            [
              "import type { CodeContext } from 'sovrium'",
              'export const body = String(async function execute(context: CodeContext) {',
              '  return await context.actions.record.lst({})',
              '})',
              '',
            ].join('\n')
          )
          const typoOperator = await typecheck(dir)
          expect(typoOperator.exitCode).not.toBe(0)
          expect(typoOperator.output).toContain('lst')

          // AND a misspelled PROP on a real operator — the props are
          // per-operator, not `Record<string, unknown>`.
          await writeFile(
            join(dir, 'probe.ts'),
            [
              "import type { CodeContext } from 'sovrium'",
              'export const body = String(async function execute(context: CodeContext) {',
              "  return await context.actions.http.request({ urls: 'https://x', method: 'POST' })",
              '})',
              '',
            ].join('\n')
          )
          const badProp = await typecheck(dir)
          expect(badProp.exitCode).not.toBe(0)
          expect(badProp.output).toContain('urls')

          // Leave the workspace holding only the valid config, so the later
          // steps can only fail on what they themselves write.
          await rm(join(dir, 'probe.ts'), { force: true })
        })

        // app.ts holds VALID_APP_TS here (restored by the TYPES-006 step), and
        // each helper writes and removes its own sibling under tsc's glob.
        await test.step('CLI-PACKAGING-TYPES-007: an automation type-checks with `trigger` and with `triggers` alike', () =>
          expectBothTriggerFormsTypeCheck(dir))

        await test.step('CLI-PACKAGING-TYPES-008: an automation step that omits a key with a default type-checks clean', () =>
          expectDefaultedKeysMayBeOmitted(dir))

        await test.step('CLI-PACKAGING-TYPES-009: `sovrium docs config` describes `automations[].trigger`', () =>
          expectDocsConfigDescribesTrigger(dir))

        // Overwrites app.ts and removes it when done; TYPES-005 and TYPES-004
        // below each write their own.
        await test.step('CLI-PACKAGING-TYPES-010: a config typed `satisfies AppConfig` refuses a misspelled automation step type or operator', () =>
          expectAppConfigChecksSteps(dir))

        // Writes app.ts and removes it when done, like TYPES-010 above.
        await test.step('CLI-PACKAGING-TYPES-011: a `loop` step type-checks with the props of its own operator, and refuses a misspelt key or the props of the other operator', () =>
          expectLoopStepsTypeCheck(dir))

        await test.step('CLI-PACKAGING-TYPES-005: a VALUE import from `sovrium` fails at type-check, not at boot', async () => {
          // The author reaches for a `defineConfig` helper, as other tools offer.
          await writeFile(
            join(dir, 'app.ts'),
            `import { defineConfig } from 'sovrium'\n\nexport default defineConfig({ name: 'v' })\n`
          )

          // Stopped in the editor by an ordinary "no such export", before
          // anything is run — the author-facing consequence of TYPES-002.
          const result = await typecheck(dir)
          expect(result.exitCode).not.toBe(0)
          expect(result.output).toContain('defineConfig')
        })

        await test.step('CLI-PACKAGING-TYPES-004: `sovrium validate app.ts` exits 0 with no package.json and no node_modules', async () => {
          // The author corrects course to the type-only form and ships it.
          await writeFile(join(dir, 'app.ts'), VALID_APP_TS)
          const corrected = await typecheck(dir)
          expect(corrected.exitCode).toBe(0)

          // The workspace still has no npm surface whatsoever — nothing above
          // created one, which is the whole claim of this story.
          expect(await exists(join(dir, 'package.json'))).toBe(false)
          expect(await exists(join(dir, 'node_modules'))).toBe(false)

          const { exitCode, stderr } = await captureCliCommand(
            BINARY_PATH,
            ['validate', 'app.ts'],
            { cwd: dir }
          )
          expect(stderr).not.toContain('Cannot find package')
          expect(exitCode).toBe(0)
        })
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )
})
