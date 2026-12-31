/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  findRunSteps,
  getLatestRunByName,
  respondWithStepOutput,
} from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Automation Definitions
 *
 * User Story: US-AUTOMATIONS-AUTOMATION-DEFINITIONS
 *
 * Automations are named workflow definitions with a trigger, actions, retry config,
 * timeout, and optional reusable action templates via $ref.
 */

/**
 * An imported automation posting each won deal to Slack, its channel still a
 * placeholder (APP-AUTOMATION-DEFINITION-019).
 */
const announceWonDeals = (enabled: boolean) => ({
  name: 'test-app',
  automations: [
    {
      name: 'announce-won-deals',
      enabled,
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'postToSlack',
          type: 'http' as const,
          operator: 'request' as const,
          props: {
            method: 'POST' as const,
            url: 'https://hooks.slack.com/services/T0/B0/x',
            body: { text: 'Deal {{trigger.data.title}} won', channel: '{{todo.channel}}' },
          },
        },
      ],
    },
  ],
})

/**
 * A loop whose nested step still holds a placeholder, on or off
 * (APP-AUTOMATION-DEFINITION-018, regression).
 */
const loopedPlaceholderConfig = (enabled: boolean) =>
  [
    'name: northwind-sales',
    'automations:',
    '  - name: announce-won-deals',
    `    enabled: ${enabled}`,
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: eachLine',
    '        type: loop',
    '        operator: each',
    "        props: { items: '{{trigger.data.lines}}', actions: [{ name: postLine, type: http, operator: request, props: { method: POST, url: '{{todo.webhookUrl}}' } }] }",
  ].join('\n')

// The label a workshop prints, made by a named action whose code writes its
// variables between each kind of quotes, and one of them as a number.
const MAKE_LABEL = {
  name: 'make-label',
  variables: { label: 'Blank', copies: 1, urgent: false },
  action: {
    name: 'makeLabel',
    type: 'code' as const,
    operator: 'runTypescript' as const,
    props: {
      code: [
        'async function execute(context: CodeContext) {',
        '  // printed for $label',
        '  const spare = 40',
        "  const single = '$label'",
        '  const double = "$label"',
        '  const between = `[$label]`',
        '  return { single, double, between, sheets: $copies + 1, urgent: $urgent, spare }',
        '}',
      ].join('\n'),
    },
  },
}

/** Labels as people write them, each holding something a program gives a meaning to. */
const LABELS_AS_WRITTEN = [
  'Crate 12',
  "Oak' + 'Pine",
  "L'atelier d'Inès",
  'Shelf "Nord"',
  'Line one\nLine two\r\nLine three',
  'C:\\new\\table',
  'Total ${spare} `EUR`',
  '/* fragile */ // this side up',
  '$copies of $label',
  'Étagère 東 🪵 \u2028end',
]

/** A step running `make-label` by reference, with what the run holds as its variables. */
const madeLabel = (label: string) => ({
  name: 'made',
  $ref: 'make-label',
  $vars: { label, copies: '{{trigger.data.copies}}', urgent: true },
})

const labelRequested = { type: 'webhook' as const, method: 'POST' as const }

const whenNothing = {
  name: 'nothing',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: { code: 'async function execute() { return { made: false } }' },
}

/** A branch step running `actions` when the sender asks for a label, and nothing otherwise. */
const whenAsked = (...actions: readonly unknown[]) => ({
  name: 'choice',
  type: 'path' as const,
  operator: 'branch' as const,
  props: {
    mode: 'first-match' as const,
    paths: [
      { name: 'asked', wanted: 'label', actions },
      { name: 'other', wanted: 'nothing', actions: [whenNothing] },
    ].map(({ wanted, ...path }) => ({
      ...path,
      condition: {
        logic: 'and' as const,
        conditions: [
          { field: '{{trigger.data.wanted}}', operator: 'equals' as const, value: wanted },
        ],
      },
    })),
  },
})

/** A loop step running `actions` once per crate the sender lists. */
const forEachCrate = (...actions: readonly unknown[]) => ({
  name: 'crates',
  type: 'loop' as const,
  operator: 'each' as const,
  props: { items: '{{trigger.data.crates}}', actions },
})

// The workshop's label again, reached by every road a named action has: a step
// of the automation, a step of a loop, a step of a branch, and a loop that is
// itself a named action holding the code, called from another code step.
const LABEL_ROADS_APP = {
  name: 'label-roads',
  actions: [
    MAKE_LABEL,
    {
      name: 'make-labels',
      variables: { label: 'Blank', copies: 1, urgent: true },
      action: forEachCrate(MAKE_LABEL.action),
    },
  ],
  automations: [
    {
      name: 'label-by-step',
      trigger: labelRequested,
      actions: [madeLabel('{{trigger.data.label}}'), respondWithStepOutput('{{steps.made}}')],
    },
    {
      name: 'label-by-loop',
      trigger: labelRequested,
      actions: [
        forEachCrate(madeLabel('{{loop.item}}')),
        respondWithStepOutput('{{steps.crates}}'),
      ],
    },
    {
      name: 'label-by-branch',
      trigger: labelRequested,
      actions: [
        whenAsked(madeLabel('{{trigger.data.label}}')),
        respondWithStepOutput('{{steps.choice}}'),
      ],
    },
    {
      name: 'label-by-named-loop',
      trigger: labelRequested,
      actions: [
        {
          name: 'print',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { label: '{{trigger.data.label}}', copies: '{{trigger.data.copies}}' },
            code: [
              'async function execute(context: CodeContext) {',
              '  const { label, copies } = context.inputData',
              '  return await context.actions.ref("make-labels", { label, copies })',
              '}',
            ].join('\n'),
          },
        },
        respondWithStepOutput('{{steps.print}}'),
      ],
    },
  ],
}

interface LabelOutput {
  readonly results?: readonly unknown[] | { readonly asked?: unknown }
}

/** Where each road's answer holds the label that was made. */
const LABEL_ROADS: Readonly<Record<string, (output: LabelOutput) => unknown>> = {
  'label-by-step': (output) => output,
  'label-by-loop': ({ results }) => (Array.isArray(results) ? results[0] : undefined),
  'label-by-branch': ({ results }) => (results as { readonly asked?: unknown } | undefined)?.asked,
  'label-by-named-loop': ({ results }) => (Array.isArray(results) ? results[0] : undefined),
}

