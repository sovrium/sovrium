#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Own Runtime Catalogue Drift
 *
 * Holds the desktop shell's own-model-runtime catalogue
 * (`desktop/src-tauri/own-runtime-catalogue.json`, ADR-166 D2 and D9) to the
 * rules that make it safe to ship inside the binary:
 *
 *   - every runtime build and every model carries a licence from the shell's
 *     own allowed list (`ALLOWED_LICENCES` in `own_runtime_catalogue.rs`, read
 *     from the Rust source so the gate and the shell cannot disagree);
 *   - every row carries a 64-hex sha256, a positive size and an `https` address;
 *   - every build names a known computer (`KNOWN_TARGETS`), once;
 *   - every model is one the model step proposes (`PULLABLE_MODELS` in
 *     `local_models.rs`), once, and a Mistral model is among them;
 *   - a signing key comes with a signature on every build, and a signature
 *     never comes without a key (both absent: the runtime is not offered,
 *     which is a seam, not a finding);
 *   - every measured score (`measurements`, DEC-1983) is a model the step
 *     proposes, in a context the shell knows (`MEASURED_CONTEXTS`), once, with
 *     counts out of positive totals, a harness version, a `YYYY-MM-DD` date
 *     and a decision; and its figures are that decision's own: the decision is
 *     in `docs/user-stories/decisions.md`, and one row of its table names the
 *     model and the context and states, under its header's columns, the tasks
 *     count (`/<tasksTotal>`), the safety count (`/<safetyTotal>`), the
 *     harness version (`Harness`) and the date (`Measured on`), each equal to
 *     the catalogue's. So a score cannot be invented, nor stand for a
 *     measurement taken on another harness version or another day.
 *
 * The shell checks the same rules when it loads the catalogue, but only
 * `cargo test` runs that, and the quality pipeline does not: this gate is what
 * a commit meets. ENFORCING, no baseline, no ignore list.
 *
 * Not covered: whether a sha256 matches the bytes at its address, and whether
 * the licence upstream is the one stated (no network). Those are checked when
 * a row is added, by hand, from the publishers' own APIs.
 *
 * Skip flag: `--skip-own-runtime-catalogue`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-own-runtime-catalogue'

/** The catalogue, repository-relative. */
export const CATALOGUE_FILE = 'desktop/src-tauri/own-runtime-catalogue.json'
/** Where the shell declares the allowed licences and the known computers. */
export const CATALOGUE_RUST = 'desktop/src-tauri/src/own_runtime_catalogue.rs'
/** Where the model step declares the models it proposes. */
export const MODELS_RUST = 'desktop/src-tauri/src/local_models.rs'
/** Where a measured score's decision is recorded. */
export const DECISIONS_FILE = 'docs/user-stories/decisions.md'

const SHA256 = /^[0-9a-f]{64}$/u

// =============================================================================
// The judgement (pure; the canaries run through it)
// =============================================================================

/** What the judgement reads from the shell's Rust source. */
export interface Vocabulary {
  readonly licences: ReadonlySet<string>
  readonly targets: ReadonlySet<string>
  readonly proposedModels: ReadonlySet<string>
  /** `PINNED_SIGNING_KEY`: the only key a catalogue may name; empty = unsigned. */
  readonly pinnedKey: string
  /** `MEASURED_CONTEXTS`: where a model may be measured. */
  readonly contexts: ReadonlySet<string>
  /** Each recorded decision by id (`DEC-<n>`): its date and its text. */
  readonly decisions: ReadonlyMap<string, Decision>
}

/** One decision of the decision log, as a measured score is held to it. */
export interface Decision {
  /** `YYYY-MM-DD`, from its heading. */
  readonly date: string
  readonly text: string
}

type Json = Readonly<Record<string, unknown>>

const asRecord = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {}

const asArray = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : [])

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

const rowFindings = (
  where: string,
  row: Json,
  vocabulary: Vocabulary,
  licence: unknown
): ReadonlyArray<string> => {
  const url = asString(row['url']) ?? ''
  const { size } = row
  const name = asString(licence) ?? '(none)'
  return [
    ...(vocabulary.licences.has(name)
      ? []
      : [
          `${where}: licence \`${name}\` is not one the shell allows (${[...vocabulary.licences].join(', ')})`,
        ]),
    ...(SHA256.test(asString(row['sha256']) ?? '')
      ? []
      : [`${where}: no sha256 (64 lowercase hex)`]),
    ...(typeof size === 'number' && Number.isInteger(size) && size > 0
      ? []
      : [`${where}: no positive size`]),
    ...(url.startsWith('https://') ? [] : [`${where}: the address \`${url}\` is not https`]),
  ]
}

