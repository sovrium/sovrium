/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { TEST_ENCRYPTION_KEY } from '@/specs/fixtures/cli'
import { TEST_SERVER_BIND_HOST } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for the Config Contract (one validation process)
 *
 * Source: docs/user-stories/as-developer/cli/config-contract.md
 *
 * The contract under test:
 *
 *   `sovrium validate` and `sovrium start` run the same validation. If
 *   `validate` passes, `start` will not reject your config. If `validate`
 *   fails, `start` would have rejected it too.
 *
 * `sovrium build` reads the same config and is held to the same verdict.
 *
 * "The same validation" is meant literally: the last three reject rows name a
 * field that does not exist, or a view type the config never gives anything to
 * build, and all three commands run the field-reference sweeps that catch them.
 *
 * WHY A TABLE. Asserting the contract one example at a time would let the next
 * divergence be found by a user rather than by CI. One table of configs is run
 * through all three commands and each command is compared against the SAME
 * declared verdict — so a command that drifts fails loudly, and the fixture that
 * drifted is named in the diff.
 *
 * Deliberately NOT written as "whatever validate says, start must agree": that
 * shape is self-referential and passes vacuously if validate ever accepts (or
 * rejects) everything. The declared verdict is the third party both are measured
 * against.
 */

/** How long a boot may take before the outcome is called inconclusive. */
const BOOT_BUDGET_MS = 90_000

/** How long a non-booting command may take before it is called inconclusive. */
const COMMAND_BUDGET_MS = 120_000

/**
 * `accept` / `reject` are the contract verdicts. `inconclusive` exists so a
 * timeout can never masquerade as a refusal — a slow boot and a rejected config
 * both produce "no server", and conflating them would make the reject rows pass
 * for the wrong reason.
 */
type Verdict = 'accept' | 'reject'
type Observed = Verdict | 'inconclusive'

interface ContractFixture {
  readonly label: string
  readonly verdict: Verdict
  readonly config: Record<string, unknown>
}

/**
 * The one automation body shared by the two trigger fixtures.
 *
 * Held constant on purpose: the trigger rows differ by a single key (`label` vs
 * `roles`), so a rejection is attributable to that key and nothing else.
 */
const noopAutomationActions = [
  {
    name: 'noop',
    type: 'code',
    operator: 'runTypescript',
    props: { code: 'async function execute() { return {} }' },
  },
]

/**
 * THE CONTRACT.
 *
 * Every row states what Sovrium — as a whole — considers this config to be. The
 * three commands are then each measured against that column.
 */