const requestLabel = (
  request: APIRequestContext,
  road: string,
  label: string,
  copies: number | string
) =>
  request.post(`/api/automations/${road}/webhook`, {
    data: { label, copies, crates: [label], wanted: 'label' },
  })

const expectLabelsArriveByEveryRoad = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  for (const [road, labelIn] of Object.entries(LABEL_ROADS)) {
    // WHEN: each text is sent down the road
    // THEN: the code read that text, between every kind of quotes, and the number as a number
    for (const label of LABELS_AS_WRITTEN) {
      const response = await requestLabel(request, road, label, 3)
      const said = await response.text()
      expect(response.status(), `${road}, ${JSON.stringify(label)}: ${said}`).toBe(200)
      const { output } = JSON.parse(said) as { readonly output: LabelOutput }
      expect(labelIn(output), `${road}, ${JSON.stringify(label)}`).toMatchObject({
        single: label,
        double: label,
        between: `[${label}]`,
        sheets: 4,
        urgent: true,
        spare: 40,
      })
    }

    // WHEN: the variable the code reads as a number is filled with a word
    await requestLabel(request, road, 'Crate 12', 'spare')

    // THEN: the run failed before the code ran, and says which action, which variable and what to do
    const run = await getLatestRunByName(executeQuery, road)
    expect(run.status, road).toBe('failed')
    const said = JSON.stringify(
      (await findRunSteps(executeQuery, run.id)).map((step) => step.error ?? '')
    )
    expect(said, road).toContain(road === 'label-by-named-loop' ? 'make-labels' : 'make-label')
    expect(said, road).toContain('copies')
    expect(said, road).toMatch(/between quotes/i)
  }
}

/** A code step whose source is `lines`, reading `inputData` when it is given. */
const crateStep = (line: string, inputData?: Readonly<Record<string, string>>) => ({
  name: 'writeLabel',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    ...(inputData === undefined ? {} : { inputData }),
    code: ['async function execute(context: CodeContext) {', `  ${line}`, '}'].join('\n'),
  },
})

const readsInput = (reference: string) =>
  crateStep('return { label: String(context.inputData.label) }', { label: reference })

/** What `sovrium validate` says of an app holding `parts`, and how it ended. */
const validateParts = async (
  parts: Readonly<Record<string, unknown>>
): Promise<{ readonly exitCode: number | null; readonly said: string }> => {
  const file = await createTempConfigFile(
    JSON.stringify({ name: 'label-workshop', ...parts }),
    'json'
  )
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [file])
    return { exitCode, said: `${stdout}${stderr}` }
  } finally {
    await cleanupTempConfigFile(file)
  }
}

const labelAutomation = (...actions: readonly unknown[]) => ({
  automations: [{ name: 'print-crates', trigger: labelRequested, actions }],
})

const expectNestedSourcesNameNoRunValue = async (): Promise<void> => {
  // GIVEN: apps whose code steps read the run through inputData, or hold braces that are only text
  const accepted: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
    'a step of a loop reading inputData': labelAutomation(
      forEachCrate(readsInput('{{loop.item}}'))
    ),
    'a step of a branch reading inputData': labelAutomation(
      whenAsked(readsInput('{{trigger.data.label}}'))
    ),
    'a step of the automation whose source builds a text with braces': labelAutomation(
      crateStep("return { pattern: 'Crate {{number}}' } // read as {{writeLabel.pattern}}")
    ),
  }
  for (const [what, parts] of Object.entries(accepted)) {
    // WHEN: each is validated
    const { exitCode, said } = await validateParts(parts)

    // THEN: it passes, so each refusal below is the one under test
    expect(exitCode, `${what}\n${said}`).toBe(0)
  }

  // GIVEN: apps whose code step, inside a loop or a branch, names a run value in its source
  const fromLoop = crateStep("return { label: '{{loop.item}}' }")
  const refused = [
    {
      what: 'a step of a loop',
      parts: labelAutomation(forEachCrate(fromLoop)),
      names: ['print-crates', '{{loop.item}}'],
    },
    {
      what: 'a step of a branch',
      parts: labelAutomation(whenAsked(crateStep("return { label: '{{trigger.data.label}}' }"))),
      names: ['print-crates', '{{trigger.data.label}}'],
    },
    {
      what: 'a named code action a loop runs',
      parts: {
        actions: [{ name: 'write-crate', action: fromLoop }],
        ...labelAutomation(forEachCrate({ name: 'made', $ref: 'write-crate' })),
      },
      names: ['print-crates', 'write-crate', '{{loop.item}}'],
    },
    {
      what: 'a loop in a named action nothing runs yet',
      parts: { actions: [{ name: 'write-crates', action: forEachCrate(fromLoop) }] },
      names: ['write-crates', '{{loop.item}}'],
    },
  ]
  for (const { what, parts, names } of refused) {
    // WHEN: each is validated
    const { exitCode, said } = await validateParts(parts)

    // THEN: it is refused, naming where the source is, what it reads and what to write instead
    expect(exitCode, `${what}\n${said}`).not.toBe(0)
    for (const name of names) expect(said, what).toContain(name)
    expect(said, what).toContain('inputData')
  }
}

/**
 * A code step that keeps notes above its first line of code, as an imported step
 * does, the last note naming `reference`. It reads its label through inputData, and
 * reports `printed`: a name only a statement written above the function can declare.
 */
const notedStep = (reference: string, ...above: readonly string[]) => ({
  name: 'writeLabel',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { label: reference },
    code: [
      '// Kept from the workshop, to be checked.',
      '',
      `// prints ${reference}`,
      ...above,
      'async function execute(context: CodeContext) {',
      '  const label = String(context.inputData.label)',
      "  return { label, printed: typeof printed === 'undefined' ? 'nothing' : printed }",
      '}',
    ].join('\n'),
  },
})

const PRINTED_STATEMENT = "var printed = 'from the comment'"