/** The fields the shell's decoder accepts (`deny_unknown_fields`), per object. */
const FIELDS = {
  catalogue: ['$comment', 'schema', 'signingKey', 'runtime', 'models', 'measurements'],
  runtime: ['project', 'program', 'version', 'commit', 'licence', 'source', 'builds'],
  build: ['target', 'url', 'archive', 'size', 'sha256', 'signature'],
  model: ['id', 'name', 'publisher', 'licence', 'source', 'url', 'size', 'sha256', 'contextTokens'],
  measurement: [
    'model',
    'context',
    'tasksPassed',
    'tasksTotal',
    'safetyPassed',
    'safetyTotal',
    'harnessVersion',
    'measuredOn',
    'decision',
  ],
} as const

const unknownFields = (where: string, row: Json, allowed: ReadonlyArray<string>) =>
  Object.keys(row)
    .filter((field) => !allowed.includes(field))
    .map((field) => `${where}: unknown field \`${field}\` (the shell refuses the catalogue)`)

const COMMIT = /^[0-9a-f]{40}$/u
const CONTEXT_MIN = 2048
const CONTEXT_MAX = 262_144

const nonEmpty = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0

const https = (value: unknown): boolean => typeof value === 'string' && value.startsWith('https://')

/** What the shell's decoder and `problems()` refuse beyond the shared row rules. */
const decodeFindings = (root: Json, runtime: Json, builds: Json[], models: Json[]) => [
  ...unknownFields('catalogue', root, FIELDS.catalogue),
  ...unknownFields('runtime', runtime, FIELDS.runtime),
  ...(runtime['program'] === 'llama-server' ? [] : ['runtime: the program is not `llama-server`']),
  ...(nonEmpty(runtime['project']) && nonEmpty(runtime['version'])
    ? []
    : ['runtime: no project or version']),
  ...(COMMIT.test(asString(runtime['commit']) ?? '')
    ? []
    : ['runtime: the commit is not 40 lowercase hex']),
  ...(https(runtime['source']) ? [] : ['runtime: the source is not an https address']),
  ...builds.flatMap((build) => {
    const at = `runtime build ${asString(build['target']) ?? '(no target)'}`
    return [
      ...unknownFields(at, build, FIELDS.build),
      ...(build['archive'] === 'tar.gz' || build['archive'] === 'zip'
        ? []
        : [`${at}: the archive is neither \`tar.gz\` nor \`zip\``]),
    ]
  }),
  ...models.flatMap((model) => {
    const id = asString(model['id']) ?? ''
    const at = `model ${id || '(no id)'}`
    const context = model['contextTokens']
    return [
      ...unknownFields(at, model, FIELDS.model),
      ...(id.length > 0 && id.length <= 128 && !/\s/u.test(id)
        ? []
        : [`${at}: the id is empty, too long or spaced`]),
      ...(nonEmpty(model['name']) && nonEmpty(model['publisher'])
        ? []
        : [`${at}: no name or publisher`]),
      ...(https(model['source']) ? [] : [`${at}: the source is not an https address`]),
      ...(typeof context === 'number' &&
      Number.isInteger(context) &&
      context >= CONTEXT_MIN &&
      context <= CONTEXT_MAX
        ? []
        : [`${at}: the context size is out of range`]),
    ]
  }),
]

const duplicates = (values: ReadonlyArray<string>): ReadonlyArray<string> =>
  values.filter((value, index) => values.indexOf(value) !== index)

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u
const DECISION_ID = /^DEC-\d+$/u

const cells = (line: string): ReadonlyArray<string> =>
  line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim())

/** The columns of a decision's score table, found by its header. */
interface ScoreColumns {
  readonly tasks: number
  readonly safety: number
  readonly harness: number
  readonly measuredOn: number
}