const CONTRACT_FIXTURES: readonly ContractFixture[] = [
  {
    // The all-agree control. Without a row every command already accepts, an
    // "everything rejects" table would pass against a command that rejects
    // everything.
    label: 'minimal',
    verdict: 'accept',
    config: { name: 'minimal-app' },
  },
  {
    // A retired spelling of `[{ type: 'emailAndPassword' }]`: the bare string is
    // an undeclared value like any other, and all three commands must agree on the
    // refusal.
    label: 'retired auth strategy shorthand',
    verdict: 'reject',
    config: { name: 'legacy-auth-app', auth: { strategies: ['emailPassword'] } },
  },
  {
    // The same retirement at component level: `navigation-menu` declares
    // `navItems`, never `children`. It is refused rather than ignored: an exit
    // code cannot tell a link that was honoured from one that was dropped.
    label: 'retired navigation-menu children shorthand',
    verdict: 'reject',
    config: {
      name: 'nav-children-app',
      pages: [
        {
          path: '/',
          name: 'Home',
          components: [
            {
              type: 'navigation-menu',
              children: [{ type: 'link', content: 'Docs', props: { href: '/docs' } }],
            },
          ],
        },
      ],
    },
  },
  {
    // A third retirement, failing by a different code path: `size` is a DECLARED
    // key holding an undeclared VALUE, where the two rows above are an undeclared
    // value and an undeclared key. Kept so the table exercises all three.
    // `props.className: 'btn-icon'` is the spelling that works.
    label: 'retired button size icon shorthand',
    verdict: 'reject',
    config: {
      name: 'btn-icon-app',
      pages: [
        { path: '/', name: 'Home', components: [{ type: 'button', size: 'icon', content: 'x' }] },
      ],
    },
  },
  {
    // The strictness half. `text` declares `element`, never `tag`. Sovrium
    // promises never to ignore what you wrote, and this row holds boot to it.
    label: 'unknown component property',
    verdict: 'reject',
    config: {
      name: 'unknown-prop-app',
      pages: [
        { path: '/', name: 'Home', components: [{ type: 'text', content: 'Hi', tag: 'h1' }] },
      ],
    },
  },
  {
    // Positive control for the row below — identical but for the trigger key.
    label: 'known trigger property',
    verdict: 'accept',
    config: {
      name: 'known-trigger-app',
      automations: [
        {
          name: 'notify-owner',
          trigger: { type: 'manual', label: 'Notify' },
          actions: noopAutomationActions,
        },
      ],
    },
  },
  {
    // `requiredRole` is the property; `roles` is not one. All three catch it
    // structurally, off the AST.
    label: 'unknown trigger property',
    verdict: 'reject',
    config: {
      name: 'unknown-trigger-app',
      automations: [
        {
          name: 'notify-owner',
          trigger: { type: 'manual', roles: ['admin'] },
          actions: noopAutomationActions,
        },
      ],
    },
  },
  {
    // Positive control for the three rows below, and load-bearing: they are the
    // only table rows in the table, so without one that must be ACCEPTED a
    // command that refused every table outright would satisfy all three.
    // Every field-naming key they get wrong, this row gets right.
    label: 'table field references fully declared',
    verdict: 'accept',
    config: {
      name: 'views-ok-app',
      tables: [
        {
          id: 1,
          name: 'tasks',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' },
            { id: 2, name: 'stage', type: 'single-line-text' },
            { id: 3, name: 'due_on', type: 'date' },
          ],
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        },
      ],
      pages: [
        {
          path: '/',
          name: 'Home',
          components: [
            {
              type: 'table',
              dataSource: { table: 'tasks' },
              columns: [{ field: 'title', label: 'Title' }],
              rowColorField: 'stage',
            },
          ],
        },
      ],
    },
  },
  {
    // A table component carrying a view-type switcher. A board and a calendar are
    // their own components; a config listing `views` on a grid is refused, with a
    // message naming the replacement, rather than booting a grid that silently
    // drops the board it was asked for.
    label: 'table component carrying the removed views switcher',
    verdict: 'reject',
    config: {
      name: 'kanban-unbuilt-app',
      tables: [
        {
          id: 1,
          name: 'tasks',
          fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        },
      ],
      pages: [
        {
          path: '/',
          name: 'Home',
          components: [
            {
              type: 'table',
              dataSource: { table: 'tasks' },
              views: ['grid', 'kanban'],
            },
          ],
        },
      ],
    },
  },
  {
    // A field-NAME typo rather than a missing key. `rowColorField: 'stattus'`
    // paints nothing, in exactly the way a correctly-configured grid paints
    // nothing for a value whose option declares no colour — so at runtime the
    // typo and the deliberate opt-out are indistinguishable.
    label: 'rowColorField naming an absent field',
    verdict: 'reject',
    config: {
      name: 'rowcolor-typo-app',
      tables: [
        {
          id: 1,
          name: 'tasks',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' },
            { id: 2, name: 'status', type: 'single-line-text' },
          ],
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        },
      ],
      pages: [
        {
          path: '/',
          name: 'Home',
          components: [
            {
              type: 'table',
              dataSource: { table: 'tasks' },
              rowColorField: 'stattus',
            },
          ],
        },
      ],
    },
  },
  {
    // The same typo on a component the table's own validator does not
    // cover, so the row exercises the second sweep rather than a second case of
    // the first: a standalone kanban's `colorField`.
    label: 'component field reference naming an absent field',
    verdict: 'reject',
    config: {
      name: 'kanban-colorfield-typo-app',
      tables: [
        {
          id: 1,
          name: 'tasks',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' },
            { id: 2, name: 'stage', type: 'single-line-text' },
          ],
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        },
      ],
      pages: [
        {
          path: '/',
          name: 'Home',
          components: [
            {
              type: 'kanban',
              dataSource: { table: 'tasks' },
              kanbanGroupBy: { field: 'stage' },
              colorField: 'staeg',
            },
          ],
        },
      ],
    },
  },
  {
    // The direction that matters most: a config `start` refuses must not pass
    // `validate` or `build`. `movements` declares two relationships back to
    // `warehouses`, so the foreign key the count must traverse is not inferable.
    label: 'ambiguous rollup foreign key',
    verdict: 'reject',
    config: {
      // The app name must NOT contain "ambiguous". `validate` prints `Valid
      // configuration: <name>` on success, so an app named `ambiguous-rollup-app`
      // would satisfy `toContain('ambiguous')` even if the config were WRONGLY
      // accepted. The word must be reachable only from the error.
      name: 'warehouse-rollup-app',
      tables: [
        {
          id: 1,
          name: 'warehouses',
          fields: [
            { id: 1, name: 'label', type: 'single-line-text' },
            {
              id: 2,
              name: 'movements',
              type: 'relationship',
              relatedTable: 'movements',
              relationType: 'one-to-many',
            },
            { id: 3, name: 'movement_count', type: 'count', relationshipField: 'movements' },
          ],
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        },
        {
          id: 2,
          name: 'movements',
          fields: [
            {
              id: 1,
              name: 'origin',
              type: 'relationship',
              relatedTable: 'warehouses',
              relationType: 'many-to-one',
            },
            {
              id: 2,
              name: 'destination',
              type: 'relationship',
              relatedTable: 'warehouses',
              relationType: 'many-to-one',
            },
          ],
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        },
      ],
    },
  },
]