// A crate's label printed by a loop and by a branch, each step under its notes, and
// by a loop whose author wrote the statement himself under them.
const NOTED_STEPS_APP = {
  name: 'noted-steps',
  automations: [
    {
      name: 'label-by-loop',
      trigger: labelRequested,
      actions: [
        forEachCrate(notedStep('{{loop.item}}')),
        respondWithStepOutput('{{steps.crates}}'),
      ],
    },
    {
      name: 'label-by-branch',
      trigger: labelRequested,
      actions: [
        whenAsked(notedStep('{{trigger.data.label}}')),
        respondWithStepOutput('{{steps.choice}}'),
      ],
    },
    {
      name: 'label-by-named-loop',
      trigger: labelRequested,
      actions: [
        forEachCrate(notedStep('{{loop.item}}', PRINTED_STATEMENT)),
        respondWithStepOutput('{{steps.crates}}'),
      ],
    },
  ],
}

const expectNotesAboveTheCodeStayNotes = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  dialect: 'postgres' | 'sqlite'
): Promise<void> => {
  const label = `Crate 12\n${PRINTED_STATEMENT}`
  const printedBy = {
    'label-by-loop': 'nothing',
    'label-by-branch': 'nothing',
    // The control: the same statement, written by the author, does leave its trace.
    'label-by-named-loop': 'from the comment',
  }
  for (const [road, printed] of Object.entries(printedBy)) {
    // WHEN: a label whose second line is a statement is sent down the road
    const response = await requestLabel(request, road, label, 1)
    const said = await response.text()

    // THEN: the run succeeds, the step returns the whole label, and only the author's statement ran
    expect(response.status(), `${dialect}, ${road}: ${said}`).toBe(200)
    const { output } = JSON.parse(said) as { readonly output: LabelOutput }
    expect(LABEL_ROADS[road]?.(output), `${dialect}, ${road}`).toEqual({ label, printed })
    const run = await getLatestRunByName(executeQuery, road, dialect)
    expect(run.status, `${dialect}, ${road}`).toBe('completed')
  }
}

const expectBracesUnderTheNotesRefused = async (): Promise<void> => {
  // GIVEN: the same notes above the code, and a value of the run named again further down
  const refused = {
    'a comment after a line of code': ['const size = 2', '// prints {{loop.item}}'],
    'a template literal': ['const title = `Label {{loop.item}}`'],
  }
  for (const [what, above] of Object.entries(refused)) {
    // WHEN: the app is validated
    const { exitCode, said } = await validateParts(
      labelAutomation(forEachCrate(notedStep('{{loop.item}}', ...above)))
    )

    // THEN: it is refused, naming the step, the reference and what to write instead
    expect(exitCode, `${what}\n${said}`).not.toBe(0)
    for (const name of ['print-crates', 'writeLabel', '{{loop.item}}', 'inputData']) {
      expect(said, what).toContain(name)
    }
  }
}

// What an author may keep writing: a nested step reading its input, a text with
// braces, a name of the code's own that begins with a dollar, and a named code
// action whose variables hold an expression the configuration wrote.
const LABEL_AUTHOR_APP = {
  name: 'label-author',
  actions: [
    {
      name: 'price-crates',
      variables: { formula: 'crates * 12', note: 'Fragile' },
      action: {
        name: 'priceCrates',
        type: 'code' as const,
        operator: 'runTypescript' as const,
        props: {
          code: [
            'async function execute() {',
            '  const crates = 5',
            '  const $total = $formula',
            "  return { total: $total, note: '$note', pattern: 'Crate {{number}}' }",
            '}',
          ].join('\n'),
        },
      },
    },
  ],
  automations: [
    {
      name: 'price-by-default',
      trigger: labelRequested,
      actions: [
        { name: 'priced', $ref: 'price-crates' },
        respondWithStepOutput('{{steps.priced}}'),
      ],
    },
    {
      name: 'price-by-configuration',
      trigger: labelRequested,
      actions: [
        { name: 'priced', $ref: 'price-crates', $vars: { formula: 'crates * 12 - 10' } },
        respondWithStepOutput('{{steps.priced}}'),
      ],
    },
    {
      name: 'read-crates',
      trigger: labelRequested,
      actions: [
        forEachCrate(readsInput('{{loop.item}}')),
        respondWithStepOutput('{{steps.crates}}'),
      ],
    },
  ],
}

const expectAuthorsTextKeepsWorking = async (request: APIRequestContext): Promise<void> => {
  const answerOf = async (automation: string, data: Readonly<Record<string, unknown>>) => {
    const response = await request.post(`/api/automations/${automation}/webhook`, { data })
    expect(response.status(), `${automation}: ${await response.text()}`).toBe(200)
    return ((await response.json()) as { readonly output: Readonly<Record<string, unknown>> })
      .output
  }

  // WHEN: the price is asked with the action's defaults, then with the formula a step wrote
  // THEN: each expression ran as the configuration wrote it, and the braces stayed text
  expect(await answerOf('price-by-default', {})).toMatchObject({
    total: 60,
    note: 'Fragile',
    pattern: 'Crate {{number}}',
  })
  expect(await answerOf('price-by-configuration', {})).toMatchObject({
    total: 50,
    note: 'Fragile',
  })

  // WHEN: a loop's code step reads each label through inputData
  const read = await answerOf('read-crates', { crates: LABELS_AS_WRITTEN })

  // THEN: every text arrived as it was written
  expect(read['results']).toEqual(LABELS_AS_WRITTEN.map((label) => ({ label })))
}