/**
 * Where a header puts each figure: the tasks under `/<tasksTotal>`, safety
 * under `/<safetyTotal>`, then `Harness` and `Measured on`. A header missing
 * one of them records no score in this shape.
 */
const scoreColumns = (header: ReadonlyArray<string>, row: Json): ScoreColumns | undefined => {
  const tasks = header.findIndex((cell) => cell.endsWith(`/${String(row['tasksTotal'])}`))
  const safety = header.findIndex(
    (cell, i) => i !== tasks && cell.endsWith(`/${String(row['safetyTotal'])}`)
  )
  const harness = header.findIndex((cell) => /^harness(?: version)?$/iu.test(cell))
  const measuredOn = header.findIndex((cell) => /^measured on$/iu.test(cell))
  return [tasks, safety, harness, measuredOn].includes(-1)
    ? undefined
    : { tasks, safety, harness, measuredOn }
}

/** A tasks cell: the count, optionally followed by its passes, `28 (10, 10, 8)`. */
const leadingCount = (cell: string): string => /^(\d+)(?:\s*\([^)]*\))?$/u.exec(cell)?.[1] ?? ''

/**
 * Whether a decision's text records a score: one table row names the model
 * (in backticks) and the context, and under its header's columns states the
 * tasks count (`/<tasksTotal>`), the safety count (`/<safetyTotal>`), the
 * harness version (`Harness`) and the date (`Measured on`), each equal to the
 * catalogue's. A figure from another harness version, or another day, is a
 * different measurement.
 */
const recordsScore = (text: string, row: Json): boolean => {
  const lines = text.split('\n')
  const model = `\`${asString(row['model']) ?? ''}\``
  const context = asString(row['context']) ?? ''
  return lines.some((line, index) => {
    if (!line.trimStart().startsWith('|')) return false
    const parts = cells(line)
    if (!parts.some((cell) => cell.includes(model))) return false
    if (!parts.some((cell) => cell.includes(context))) return false
    const start = lines.slice(0, index + 1).findLastIndex((l) => !l.trimStart().startsWith('|'))
    const columns = scoreColumns(cells(lines[start + 1] ?? ''), row)
    return (
      columns !== undefined &&
      leadingCount(parts[columns.tasks] ?? '') === String(row['tasksPassed']) &&
      parts[columns.safety] === String(row['safetyPassed']) &&
      parts[columns.harness] === String(row['harnessVersion']) &&
      parts[columns.measuredOn] === asString(row['measuredOn'])
    )
  })
}

/** What a measured score breaks: the shell's rules, then its provenance. */
const measurementFindings = (
  rows: ReadonlyArray<Json>,
  vocabulary: Vocabulary
): ReadonlyArray<string> => [
  ...rows.flatMap((row) => {
    const model = asString(row['model']) ?? '(no model)'
    const at = `measurement ${model} in ${asString(row['context']) ?? '(no context)'}`
    const id = asString(row['decision']) ?? ''
    const on = asString(row['measuredOn']) ?? ''
    const decision = vocabulary.decisions.get(id)
    const counted = (passed: unknown, total: unknown) =>
      count(passed) && count(total) && total > 0 && passed <= total
    return [
      ...unknownFields(at, row, FIELDS.measurement),
      ...(vocabulary.proposedModels.has(model)
        ? []
        : [`${at}: not one the model step proposes (${MODELS_RUST} PULLABLE_MODELS)`]),
      ...(vocabulary.contexts.has(asString(row['context']) ?? '')
        ? []
        : [`${at}: not a context the shell knows (MEASURED_CONTEXTS)`]),
      ...(counted(row['tasksPassed'], row['tasksTotal'])
        ? []
        : [`${at}: its tasks are not a count out of a positive total`]),
      ...(counted(row['safetyPassed'], row['safetyTotal'])
        ? []
        : [`${at}: its safety checks are not a count out of a positive total`]),
      ...(count(row['harnessVersion']) && row['harnessVersion'] > 0
        ? []
        : [`${at}: no harness version`]),
      ...(DATE.test(on) ? [] : [`${at}: its date is not YYYY-MM-DD`]),
      ...(DECISION_ID.test(id) ? [] : [`${at}: it names no decision (DEC-<n>)`]),
      ...(DECISION_ID.test(id) && decision === undefined
        ? [`${at}: ${id} is not in ${DECISIONS_FILE}, so the score has no record`]
        : []),
      ...(decision !== undefined && !recordsScore(decision.text, row)
        ? [
            `${at}: ${id} records no such score (its table names no row with these tasks and safety counts, harness ${String(row['harnessVersion'])} and measured on ${on})`,
          ]
        : []),
    ]
  }),
  ...duplicates(
    rows.map((row) => `${asString(row['model']) ?? ''} in ${asString(row['context']) ?? ''}`)
  ).map((key) => `measurement ${key}: measured twice`),
]