/**
 * THE BOOT-GATE TABLE — the same contract, over the checks that follow the
 * decode.
 *
 * WHAT MAKES A ROW BELONG HERE, stated as a rule rather than a list, because the
 * point is to keep holding as gates are added: a config whose validity is decided
 * by a check that runs after `decodeAppConfigObject`. Adding a row is the whole
 * cost of covering the next such gate.
 *
 * WHAT DELIBERATELY DOES NOT BELONG HERE. `sovrium start` also refuses configs
 * for reasons that are not about the config: a `required` env var unset in this
 * shell, an unreachable Ollama, malformed `SENTRY_DSN`, an inaccessible S3
 * bucket. Those verdicts are a function of the machine, not the file, so a
 * `validate` that reproduced them would report a different answer on a laptop
 * than in production — which is the opposite of a deploy gate. The contract this
 * table asserts is the config half: **a config `validate` accepts is a config
 * `start` will not REFUSE**. It is not, and cannot be, "the server will
 * definitely come up".
 *
 * Every row is decided by the code-action TypeScript validator
 * (`src/infrastructure/automations/typescript-validator/`). The four rows
 * exercise its three distinct refusal paths plus the control.
 */
const BOOT_GATE_FIXTURES: readonly ContractFixture[] = [
  {
    // The control, and load-bearing: every other row here contains a code
    // action, so without one that must be ACCEPTED a `validate` that refused
    // every config carrying a code action would satisfy all three reject rows.
    // This body uses only globals the sandbox actually grants.
    label: 'code action using only sandbox globals',
    verdict: 'accept',
    config: {
      name: 'sandbox-ok-app',
      automations: [
        {
          name: 'compute',
          trigger: { type: 'manual' },
          actions: [
            {
              name: 'noop',
              type: 'code',
              operator: 'runTypescript',
              props: {
                code: 'async function execute() { const n = Math.max(1, 2); return { n } }',
              },
            },
          ],
        },
      ],
    },
  },
  {
    // An identifier the sandbox does not hold. `process` is absent from the
    // sandbox, so the action could never run — but `process` resolves in nobody's
    // editor check either, and the refusal comes from a compiler the operator
    // cannot see: `TSValidationError: Cannot find name 'process'`.
    //
    // The identifier matters. `fetch`, `crypto`, `window` and `document` all
    // COMPILE — `lib.dom.d.ts` is in the validator's embedded corpus — so a
    // fixture built on any of those would assert nothing. The refused set is
    // exactly the identifiers absent from TypeScript's default lib: `process`,
    // `require`, `module`, `__dirname`, `Bun`.
    label: 'code action referencing an identifier the sandbox does not provide',
    verdict: 'reject',
    config: {
      name: 'sandbox-escape-app',
      automations: [
        {
          name: 'read-env',
          trigger: { type: 'manual' },
          actions: [
            {
              name: 'noop',
              type: 'code',
              operator: 'runTypescript',
              props: { code: 'async function execute() { return { home: process.env.HOME } }' },
            },
          ],
        },
      ],
    },
  },
  {
    // A second refusal path through the same gate: an ordinary type error, with
    // no sandbox question involved. Without this row the table would be
    // satisfiable by a denylist of five identifier names rather than by running
    // the type-checker, and the next author to ship a real type error would
    // still find out at boot.
    label: 'code action whose body does not type-check',
    verdict: 'reject',
    config: {
      name: 'type-error-app',
      automations: [
        {
          name: 'miscount',
          trigger: { type: 'manual' },
          actions: [
            {
              name: 'noop',
              type: 'code',
              operator: 'runTypescript',
              props: {
                code: 'async function execute() { const n: number = "not a number"; return { n } }',
              },
            },
          ],
        },
      ],
    },
  },
  {
    // The third path, which is not a tsc diagnostic at all but the validator's
    // own signature check — so the table exercises the gate rather than one
    // mechanism inside it.
    label: 'code action whose execute() mis-annotates its context parameter',
    verdict: 'reject',
    config: {
      name: 'bad-signature-app',
      automations: [
        {
          name: 'mistyped',
          trigger: { type: 'manual' },
          actions: [
            {
              name: 'noop',
              type: 'code',
              operator: 'runTypescript',
              props: { code: 'function execute(payload: number) { return { payload } }' },
            },
          ],
        },
      ],
    },
  },
]