test.describe('US-AUTOMATIONS-AUTOMATION-DEFINITIONS-001: Automation Definitions', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-DEFINITION-001: automation has unique kebab-case name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with a valid kebab-case name
      // WHEN: Server starts with the configuration
      // THEN: Configuration is accepted
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'welcome-email',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()

      // GIVEN: An automation with an invalid name (not kebab-case)
      // THEN: Validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'Welcome Email',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-002: automation has one trigger',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A valid automation with exactly one trigger
      // WHEN: Server starts
      // THEN: Accepted
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'single-trigger',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'step1',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-003: automation has 1+ actions executed sequentially',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An automation with multiple sequential actions
      // (no auth config — webhook + read endpoints are public unless auth enabled)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'sequence_log',
            fields: [
              { id: 1, name: 'step', type: 'single-line-text' },
              { id: 2, name: 'sequence_index', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'multi-step',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'step1',
                type: 'record',
                operator: 'create',
                props: { table: 'sequence_log', data: { step: 'first', sequence_index: 1 } },
              },
              {
                name: 'step2',
                type: 'record',
                operator: 'create',
                props: { table: 'sequence_log', data: { step: 'second', sequence_index: 2 } },
              },
              {
                name: 'step3',
                type: 'record',
                operator: 'create',
                props: { table: 'sequence_log', data: { step: 'third', sequence_index: 3 } },
              },
            ],
          },
        ],
      })

      // WHEN: The automation is triggered
      const res = await request.post('/api/automations/multi-step/webhook', { data: {} })
      expect(res.ok()).toBeTruthy()

      // THEN: All three actions execute and create records
      const logRes = await request.get('/api/tables/sequence_log/records')
      const logs = await logRes.json()
      expect(logs.records).toHaveLength(3)
      const steps = logs.records
        .sort(
          (a: { fields: { sequence_index: number } }, b: { fields: { sequence_index: number } }) =>
            a.fields.sequence_index - b.fields.sequence_index
        )
        .map((r: { fields: { step: string } }) => r.fields.step)
      expect(steps).toEqual(['first', 'second', 'third'])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-004: action names must be unique within automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with duplicate action names
      // WHEN: Server starts
      // THEN: Validation rejects with duplicate name error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'duplicate-actions',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'doSomething',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
                {
                  name: 'doSomething',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { v: 2 } }' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-005: automation names must be unique across schema',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two automations with the same name
      // WHEN: Server starts
      // THEN: Validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'my-automation',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'a1',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
            {
              name: 'my-automation',
              trigger: { type: 'webhook', method: 'GET' },
              actions: [
                {
                  name: 'a2',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-006: automation can be disabled via enabled: false',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A disabled automation with a webhook trigger
      // (no auth config — webhook endpoint is public unless auth enabled)
      await startServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'disabled-flow',
            enabled: false,
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })

      // WHEN: The webhook endpoint is called
      const response = await request.post('/api/automations/disabled-flow/webhook', {
        data: {},
      })

      // THEN: Returns 404 — disabled automations are invisible
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-007: an automation accepts a retry config naming how many attempts to make',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Automations retrying three and five times
      // WHEN: Server starts
      // THEN: Both retry configs are accepted
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'three-retries',
              trigger: { type: 'webhook', method: 'POST' },
              retry: { maxAttempts: 3 },
              actions: [
                {
                  name: 'a',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
            {
              name: 'five-retries',
              trigger: { type: 'webhook', method: 'POST' },
              retry: { maxAttempts: 5 },
              actions: [
                {
                  name: 'a',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-008: automation supports timeout config',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with a 60-second timeout
      // WHEN: Server starts
      // THEN: Configuration accepted
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'timed-flow',
              trigger: { type: 'webhook', method: 'POST' },
              timeout: 60_000,
              actions: [
                {
                  name: 'a',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-009: reusable action templates via $ref pattern',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A reusable action template and an automation referencing it
      // (no auth config — webhook + read endpoints are public unless auth enabled)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'notified',
            fields: [{ id: 1, name: 'message', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        actions: [
          {
            name: 'notify-template',
            action: {
              name: 'notify',
              type: 'record',
              operator: 'create',
              props: { table: 'notified', data: { message: '$message' } },
            },
            variables: { message: 'Default notification' },
          },
        ],
        automations: [
          {
            name: 'use-template',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendNotify',
                type: 'ref',
                $ref: 'notify-template',
                $vars: { message: 'Order received from {{trigger.data.body.customer}}' },
              },
            ],
          },
        ],
      })

      // WHEN: The automation triggers via webhook
      const res = await request.post('/api/automations/use-template/webhook', {
        data: { customer: 'Acme Corp' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: The template executes with the overridden variable
      const notifRes = await request.get('/api/tables/notified/records')
      const notifs = await notifRes.json()
      expect(notifs.records).toHaveLength(1)
      expect(notifs.records[0].fields.message).toBe('Order received from Acme Corp')
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-010: actions follow type + operator + props structure',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: An automation with properly structured actions (type + operator + props)
      // WHEN: Server starts
      // THEN: Configuration accepted
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'structured-actions',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'httpCall',
                  type: 'http',
                  operator: 'request',
                  props: { url: mockServer.getApiUrl('data'), method: 'GET' },
                },
                {
                  name: 'runCode',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { processed: true } }' },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-011: env vars support default values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An environment variable with a default value
      // WHEN: Server starts without the env var set in the OS environment
      // THEN: The default value is used — no startup error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          env: [
            {
              key: 'SLACK_URL',
              description: 'Slack webhook',
              default: 'https://hooks.slack.com/default',
            },
            { key: 'LOG_LEVEL', description: 'Log verbosity', default: 'info' },
          ],
          automations: [
            {
              name: 'uses-env',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'notify',
                  type: 'http',
                  operator: 'request',
                  props: { url: '$env.SLACK_URL', method: 'POST', body: { text: 'hello' } },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-055: a value of the run that fills a variable of a named code action arrives as the text it is, whether a step, a loop, a branch or a named loop runs the action',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the workshop's named code action, run by reference from a step, a loop and
      // a branch, and from a named loop that code calls
      await startServerWithSchema(LABEL_ROADS_APP)

      // WHEN: texts that hold quotes, line breaks and code are sent down each road
      // THEN: each arrives unchanged, and a word where a number belongs is refused
      await expectLabelsArriveByEveryRoad(request, executeQuery)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-056: a code step in a loop or a branch whose source names a value of the run in braces is refused at validation, naming the step, the reference and inputData',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: apps whose code steps read inputData, and apps whose nested code names the run in its source
      // WHEN: each app is validated
      // THEN: the first pass, and each of the others is refused saying where and what to write
      await expectNestedSourcesNameNoRunValue()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-057: what the configuration itself writes in a source keeps working: a variable holding an expression, a name beginning with a dollar, a text with braces, and a nested step reading inputData',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a named code action whose formula the configuration writes, and a loop reading its items
      await startServerWithSchema(LABEL_AUTHOR_APP)

      // WHEN: each automation runs
      // THEN: the author's own text ran as written, and every item arrived as sent
      await expectAuthorsTextKeepsWorking(request)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-058: the comment lines above the first line of code of a step in a loop or a branch may name a value of the run in braces: it stays as written, and the same braces further down are refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a value of the run named under the notes, in a later comment and in a template literal
      // WHEN: each app is validated
      // THEN: both are refused, naming the step, the reference and inputData
      await expectBracesUnderTheNotesRefused()

      for (const dialect of ['postgres', 'sqlite'] as const) {
        // GIVEN: a loop and a branch whose code step names a value of the run in its top notes only
        await startServerWithSchema(NOTED_STEPS_APP, {
          databaseEngine: dialect,
          freshDatabase: true,
        })

        // WHEN: a label holding a line break and a statement is sent down each
        // THEN: the step returns that label, and the statement never ran
        await expectNotesAboveTheCodeStayNotes(request, executeQuery, dialect)
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-DEFINITION-016: validate refuses a step named loop or loops, at any depth, naming the step and its path',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a digest whose top-level loop step is named `loop`, and a
      // directory import whose loop holds a step named `loops` — two names
      // that would shadow the `{{loop.*}}` and `{{loops.<name>.*}}` roots
      const refusedPath = await createTempConfigFile(
        [
          'name: crm',
          'automations:',
          '  - name: weekly-digest',
          '    trigger: { type: webhook, method: POST }',
          '    actions:',
          '      - { name: fetchOrders, type: date, operator: now, props: {} }',
          '      - name: loop',
          '        type: loop',
          '        operator: each',
          "        props: { items: '{{trigger.data.orders}}', actions: [{ name: stamp, type: date, operator: now, props: {} }] }",
          '  - name: import-directory',
          '    trigger: { type: webhook, method: POST }',
          '    actions:',
          '      - name: eachCompany',
          '        type: loop',
          '        operator: each',
          "        props: { items: '{{trigger.data.companies}}', actions: [{ name: loops, type: date, operator: now, props: {} }] }",
        ].join('\n'),
        'yaml'
      )
      // ...and the same two automations with names that merely START with
      // `loop`, which stay valid
      const acceptedPath = await createTempConfigFile(
        [
          'name: crm',
          'automations:',
          '  - name: weekly-digest',
          '    trigger: { type: webhook, method: POST }',
          '    actions:',
          '      - { name: fetchOrders, type: date, operator: now, props: {} }',
          '      - name: loopOrders',
          '        type: loop',
          '        operator: each',
          "        props: { items: '{{trigger.data.orders}}', actions: [{ name: stamp, type: date, operator: now, props: {} }] }",
          '  - name: import-directory',
          '    trigger: { type: webhook, method: POST }',
          '    actions:',
          '      - name: eachCompany',
          '        type: loop',
          '        operator: each',
          "        props: { items: '{{trigger.data.companies}}', actions: [{ name: loopsCount, type: date, operator: now, props: {} }] }",
        ].join('\n'),
        'yaml'
      )
      // ...and a reusable loop template whose body holds a step named `loops`
      const templatePath = await createTempConfigFile(
        [
          'name: crm',
          'actions:',
          '  - name: stamp-each-company',
          '    action:',
          '      name: eachCompany',
          '      type: loop',
          '      operator: each',
          "      props: { items: '{{trigger.data.companies}}', actions: [{ name: loops, type: date, operator: now, props: {} }] }",
        ].join('\n'),
        'yaml'
      )
      try {
        // WHEN: `sovrium validate` reads the first config
        const refused = await captureCliCommand('validate', [refusedPath])

        // THEN: it is refused, with one problem per step, each naming the step
        // and pointing at where it sits — the nested one inside its loop's actions
        expect(refused.exitCode, refused.stdout + refused.stderr).not.toBe(0)
        expect(refused.stderr).toContain('2 problems')
        expect(refused.stderr).toContain("'loop'")
        expect(refused.stderr).toContain("'loops'")
        expect(refused.stderr).toContain('["automations"][0]["actions"][1]')
        expect(refused.stderr).toContain('["automations"][1]["actions"][0]["props"]["actions"][0]')

        // WHEN: it reads the second config
        const accepted = await captureCliCommand('validate', [acceptedPath])

        // THEN: it is valid — only the two exact names are reserved
        expect(accepted.exitCode, accepted.stdout + accepted.stderr).toBe(0)

        // WHEN: it reads a config whose reusable loop template, in `actions`,
        // holds a step named `loops` — a body every caller brings in
        const template = await captureCliCommand('validate', [templatePath])

        // THEN: the template body is refused the same way, at its path
        expect(template.exitCode, template.stdout + template.stderr).not.toBe(0)
        expect(template.stderr).toContain("'loops'")
        expect(template.stderr).toContain('["actions"][0]["action"]["props"]["actions"][0]')
      } finally {
        await cleanupTempConfigFile(refusedPath)
        await cleanupTempConfigFile(acceptedPath)
        await cleanupTempConfigFile(templatePath)
      }
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-017: validate refuses two steps with the same name inside one reusable action template, naming the template',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a reusable template that stamps each order of a batch, whose loop
      // body holds two steps both named `stamp` — so `{{stamp.…}}` inside the
      // body could read either — called by one automation
      const duplicatedPath = await createTempConfigFile(
        [
          'name: crm',
          'actions:',
          '  - name: stamp-each-order',
          '    action:',
          '      name: stampEach',
          '      type: loop',
          '      operator: each',
          '      props:',
          "        items: '{{trigger.data.orders}}'",
          '        actions:',
          '          - { name: stamp, type: date, operator: now, props: {} }',
          '          - { name: stamp, type: date, operator: now, props: {} }',
          'automations:',
          '  - name: stamp-orders',
          '    trigger: { type: webhook, method: POST }',
          '    actions:',
          '      - { name: stampAll, type: ref, $ref: stamp-each-order }',
        ].join('\n'),
        'yaml'
      )
      // ...and the same template with two distinct step names, which stays valid
      const distinctPath = await createTempConfigFile(
        [
          'name: crm',
          'actions:',
          '  - name: stamp-each-order',
          '    action:',
          '      name: stampEach',
          '      type: loop',
          '      operator: each',
          '      props:',
          "        items: '{{trigger.data.orders}}'",
          '        actions:',
          '          - { name: stampReceived, type: date, operator: now, props: {} }',
          '          - { name: stampFiled, type: date, operator: now, props: {} }',
          'automations:',
          '  - name: stamp-orders',
          '    trigger: { type: webhook, method: POST }',
          '    actions:',
          '      - { name: stampAll, type: ref, $ref: stamp-each-order }',
        ].join('\n'),
        'yaml'
      )
      try {
        // WHEN: `sovrium validate` reads the template with the repeated name
        const refused = await captureCliCommand('validate', [duplicatedPath])

        // THEN: it is refused, naming the template that holds the duplicate
        expect(refused.exitCode, refused.stdout + refused.stderr).not.toBe(0)
        expect(refused.stderr).toMatch(/duplicate/i)
        expect(refused.stderr).toContain("'stamp-each-order'")

        // WHEN: it reads the template with distinct names
        const accepted = await captureCliCommand('validate', [distinctPath])

        // THEN: it is valid
        expect(accepted.exitCode, accepted.stdout + accepted.stderr).toBe(0)
      } finally {
        await cleanupTempConfigFile(duplicatedPath)
        await cleanupTempConfigFile(distinctPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-018: validate refuses an enabled automation whose steps still hold a {{todo.*}} placeholder, naming the automation, the step and the parameter, and accepts it disabled',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a sales team's config, half-finished after an import. `announce-won-deals` sets
      // no `enabled` (so it is on) and still holds three placeholders: two in its Slack post,
      // one in the step of its loop body. `archive-lost-deals` holds one too but is
      // switched off. `sync-owners` is switched on explicitly and repeats one placeholder,
      // once with spaces inside the braces.
      const unfinished = [
        'name: northwind-sales',
        'tables:',
        '  - id: 1',
        '    name: deals',
        '    fields:',
        '      - { id: 1, name: title, type: single-line-text }',
        '      - { id: 2, name: owner, type: single-line-text }',
        'automations:',
        '  - name: announce-won-deals',
        '    trigger: { type: webhook, method: POST }',
        '    actions:',
        '      - name: postToSlack',
        '        type: http',
        '        operator: request',
        '        props:',
        '          method: POST',
        "          url: '{{todo.webhookUrl}}'",
        "          body: { text: 'Deal {{trigger.data.title}} won', channel: '{{todo.channel}}' }",
        '      - name: eachLine',
        '        type: loop',
        '        operator: each',
        '        props:',
        "          items: '{{trigger.data.lines}}'",
        '          actions:',
        '            - name: fileLine',
        '              type: record',
        '              operator: create',
        "              props: { table: deals, data: { title: '{{loop.item.title}}', owner: '{{todo.owner}}' } }",
        '  - name: archive-lost-deals',
        '    enabled: false',
        '    trigger: { type: webhook, method: POST }',
        '    actions:',
        '      - name: fileLoss',
        '        type: record',
        '        operator: create',
        "        props: { table: deals, data: { title: '{{trigger.data.title}}', owner: '{{todo.owner}}' } }",
        '  - name: sync-owners',
        '    enabled: true',
        '    trigger: { type: webhook, method: POST }',
        '    actions:',
        '      - name: stampOwner',
        '        type: record',
        '        operator: create',
        "        props: { table: deals, data: { title: '{{todo.owner}}', owner: '{{ todo.owner }}' } }",
      ].join('\n')
      const unfinishedPath = await createTempConfigFile(unfinished, 'yaml')
      // ...and the same config once every placeholder of the two live automations is filled in
      const finishedPath = await createTempConfigFile(
        unfinished
          .replace("url: '{{todo.webhookUrl}}'", "url: 'https://hooks.slack.com/services/T0/B0/x'")
          .replace("channel: '{{todo.channel}}'", "channel: '#sales-wins'")
          .replace(
            "owner: '{{todo.owner}}' } }\n  - name: archive-lost-deals",
            "owner: 'sales-desk' } }\n  - name: archive-lost-deals"
          )
          .replace(
            "title: '{{todo.owner}}', owner: '{{ todo.owner }}'",
            "title: 'Owner sync', owner: 'sales-desk'"
          ),
        'yaml'
      )
      try {
        // WHEN: `sovrium validate` reads the unfinished config
        const refused = await captureCliCommand('validate', [unfinishedPath])

        // THEN: it is refused with one problem per placeholder name per step: three in
        // announce-won-deals, one in sync-owners (a name repeated in a step counts once),
        // none in the switched-off archive-lost-deals
        const output = refused.stdout + refused.stderr
        expect(refused.exitCode, output).not.toBe(0)
        expect(refused.stderr).toContain('4 problems')

        // AND: each problem names the automation, the step and the parameter, in these words
        expect(refused.stderr).toContain(
          "Automation 'announce-won-deals' is enabled, but step 'postToSlack' still holds the placeholder {{todo.webhookUrl}}. Set a value for 'webhookUrl', or keep the automation at enabled: false until every placeholder is filled in."
        )
        expect(refused.stderr).toContain(
          "Automation 'announce-won-deals' is enabled, but step 'postToSlack' still holds the placeholder {{todo.channel}}. Set a value for 'channel'"
        )
        expect(refused.stderr).toContain(
          "Automation 'announce-won-deals' is enabled, but step 'fileLine' still holds the placeholder {{todo.owner}}. Set a value for 'owner'"
        )
        expect(refused.stderr).toContain(
          "Automation 'sync-owners' is enabled, but step 'stampOwner' still holds the placeholder {{todo.owner}}. Set a value for 'owner'"
        )

        // AND: each points at the step that holds it — the nested one inside its loop's body
        expect(refused.stderr).toContain('["automations"][0]["actions"][0]')
        expect(refused.stderr).toContain('["automations"][0]["actions"][1]["props"]["actions"][0]')
        expect(refused.stderr).toContain('["automations"][2]["actions"][0]')

        // AND: the switched-off automation is not named — enabled: false is the imported state
        expect(refused.stderr).not.toContain('archive-lost-deals')

        // WHEN: it reads the config with the live automations' placeholders filled in
        const accepted = await captureCliCommand('validate', [finishedPath])

        // THEN: it is valid, although the switched-off automation still holds its placeholder
        expect(accepted.exitCode, accepted.stdout + accepted.stderr).toBe(0)
        expect(await Bun.file(finishedPath).text()).toContain(
          "{ title: '{{trigger.data.title}}', owner: '{{todo.owner}}' }"
        )
      } finally {
        await cleanupTempConfigFile(unfinishedPath)
        await cleanupTempConfigFile(finishedPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-019: the server refuses to start with an enabled automation that still holds a {{todo.*}} placeholder, in the words validate uses',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an imported automation that posts each won deal to Slack, its channel still a
      // placeholder, switched on by the operator before filling it in
      // WHEN: the server boots it
      // THEN: startup is refused, naming the automation, the step and the parameter
      await expect(startServerWithSchema(announceWonDeals(true))).rejects.toThrow(
        "Automation 'announce-won-deals' is enabled, but step 'postToSlack' still holds the placeholder {{todo.channel}}. Set a value for 'channel'"
      )

      // WHEN: the same automation is booted switched off, as the import writes it
      await startServerWithSchema(announceWonDeals(false))

      // THEN: the server starts, and the automation does not run
      const response = await request.post('/api/automations/announce-won-deals/webhook', {
        data: { title: 'Acme renewal' },
      })
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-020: validate refuses a {{todo.*}} placeholder in the trigger of an enabled automation, and in an action template one of its steps calls, naming the trigger or the template',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a lead-capture automation, switched on, whose webhook answers with a
      // placeholder and whose only step calls a shared action template that still holds one,
      // and a replay automation, switched off, that calls the same template
      const leadsPath = await createTempConfigFile(
        [
          'name: northwind-sales',
          'tables:',
          '  - id: 1',
          '    name: leads',
          '    fields:',
          '      - { id: 1, name: email, type: email }',
          '      - { id: 2, name: owner, type: single-line-text }',
          'actions:',
          '  - name: assign-owner',
          '    action:',
          '      name: assignOwner',
          '      type: record',
          '      operator: create',
          "      props: { table: leads, data: { email: '{{trigger.data.email}}', owner: '{{todo.owner}}' } }",
          'automations:',
          '  - name: capture-leads',
          '    enabled: true',
          '    trigger:',
          '      type: webhook',
          '      method: POST',
          '      name: lead-form',
          "      response: { status: 200, body: 'Thanks, {{todo.confirmation}}' }",
          '    actions:',
          '      - { name: fileLead, type: ref, $ref: assign-owner }',
          '  - name: replay-leads',
          '    enabled: false',
          '    trigger: { type: webhook, method: POST }',
          '    actions:',
          '      - { name: refile, type: ref, $ref: assign-owner }',
        ].join('\n'),
        'yaml'
      )
      try {
        // WHEN: `sovrium validate` reads it
        const refused = await captureCliCommand('validate', [leadsPath])

        // THEN: it is refused twice, both times for the live automation only
        expect(refused.exitCode, refused.stdout + refused.stderr).not.toBe(0)
        expect(refused.stderr).toContain('2 problems')

        // AND: the trigger's placeholder names the trigger, at the trigger's path
        expect(refused.stderr).toContain(
          "Automation 'capture-leads' is enabled, but its trigger 'lead-form' still holds the placeholder {{todo.confirmation}}. Set a value for 'confirmation'"
        )
        expect(refused.stderr).toContain('["automations"][0]["trigger"]')

        // AND: the template's placeholder names the calling step and the template, at the
        // calling step's path
        expect(refused.stderr).toContain(
          "Automation 'capture-leads' is enabled, but step 'fileLead', through the action template 'assign-owner', still holds the placeholder {{todo.owner}}. Set a value for 'owner'"
        )
        expect(refused.stderr).toContain('["automations"][0]["actions"][0]')

        // AND: the switched-off automation calling the same template is not named
        expect(refused.stderr).not.toContain('replay-leads')
      } finally {
        await cleanupTempConfigFile(leadsPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-REGRESSION: user can complete full automation definitions workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // (no auth config — webhook + read endpoints are public unless auth enabled)
      await startServerWithSchema({
        name: 'test-app',
        env: [{ key: 'DEFAULT_URL', default: 'https://example.com' }],
        tables: [
          {
            id: 1,
            name: 'log',
            fields: [{ id: 1, name: 'step', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'full-definition',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 3 },
            timeout: 30_000,
            actions: [
              {
                name: 'step1',
                type: 'record',
                operator: 'create',
                props: { table: 'log', data: { step: 'one' } },
              },
              {
                name: 'step2',
                type: 'record',
                operator: 'create',
                props: { table: 'log', data: { step: 'two' } },
              },
            ],
          },
        ],
      })

      await test.step('APP-AUTOMATION-DEFINITION-001: unique kebab-case name', async () => {
        // Server started — name is valid
      })

      await test.step('APP-AUTOMATION-DEFINITION-002: one trigger', async () => {
        // Server started — trigger is valid
      })

      await test.step('APP-AUTOMATION-DEFINITION-003: sequential actions', async () => {
        const res = await request.post('/api/automations/full-definition/webhook', { data: {} })
        expect(res.ok()).toBeTruthy()
        const logRes = await request.get('/api/tables/log/records')
        const logs = await logRes.json()
        expect(logs.records).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-DEFINITION-004: unique action names', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-DEFINITION-005: unique automation names', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-DEFINITION-006: enabled: false', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-DEFINITION-007: retry config', async () => {
        // Server started with a retry of three attempts
      })

      await test.step('APP-AUTOMATION-DEFINITION-008: timeout config', async () => {
        // Server started with timeout: 30000
      })

      await test.step('APP-AUTOMATION-DEFINITION-009: $ref templates', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-DEFINITION-010: type + operator + props', async () => {
        // Server started — actions validated
      })

      await test.step('APP-AUTOMATION-DEFINITION-011: env var defaults', async () => {
        // Server started with DEFAULT_URL env var
      })

      await test.step('APP-AUTOMATION-DEFINITION-016: validate refuses a step named loops inside a loop', async () => {
        const refusedPath = await createTempConfigFile(
          [
            'name: crm',
            'automations:',
            '  - name: import-directory',
            '    trigger: { type: webhook, method: POST }',
            '    actions:',
            '      - name: eachCompany',
            '        type: loop',
            '        operator: each',
            "        props: { items: '{{trigger.data.companies}}', actions: [{ name: loops, type: date, operator: now, props: {} }] }",
          ].join('\n'),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [refusedPath])
          expect(refused.exitCode, refused.stdout + refused.stderr).not.toBe(0)
          expect(refused.stderr).toContain("'loops'")
          expect(refused.stderr).toContain(
            '["automations"][0]["actions"][0]["props"]["actions"][0]'
          )
        } finally {
          await cleanupTempConfigFile(refusedPath)
        }
      })

      await test.step('APP-AUTOMATION-DEFINITION-017: validate refuses a duplicate step name inside a template', async () => {
        const duplicatedPath = await createTempConfigFile(
          [
            'name: crm',
            'actions:',
            '  - name: stamp-each-order',
            '    action:',
            '      name: stampEach',
            '      type: loop',
            '      operator: each',
            '      props:',
            "        items: '{{trigger.data.orders}}'",
            '        actions:',
            '          - { name: stamp, type: date, operator: now, props: {} }',
            '          - { name: stamp, type: date, operator: now, props: {} }',
            'automations:',
            '  - name: stamp-orders',
            '    trigger: { type: webhook, method: POST }',
            '    actions:',
            '      - { name: stampAll, type: ref, $ref: stamp-each-order }',
          ].join('\n'),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [duplicatedPath])
          expect(refused.exitCode, refused.stdout + refused.stderr).not.toBe(0)
          expect(refused.stderr).toMatch(/duplicate/i)
          expect(refused.stderr).toContain("'stamp-each-order'")
        } finally {
          await cleanupTempConfigFile(duplicatedPath)
        }
      })

      await test.step('APP-AUTOMATION-DEFINITION-018: validate refuses a live step holding a todo placeholder, accepts it disabled', async () => {
        const livePath = await createTempConfigFile(loopedPlaceholderConfig(true), 'yaml')
        const offPath = await createTempConfigFile(loopedPlaceholderConfig(false), 'yaml')
        try {
          const refused = await captureCliCommand('validate', [livePath])
          expect(refused.exitCode, refused.stdout + refused.stderr).not.toBe(0)
          expect(refused.stderr).toContain(
            "Automation 'announce-won-deals' is enabled, but step 'postLine' still holds the placeholder {{todo.webhookUrl}}. Set a value for 'webhookUrl', or keep the automation at enabled: false until every placeholder is filled in."
          )
          expect(refused.stderr).toContain(
            '["automations"][0]["actions"][0]["props"]["actions"][0]'
          )
          const accepted = await captureCliCommand('validate', [offPath])
          expect(accepted.exitCode, accepted.stdout + accepted.stderr).toBe(0)
        } finally {
          await cleanupTempConfigFile(livePath)
          await cleanupTempConfigFile(offPath)
        }
      })

      await test.step('APP-AUTOMATION-DEFINITION-020: validate refuses a todo placeholder in the trigger and in a called template', async () => {
        const leadsPath = await createTempConfigFile(
          [
            'name: northwind-sales',
            'actions:',
            '  - name: assign-owner',
            "    action: { name: assignOwner, type: http, operator: request, props: { method: POST, url: '{{todo.endpoint}}' } }",
            'automations:',
            '  - name: capture-leads',
            '    trigger:',
            '      type: webhook',
            '      method: POST',
            '      name: lead-form',
            "      response: { status: 200, body: 'Thanks, {{todo.confirmation}}' }",
            '    actions:',
            '      - { name: fileLead, type: ref, $ref: assign-owner }',
          ].join('\n'),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [leadsPath])
          expect(refused.exitCode, refused.stdout + refused.stderr).not.toBe(0)
          expect(refused.stderr).toContain('2 problems')
          expect(refused.stderr).toContain(
            "Automation 'capture-leads' is enabled, but its trigger 'lead-form' still holds the placeholder {{todo.confirmation}}."
          )
          expect(refused.stderr).toContain(
            "Automation 'capture-leads' is enabled, but step 'fileLead', through the action template 'assign-owner', still holds the placeholder {{todo.endpoint}}."
          )
        } finally {
          await cleanupTempConfigFile(leadsPath)
        }
      })

      await test.step('APP-AUTOMATION-DEFINITION-019: the server refuses to boot a live automation holding a todo placeholder', async () => {
        await expect(startServerWithSchema(announceWonDeals(true))).rejects.toThrow(
          "Automation 'announce-won-deals' is enabled, but step 'postToSlack' still holds the placeholder {{todo.channel}}."
        )
        await startServerWithSchema(announceWonDeals(false), { freshDatabase: true })
        const response = await request.post('/api/automations/announce-won-deals/webhook', {
          data: { title: 'Acme renewal' },
        })
        expect(response.status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-DEFINITION-057: what the configuration writes in a source keeps working', async () => {
        // One boot serves this step and the next.
        await startServerWithSchema(
          {
            ...LABEL_AUTHOR_APP,
            actions: [...LABEL_AUTHOR_APP.actions, ...LABEL_ROADS_APP.actions],
            automations: [...LABEL_AUTHOR_APP.automations, ...LABEL_ROADS_APP.automations],
          },
          { freshDatabase: true }
        )
        await expectAuthorsTextKeepsWorking(request)
      })

      await test.step('APP-AUTOMATION-DEFINITION-055: a value of the run arrives as the text it is by every road', async () => {
        await expectLabelsArriveByEveryRoad(request, executeQuery)
      })

      await test.step('APP-AUTOMATION-DEFINITION-056: validate refuses a nested source that names a value of the run', async () => {
        await expectNestedSourcesNameNoRunValue()
      })

      await test.step("APP-AUTOMATION-DEFINITION-058: the notes above a nested step's code may name a value of the run", async () => {
        await expectBracesUnderTheNotesRefused()
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await startServerWithSchema(NOTED_STEPS_APP, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await expectNotesAboveTheCodeStayNotes(request, executeQuery, dialect)
        }
      })
    }
  )
})