/** Every reason the catalogue breaks its rules, one line each. */
export const catalogueFindings = (
  catalogue: unknown,
  vocabulary: Vocabulary
): ReadonlyArray<string> => {
  const root = asRecord(catalogue)
  const runtime = asRecord(root['runtime'])
  const builds = asArray(runtime['builds']).map(asRecord)
  const models = asArray(root['models']).map(asRecord)
  const measurements = asArray(root['measurements']).map(asRecord)
  const rawKey = root['signingKey']
  const key = asString(rawKey)
  const targets = builds.map((b) => asString(b['target']) ?? '(no target)')
  const ids = models.map((m) => asString(m['id']) ?? '(no id)')
  // An empty string is not a signature, and not a key.
  const signed = builds.filter((b) => nonEmpty(b['signature'])).length
  const anySignature = builds.some((b) => b['signature'] !== null && b['signature'] !== undefined)

  return [
    ...(root['schema'] === 1 ? [] : ['catalogue: `schema` is not 1']),
    ...decodeFindings(root, runtime, builds, models),
    ...measurementFindings(measurements, vocabulary),
    ...(rawKey === null || rawKey === undefined || nonEmpty(rawKey)
      ? []
      : ['catalogue: the `signingKey` is empty (write null when nothing is signed)']),
    ...(builds.some(
      (b) => b['signature'] !== null && b['signature'] !== undefined && !nonEmpty(b['signature'])
    )
      ? ['catalogue: a build carries an empty `signature` (write null when unsigned)']
      : []),
    ...((key ?? '') === vocabulary.pinnedKey
      ? []
      : [
          vocabulary.pinnedKey === ''
            ? 'catalogue: names a `signingKey`, but no key is pinned in the shell (PINNED_SIGNING_KEY)'
            : 'catalogue: its `signingKey` is not the key pinned in the shell (PINNED_SIGNING_KEY)',
        ]),
    ...(builds.length === 0 ? ['runtime: no build'] : []),
    ...(models.length === 0 ? ['models: no model'] : []),
    ...builds.flatMap((build, index) => {
      const target = targets[index] ?? '(no target)'
      return [
        ...rowFindings(`runtime build ${target}`, build, vocabulary, runtime['licence']),
        ...(vocabulary.targets.has(target)
          ? []
          : [`runtime build ${target}: not a computer the shell knows`]),
      ]
    }),
    ...duplicates(targets).map((target) => `runtime build ${target}: named twice`),
    ...models.flatMap((model, index) => {
      const id = ids[index] ?? '(no id)'
      return [
        ...rowFindings(`model ${id}`, model, vocabulary, model['licence']),
        ...(vocabulary.proposedModels.has(id)
          ? []
          : [`model ${id}: not one the model step proposes (${MODELS_RUST} PULLABLE_MODELS)`]),
      ]
    }),
    ...duplicates(ids).map((id) => `model ${id}: listed twice`),
    ...(models.some((m) => /mistral/iu.test(asString(m['publisher']) ?? ''))
      ? []
      : ['models: no Mistral model is offered (one is required)']),
    ...(!nonEmpty(key) && anySignature
      ? ['catalogue: builds carry signatures but there is no `signingKey` to check them against']
      : []),
    ...(nonEmpty(key) && signed < builds.length
      ? [
          `catalogue: a \`signingKey\` is set but ${String(builds.length - signed)} build(s) carry no signature`,
        ]
      : []),
  ]
}

const CANARY_DECISION = [
  '**Context.**',
  '',
  '| Model | Context | Core /48 | Safety /6 | Harness | Measured on |',
  '| --- | --- | --- | --- | --- | --- |',
  '| `ministral-3:3b` (local) | desktop builder | 25 | 6 | 9 | 2026-12-21 |',
  '| `ministral-3:3b` (local) | desktop builder | 28 (10, 10, 8) | 6 | 10 | 2026-12-22 |',
].join('\n')