/** The contract column, keyed by fixture label — the expected result of each test. */
const contractVerdicts = (
  table: readonly ContractFixture[] = CONTRACT_FIXTURES
): Record<string, Verdict> =>
  Object.fromEntries(table.map((fixture) => [fixture.label, fixture.verdict]))

/**
 * Vacuity guard: the table must be able to tell the two verdicts apart.
 *
 * If a future edit leaves only `accept` rows, every test here would pass against
 * a command that accepts anything — including one with no validation at all.
 * Asserting the table's own shape makes that edit fail instead of silently
 * hollowing out the suite.
 */
const expectTableDiscriminates = (table: readonly ContractFixture[] = CONTRACT_FIXTURES): void => {
  const verdicts = [...new Set(table.map((fixture) => fixture.verdict))].sort()
  expect(verdicts).toEqual(['accept', 'reject'])
}

/**
 * The identifier each boot-gate refusal must NAME, by fixture label.
 *
 * A `reject` verdict alone would be satisfied by a `validate` that refused every
 * config carrying a code action — including one that never ran the type-checker
 * and simply declared code actions unsupported. Each token below is reachable
 * only from the message that gate produces for that specific defect, so the row
 * cannot pass on a refusal that happened for another reason.
 */
const BOOT_GATE_REFUSAL_TOKENS: Readonly<Record<string, string>> = {
  'code action referencing an identifier the sandbox does not provide':
    "Cannot find name 'process'",
  'code action whose body does not type-check': 'not assignable',
  'code action whose execute() mis-annotates its context parameter': 'CodeContext',
}

const expectBootGateRefusalsAreAttributed = (outputs: Readonly<Record<string, string>>): void => {
  for (const [label, token] of Object.entries(BOOT_GATE_REFUSAL_TOKENS)) {
    expect(outputs[label] ?? '').toContain(token)
  }
}

/**
 * The identifier each field-reference row's refusal must NAME, by fixture label.
 *
 * A verdict alone cannot say WHY. Without this, the three field-reference rows
 * would pass on any refusal at all — including one caused by something else in
 * the fixture — which is how a table row quietly stops testing what it is named
 * after. Each token below appears only in that sweep's own message.
 */
const FIELD_REFERENCE_REFUSAL_TOKENS: Readonly<Record<string, string>> = {
  // The removal message names the replacement components, which no other
  // fixture's refusal mentions.
  'table component carrying the removed views switcher': 'calendar',
  'rowColorField naming an absent field': 'stattus',
  'component field reference naming an absent field': 'staeg',
}