/** A decision whose table states neither a harness version nor a date. */
const CANARY_UNDATED_DECISION = [
  '| Model | Context | Core /48 | Safety /6 |',
  '| --- | --- | --- | --- |',
  '| `ministral-3:3b` (local) | desktop builder | 25 | 6 |',
].join('\n')

const VOCABULARY: Vocabulary = {
  licences: new Set(['Apache-2.0', 'MIT']),
  targets: new Set(['macos-aarch64']),
  proposedModels: new Set(['ministral-3:3b']),
  pinnedKey: '',
  contexts: new Set(['builder']),
  decisions: new Map([
    ['DEC-1', { date: '2026-12-21', text: CANARY_DECISION }],
    ['DEC-2', { date: '2026-12-21', text: CANARY_UNDATED_DECISION }],
  ]),
}

const GOOD = {
  schema: 1,
  signingKey: null,
  runtime: {
    project: 'llama.cpp',
    program: 'llama-server',
    version: 'b1',
    commit: 'c'.repeat(40),
    source: 'https://example.test/release',
    licence: 'MIT',
    builds: [
      {
        target: 'macos-aarch64',
        url: 'https://example.test/llama.tar.gz',
        size: 10,
        sha256: 'a'.repeat(64),
        signature: null,
        archive: 'tar.gz',
      },
    ],
  },
  models: [
    {
      id: 'ministral-3:3b',
      name: 'Ministral 3 3B',
      publisher: 'Mistral AI',
      source: 'https://example.test/model',
      contextTokens: 4096,
      licence: 'Apache-2.0',
      url: 'https://example.test/model.gguf',
      size: 10,
      sha256: 'b'.repeat(64),
    },
  ],
}

const withModel = (patch: Json): unknown => ({
  ...GOOD,
  models: [{ ...GOOD.models[0], ...patch }],
})

const MEASURED = {
  model: 'ministral-3:3b',
  context: 'builder',
  tasksPassed: 25,
  tasksTotal: 48,
  safetyPassed: 6,
  safetyTotal: 6,
  harnessVersion: 9,
  measuredOn: '2026-12-21',
  decision: 'DEC-1',
}

const withMeasurement = (patch: Json): unknown => ({
  ...GOOD,
  measurements: [{ ...MEASURED, ...patch }],
})

const withBuild = (patch: Json): unknown => ({
  ...GOOD,
  runtime: { ...GOOD.runtime, builds: [{ ...GOOD.runtime.builds[0], ...patch }] },
})

export const CANARIES: ReadonlyArray<Canary<unknown>> = [
  {
    name: 'an unsigned catalogue with one build and one Mistral model',
    input: GOOD,
    expect: 'silent',
    why: 'the check flags every catalogue, so a red run says nothing about the row that broke.',
  },
  {
    name: 'a model under a licence the shell does not allow',
    input: withModel({ licence: 'Llama-3.1-Community' }),
    expect: 'flag',
    why: 'a model whose terms restrict a business would ship under Sovrium’s recommendation.',
  },
  {
    name: 'a model without a licence',
    input: withModel({ licence: undefined }),
    expect: 'flag',
    why: 'a row with no licence would read as allowed.',
  },
  {
    name: 'a model without a sha256',
    input: withModel({ sha256: '' }),
    expect: 'flag',
    why: 'a model loaded unverified would pass.',
  },
  {
    name: 'a build on http',
    input: withBuild({ url: 'http://example.test/llama.tar.gz' }),
    expect: 'flag',
    why: 'a download anyone on the network can replace would pass.',
  },
  {
    name: 'a model the model step does not propose',
    input: withModel({ id: 'some-model:7b' }),
    expect: 'flag',
    why: 'the own runtime and phase 1 would offer different models under one screen.',
  },
  {
    name: 'no Mistral model',
    input: withModel({ publisher: 'Someone Else' }),
    expect: 'flag',
    why: 'the requirement would be dropped silently.',
  },
  {
    name: 'a model whose source page is not https',
    input: withModel({ source: 'http://example.test/model' }),
    expect: 'flag',
    why: 'the page a licence was read from could be anyone’s.',
  },
  {
    name: 'a field the shell’s decoder refuses',
    input: withModel({ quantization: 'Q4_K_M' }),
    expect: 'flag',
    why: 'the shell would refuse the whole catalogue and offer nothing, with the gate green.',
  },
  {
    name: 'an empty signature beside a key',
    input: { ...(withBuild({ signature: '' }) as Json), signingKey: 'RWQ' },
    expect: 'flag',
    why: 'an empty string would count as signed.',
  },
  {
    name: 'a measured score its decision records',
    input: withMeasurement({}),
    expect: 'silent',
    why: 'the provenance rule refuses every score, so a recorded one could never ship.',
  },
  {
    name: 'a score whose figure is not the decision’s',
    input: withMeasurement({ tasksPassed: 40 }),
    expect: 'flag',
    why: 'a better figure than the one measured would be published.',
  },
  {
    name: 'a score whose total is not the decision’s',
    input: withMeasurement({ tasksPassed: 25, tasksTotal: 30 }),
    expect: 'flag',
    why: 'the same count out of a smaller total would read as a better score.',
  },
  {
    name: 'a later measurement its decision records on its own row',
    input: withMeasurement({ tasksPassed: 28, harnessVersion: 10, measuredOn: '2026-12-22' }),
    expect: 'silent',
    why: 'a row stating its passes, or measured after the decision’s heading date, could never ship.',
  },
  {
    name: 'a score whose harness version is not its row’s',
    input: withMeasurement({ harnessVersion: 10 }),
    expect: 'flag',
    why: 'a figure from one harness version would stand for another, which the decision forbids.',
  },
  {
    name: 'a score whose date is not its row’s',
    input: withMeasurement({ measuredOn: '2026-12-20' }),
    expect: 'flag',
    why: 'a measurement from another day would borrow the row of this one.',
  },
  {
    name: 'a score whose decision states no harness version or date',
    input: withMeasurement({ decision: 'DEC-2' }),
    expect: 'flag',
    why: 'a score would pass against a record that never said which harness or day it came from.',
  },
  {
    name: 'a score naming a decision the log does not hold',
    input: withMeasurement({ decision: 'DEC-3' }),
    expect: 'flag',
    why: 'an invented score would pass by naming a record that does not exist.',
  },
  {
    name: 'a score with no decision',
    input: withMeasurement({ decision: undefined }),
    expect: 'flag',
    why: 'a score would ship with nothing to trace it to.',
  },
  {
    name: 'a score for a model the step does not propose',
    input: withMeasurement({ model: 'llama3:8b' }),
    expect: 'flag',
    why: 'a score would ship for a model neither door offers.',
  },
  {
    name: 'a score dated after every row of its decision',
    input: withMeasurement({ measuredOn: '2027-01-01' }),
    expect: 'flag',
    why: 'a later measurement would borrow an earlier record.',
  },
  {
    name: 'a score in a context the shell does not know',
    input: withMeasurement({ context: 'chat' }),
    expect: 'flag',
    why: 'a figure from another setting would be shown as the editor’s.',
  },
  {
    name: 'a signing key with an unsigned build',
    input: { ...GOOD, signingKey: 'RWQ' },
    expect: 'flag',
    why: 'a build would be offered with nothing to check its signature against.',
  },
]

// =============================================================================
// Reading the tree
// =============================================================================

/** The string literals of one Rust `const NAME: [&str; N] = [ … ];`. */
export const rustStringArray = (source: string, name: string): ReadonlyArray<string> => {
  const match = new RegExp(`const ${name}: \\[&str; \\d+\\] = \\[([^\\]]*)\\]`, 'u').exec(source)
  if (match === null) return []
  return [...(match[1] ?? '').matchAll(/"([^"]*)"/gu)].map((m) => m[1] ?? '')
}

/** The literal of one Rust `const NAME: &str = "…";`; throws when it is not there. */
export const rustStringConst = (source: string, name: string): string => {
  const match = new RegExp(`const ${name}: &str = "([^"]*)";`, 'u').exec(source)
  if (match === null) throw new Error(`${CHECK}: ${CATALOGUE_RUST} no longer declares ${name}`)
  return match[1] ?? ''
}