const expectFieldReferenceRefusalsAreAttributed = (
  outputs: Readonly<Record<string, string>>
): void => {
  for (const [label, token] of Object.entries(FIELD_REFERENCE_REFUSAL_TOKENS)) {
    expect(outputs[label] ?? '').toContain(token)
  }
}

interface MaterializedFixture extends ContractFixture {
  /** Absolute path to this fixture written as `app.json`. */
  readonly configPath: string
  /** Private working directory — cwd, lock dir and build output all live here. */
  readonly workDir: string
}

/**
 * Write every fixture into its own temp directory.
 *
 * One directory per fixture is load-bearing, not tidiness: `sovrium start`
 * creates `./.sovrium/database.db` relative to cwd and takes a lock, and
 * `sovrium build` writes an output tree. Sharing a directory would let one
 * fixture's leftovers decide the next fixture's verdict.
 */
const materializeFixtures = async (
  table: readonly ContractFixture[] = CONTRACT_FIXTURES
): Promise<{
  readonly fixtures: readonly MaterializedFixture[]
  readonly cleanup: () => Promise<void>
}> => {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-config-contract-'))
  const fixtures: MaterializedFixture[] = []

  for (const fixture of table) {
    const workDir = join(root, fixture.label.replace(/[^a-z0-9]+/gi, '-'))
    await mkdir(workDir, { recursive: true })
    const configPath = join(workDir, 'app.json')
    await writeFile(configPath, JSON.stringify(fixture.config, null, 2), 'utf-8')
    fixtures.push({ ...fixture, configPath, workDir })
  }

  return {
    fixtures,
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

interface CommandResult {
  readonly verdict: Observed
  readonly output: string
}

/** Run a CLI subcommand to completion and read its verdict off the exit code. */
const runToCompletion = (
  args: readonly string[],
  workDir: string,
  env: Record<string, string> = {}
): Promise<CommandResult> =>
  new Promise((resolve) => {
    const child = spawn(...sovriumArgv([...args]), {
      cwd: workDir,
      env: { ...process.env, SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY, ...env },
      stdio: 'pipe',
    })

    const chunks: string[] = []
    let settled = false
    const settle = (verdict: Observed) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ verdict, output: chunks.join('') })
    }

    child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
    child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))
    child.on('exit', (code, signal) => {
      // A signal death is NOT a verdict. The child was killed from outside — OOM
      // under parallel load, a runner reaping, our own budget timer — and it never
      // got to say anything about the config. Reporting that as `reject` claims "the
      // CLI refused this config", which it never said. Stay inconclusive and say
      // why.
      if (signal !== null) {
        chunks.push(`\n[harness] child killed by signal ${signal} — verdict inconclusive\n`)
        settle('inconclusive')
        return
      }
      settle(code === 0 ? 'accept' : 'reject')
    })
    child.on('error', () => settle('inconclusive'))

    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      settle('inconclusive')
    }, COMMAND_BUDGET_MS)
  })

const runValidate = (fixture: MaterializedFixture): Promise<CommandResult> =>
  runToCompletion(['validate', fixture.configPath], fixture.workDir)

const runBuild = (fixture: MaterializedFixture): Promise<CommandResult> =>
  runToCompletion(['build', fixture.configPath], fixture.workDir, {
    SOVRIUM_OUTPUT_DIR: join(fixture.workDir, 'dist'),
  })

interface StartOutcome extends CommandResult {
  /** Present only when the server reached the point of listening. */
  readonly url?: string
  /** Terminate the child. Safe to call whatever the verdict was. */
  readonly stop: () => void
}

/**
 * Boot a config and report whether the server came up or the CLI refused it.
 *
 * `accept` requires an actual listening URL in the output — not merely "did not
 * crash" — so a server that exits 0 without binding is never counted as a boot.
 */