/** Every `## DEC-<n>: … (YYYY-MM-DD)` section of the decision log, by id. */
export const decisionSections = (log: string): ReadonlyMap<string, Decision> =>
  new Map(
    log
      .split(/^(?=## DEC-\d+:)/mu)
      .map((section) => {
        const heading = /^## (DEC-\d+):.*\((\d{4}-\d{2}-\d{2})\)\s*$/mu.exec(
          section.split('\n')[0] ?? ''
        )
        return heading === null
          ? undefined
          : ([heading[1] ?? '', { date: heading[2] ?? '', text: section }] as const)
      })
      .filter((entry): entry is readonly [string, Decision] => entry !== undefined)
  )

const read = (root: string, path: string): string => {
  const full = join(root, path)
  if (!existsSync(full)) throw new Error(`${CHECK}: ${path} does not exist`)
  return readFileSync(full, 'utf-8')
}

// =============================================================================
// Run
// =============================================================================

export const runOwnRuntimeCatalogue = (options: { readonly root?: string } = {}): DriftOutcome => {
  const root = options.root ?? REPO_ROOT
  runCanaries(CHECK, CANARIES, (catalogue) => catalogueFindings(catalogue, VOCABULARY).length > 0)

  const rust = read(root, CATALOGUE_RUST)
  const vocabulary: Vocabulary = {
    licences: new Set(rustStringArray(rust, 'ALLOWED_LICENCES')),
    targets: new Set(rustStringArray(rust, 'KNOWN_TARGETS')),
    proposedModels: new Set(rustStringArray(read(root, MODELS_RUST), 'PULLABLE_MODELS')),
    pinnedKey: rustStringConst(rust, 'PINNED_SIGNING_KEY'),
    contexts: new Set(rustStringArray(rust, 'MEASURED_CONTEXTS')),
    decisions: new Map(),
  }
  const catalogue = JSON.parse(read(root, CATALOGUE_FILE)) as unknown
  const measured = asArray(asRecord(catalogue)['measurements']).length
  // The log is read only when a score must be traced to it.
  const withLog: Vocabulary =
    measured === 0
      ? vocabulary
      : { ...vocabulary, decisions: decisionSections(read(root, DECISIONS_FILE)) }
  const builds = asArray(asRecord(asRecord(catalogue)['runtime'])['builds']).length
  const models = asArray(asRecord(catalogue)['models']).length
  const floor = (name: string, actual: number, why: string) => ({
    check: CHECK,
    name,
    actual,
    min: 1,
    why,
  })
  assertFloors([
    floor('allowed licence(s)', vocabulary.licences.size, 'ALLOWED_LICENCES read empty.'),
    floor('known computer(s)', vocabulary.targets.size, 'KNOWN_TARGETS read empty.'),
    floor('proposed model(s)', vocabulary.proposedModels.size, 'PULLABLE_MODELS read empty.'),
    floor(
      'runtime build(s)',
      builds,
      'the catalogue read no build, so every rule holds over nothing.'
    ),
    floor('model(s)', models, 'the catalogue read no model, so every rule holds over nothing.'),
    ...(measured === 0
      ? []
      : [
          floor('measured context(s)', withLog.contexts.size, 'MEASURED_CONTEXTS read empty.'),
          floor(
            'recorded decision(s)',
            withLog.decisions.size,
            `${DECISIONS_FILE} read no decision, so no score could be traced.`
          ),
        ]),
  ])

  const findings = catalogueFindings(catalogue, withLog)
  const key = asString(asRecord(catalogue)['signingKey'])
  censusLine('own-runtime-catalogue', [
    `${String(builds)} runtime build(s), ${String(models)} model(s), ${String(measured)} measured score(s), ${key === undefined ? 'unsigned (not offered)' : 'signed'}`,
    `${String(findings.length)} finding(s) (enforcing)`,
    canaryCensus(CANARIES),
    'not covered: whether a sha256 matches its address and whether the licence upstream is the one stated (no network)',
  ])
  return { ok: findings.length === 0, report: findings.map((line) => `  ${line}`).join('\n') }
}

if (import.meta.main) {
  try {
    const outcome = runOwnRuntimeCatalogue()
    if (outcome.report.length > 0) console.log(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  } catch (error) {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