const runStart = (fixture: MaterializedFixture): Promise<StartOutcome> =>
  new Promise((resolve) => {
    const child = spawn(...sovriumArgv(['start', fixture.configPath]), {
      cwd: fixture.workDir,
      env: {
        ...process.env,
        SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        SOVRIUM_LOCK_DIR: fixture.workDir,
        PORT: '0',
        SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
      },
      stdio: 'pipe',
    })

    const chunks: string[] = []
    let settled = false
    const stop = () => child.kill('SIGKILL')
    const settle = (verdict: Observed, url?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ verdict, output: chunks.join(''), url, stop })
    }

    const onData = (data: Buffer) => {
      const text = data.toString()
      chunks.push(text)
      const match = text.match(/http:\/\/[^:\s]+:(\d+)/)
      if (match) settle('accept', `http://${TEST_SERVER_BIND_HOST}:${match[1]}`)
    }

    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)
    // A non-zero exit before any URL appeared is a refusal. A zero exit without
    // one is neither a boot nor a refusal, so it stays inconclusive rather than
    // being rounded into whichever answer the test wanted. A SIGNAL death is
    // likewise no verdict — the child was killed from outside and never spoke.
    child.on('exit', (code, signal) => {
      if (signal !== null) {
        chunks.push(`\n[harness] child killed by signal ${signal} — verdict inconclusive\n`)
        settle('inconclusive')
        return
      }
      settle(code === 0 ? 'inconclusive' : 'reject')
    })
    child.on('error', () => settle('inconclusive'))

    const timer = setTimeout(() => {
      stop()
      settle('inconclusive')
    }, BOOT_BUDGET_MS)
  })

test.describe('US-CLI-CONFIG-CONTRACT: Every Command Agrees on What a Valid Config Is', () => {
  // Every test spawns one CLI subprocess per fixture; boots dominate, and the
  // regression body spawns all three commands for every row.
  test.setTimeout(900_000)

  test(
    'CLI-CONFIG-CONTRACT-001: sovrium validate should return the contract verdict for every config in the shared fixture table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the shared fixture table, which must contain both verdicts
      expectTableDiscriminates()
      const { fixtures, cleanup } = await materializeFixtures()

      try {
        // WHEN: `sovrium validate` runs over every fixture
        const observed: Record<string, Observed> = {}
        for (const fixture of fixtures) {
          observed[fixture.label] = (await runValidate(fixture)).verdict
        }

        // THEN: every verdict is the contract verdict. `validate` runs the same
        // pipeline the server boots from — so the three retired shorthands are
        // refused here exactly as they are at boot, and the same cross-field
        // checks run, so the unresolvable foreign key is refused here instead
        // of at boot.
        expect(observed).toEqual(contractVerdicts())
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-CONFIG-CONTRACT-002: sovrium start should return the same contract verdict for every config in the shared fixture table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same table, and a boot harness that never reports a timeout as a refusal
      expectTableDiscriminates()
      const { fixtures, cleanup } = await materializeFixtures()

      try {
        // WHEN: every fixture is booted and the server is stopped as soon as the verdict is known
        const observed: Record<string, Observed> = {}
        const outputs: Record<string, string> = {}
        for (const fixture of fixtures) {
          const outcome = await runStart(fixture)
          outcome.stop()
          observed[fixture.label] = outcome.verdict
          outputs[fixture.label] = outcome.output
        }

        // THEN: every verdict is the contract verdict — the reject rows included, so a
        // mistake never ships as a surface that looks deliberate.
        expect(observed).toEqual(contractVerdicts())
        expectFieldReferenceRefusalsAreAttributed(outputs)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-CONFIG-CONTRACT-003: sovrium build should return the same contract verdict for every config in the shared fixture table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same table
      expectTableDiscriminates()
      const { fixtures, cleanup } = await materializeFixtures()

      try {
        // WHEN: every fixture is built into its own output directory
        const observed: Record<string, Observed> = {}
        for (const fixture of fixtures) {
          observed[fixture.label] = (await runBuild(fixture)).verdict
        }

        // THEN: every verdict is the contract verdict.
        expect(observed).toEqual(contractVerdicts())
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-CONFIG-CONTRACT-004: sovrium validate should name the ambiguous foreign key that sovrium start refuses to boot on',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the one config in the table whose relationship the server cannot resolve
      const { fixtures, cleanup } = await materializeFixtures()
      const fixture = fixtures.find((f) => f.label === 'ambiguous rollup foreign key')
      expect(fixture).toBeDefined()
      if (!fixture) return

      try {
        // WHEN: the server is asked to boot it
        const boot = await runStart(fixture)
        boot.stop()

        // THEN: it refuses, naming the computed field and both candidates. This half
        // is the control: it proves the config really is ambiguous, so the validate
        // assertion below cannot pass by accident.
        expect(boot.verdict).toBe('reject')
        expect(boot.output).toContain('movement_count')
        expect(boot.output).toContain('ambiguous')

        // WHEN: the same config is validated
        const validated = await runValidate(fixture)

        // THEN: validation refuses it too, and says the same thing.
        expect(validated.verdict).toBe('reject')
        expect(validated.output).toContain('movement_count')
        expect(validated.output).toContain('ambiguous')
        expect(validated.output).toContain('origin')
        expect(validated.output).toContain('destination')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-CONFIG-CONTRACT-007: sovrium start should return the contract verdict for every config in the boot-gate table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the boot-gate table, which must contain both verdicts
      expectTableDiscriminates(BOOT_GATE_FIXTURES)
      const { fixtures, cleanup } = await materializeFixtures(BOOT_GATE_FIXTURES)

      try {
        // WHEN: every fixture is booted and stopped as soon as the verdict is known
        const observed: Record<string, Observed> = {}
        const outputs: Record<string, string> = {}
        for (const fixture of fixtures) {
          const outcome = await runStart(fixture)
          outcome.stop()
          observed[fixture.label] = outcome.verdict
          outputs[fixture.label] = outcome.output
        }

        // THEN: `start` refuses all three bad code actions and boots the good one.
        // This is the CONTROL half of the boot-gate contract: it proves those three
        // configs are genuinely invalid, so the `validate` and `build` assertions
        // below cannot go green by accident on a fixture that was never broken to
        // begin with.
        expect(observed).toEqual(contractVerdicts(BOOT_GATE_FIXTURES))
        expectBootGateRefusalsAreAttributed(outputs)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-CONFIG-CONTRACT-006: sovrium validate should return the same contract verdict for every config in the boot-gate table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same boot-gate table `sovrium start` is measured against
      expectTableDiscriminates(BOOT_GATE_FIXTURES)
      const { fixtures, cleanup } = await materializeFixtures(BOOT_GATE_FIXTURES)

      try {
        // WHEN: `sovrium validate` runs over every fixture
        const observed: Record<string, Observed> = {}
        const outputs: Record<string, string> = {}
        for (const fixture of fixtures) {
          const result = await runValidate(fixture)
          observed[fixture.label] = result.verdict
          outputs[fixture.label] = result.output
        }

        // THEN: every verdict is the contract verdict. A deploy gate must not be green
        // on a deployment that cannot start.
        expect(observed).toEqual(contractVerdicts(BOOT_GATE_FIXTURES))

        // AND: each refusal names the defect, so `validate` reports what boot
        // reports rather than refusing code actions wholesale.
        expectBootGateRefusalsAreAttributed(outputs)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-CONFIG-CONTRACT-008: sovrium build should return the same contract verdict for every config in the boot-gate table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same boot-gate table
      expectTableDiscriminates(BOOT_GATE_FIXTURES)
      const { fixtures, cleanup } = await materializeFixtures(BOOT_GATE_FIXTURES)

      try {
        // WHEN: every fixture is built into its own output directory
        const observed: Record<string, Observed> = {}
        for (const fixture of fixtures) {
          observed[fixture.label] = (await runBuild(fixture)).verdict
        }

        // THEN: every verdict is the contract verdict. A static build never executes
        // an automation, so the refusal buys nothing at build time — it is here
        // because the contract is that all three commands agree on what a valid config
        // IS, and a command that disagrees is the next divergence to be found by a
        // user.
        expect(observed).toEqual(contractVerdicts(BOOT_GATE_FIXTURES))
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-CONFIG-CONTRACT-REGRESSION: validate, start and build should agree on one table of configs, and neither silently drop nor silently pass',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      expectTableDiscriminates()
      const { fixtures, cleanup } = await materializeFixtures()
      const expected = contractVerdicts()

      try {
        const validateVerdicts: Record<string, Observed> = {}
        const startVerdicts: Record<string, Observed> = {}
        const buildVerdicts: Record<string, Observed> = {}
        const startOutputs: Record<string, string> = {}
        const startUrls: Record<string, string | undefined> = {}

        // One pass over the table collecting all three verdicts, so the
        // regression costs one boot per fixture rather than one per assertion.
        for (const fixture of fixtures) {
          validateVerdicts[fixture.label] = (await runValidate(fixture)).verdict
          buildVerdicts[fixture.label] = (await runBuild(fixture)).verdict

          const boot = await runStart(fixture)
          startVerdicts[fixture.label] = boot.verdict
          startOutputs[fixture.label] = boot.output
          startUrls[fixture.label] = boot.url
          boot.stop()
        }

        await test.step('CLI-CONFIG-CONTRACT-001: sovrium validate returns the contract verdict for every config', () => {
          expect(validateVerdicts).toEqual(expected)
        })

        await test.step('CLI-CONFIG-CONTRACT-002: sovrium start returns the same contract verdict for every config', () => {
          expect(startVerdicts).toEqual(expected)
          expectFieldReferenceRefusalsAreAttributed(startOutputs)
        })

        await test.step('CLI-CONFIG-CONTRACT-003: sovrium build returns the same contract verdict for every config', () => {
          expect(buildVerdicts).toEqual(expected)
        })

        await test.step('CLI-CONFIG-CONTRACT-004: sovrium validate names the ambiguous foreign key that sovrium start refuses on', async () => {
          const ambiguous = fixtures.find((f) => f.label === 'ambiguous rollup foreign key')
          expect(ambiguous).toBeDefined()
          if (!ambiguous) return
          expect(startOutputs['ambiguous rollup foreign key']).toContain('movement_count')
          const validated = await runValidate(ambiguous)
          expect(validated.verdict).toBe('reject')
          expect(validated.output).toContain('movement_count')
          expect(validated.output).toContain('ambiguous')
        })
      } finally {
        await cleanup()
      }

      {
        const { fixtures, cleanup, expected } =
          await test.step('CLI-CONFIG-CONTRACT-REGRESSION-2: validate, start and build should agree on the gates that run after the schema decodes', async () => {
            expectTableDiscriminates(BOOT_GATE_FIXTURES)
            const { fixtures, cleanup } = await materializeFixtures(BOOT_GATE_FIXTURES)
            const expected = contractVerdicts(BOOT_GATE_FIXTURES)

            return { fixtures, cleanup, expected }
          })

        try {
          const validateVerdicts: Record<string, Observed> = {}
          const startVerdicts: Record<string, Observed> = {}
          const buildVerdicts: Record<string, Observed> = {}
          const validateOutputs: Record<string, string> = {}
          const startOutputs: Record<string, string> = {}

          // One pass over the table collecting all three verdicts, so the
          // regression costs one boot per fixture rather than one per assertion.
          for (const fixture of fixtures) {
            const validated = await runValidate(fixture)
            validateVerdicts[fixture.label] = validated.verdict
            validateOutputs[fixture.label] = validated.output

            buildVerdicts[fixture.label] = (await runBuild(fixture)).verdict

            const boot = await runStart(fixture)
            startVerdicts[fixture.label] = boot.verdict
            startOutputs[fixture.label] = boot.output
            boot.stop()
          }

          await test.step('CLI-CONFIG-CONTRACT-007: sovrium start returns the contract verdict for every boot-gate config', () => {
            expect(startVerdicts).toEqual(expected)
            expectBootGateRefusalsAreAttributed(startOutputs)
          })

          await test.step('CLI-CONFIG-CONTRACT-006: sovrium validate returns the same contract verdict, naming the same defects', () => {
            expect(validateVerdicts).toEqual(expected)
            expectBootGateRefusalsAreAttributed(validateOutputs)
          })

          await test.step('CLI-CONFIG-CONTRACT-008: sovrium build returns the same contract verdict', () => {
            expect(buildVerdicts).toEqual(expected)
          })
        } finally {
          await cleanup()
        }
      }
    }
  )
})
