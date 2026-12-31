/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The behaviour scenario file: what a capture campaign is allowed to say, decoded.
 *
 * Scenarios are DATA (`scenarios.json` beside the stories they describe), so the
 * runner can only ever do what this vocabulary names. The vocabulary is CLOSED:
 * a step is an object with exactly one key, that key is a step kind from
 * {@link STEP_KINDS}, and its payload is decoded with excess properties refused.
 * A typo is a decode error naming the scenario, the step list, the index and
 * the key — never a step that silently does nothing.
 *
 * Two rules sit above the per-step shapes, because no single step can see them:
 *
 * - **A fault is never captured unnamed.** Once an `intercept`, `offline` or
 *   `expireSession` step is in force (and until `clearIntercepts` / `offline:
 *   false`), every `shot` must carry `fault`. The record of a 500 that reads as
 *   a happy-path shot is worse than no record.
 * - **`setup` mutates, `steps` photograph.** `setup` runs once per host and
 *   dataset in a desktop light context, so a `shot` there is refused; `request`
 *   (an API call with the role's cookies) is refused anywhere else, because a
 *   replayed mutation per matrix cell is exactly what `setup` exists to avoid.
 *
 * Pure: no browser, no filesystem. `scenario-schema.test.ts` holds every rule.
 */

import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'
import type { AiMockSeed } from './ai-mock'

export const SCHEMES = ['light', 'dark'] as const
export type Scheme = (typeof SCHEMES)[number]

export const VIEWPORT_NAMES = ['desktop', 'tablet', 'mobile'] as const
export type ViewportName = (typeof VIEWPORT_NAMES)[number]

export const DATASETS = ['empty', 'seeded'] as const
export type Dataset = (typeof DATASETS)[number]

/** What a `forEach` scenario is replayed over, one item at a time. */
export const FOR_EACH_SOURCES = ['consoleRoutes', 'appPages', 'consoleSources'] as const
export type ForEach = (typeof FOR_EACH_SOURCES)[number]

/**
 * The parts of a `consoleRoutes` walk. An unknown kind fails to decode rather
 * than silently walking nothing.
 */
export const ROUTE_KINDS = ['static', 'components'] as const
export type RouteKind = (typeof ROUTE_KINDS)[number]

/** The fault template a `consoleSources` scenario expands into, per (page, source) pair. */
export const SOURCE_FAULTS = [
  'source-500',
  'source-loading',
  'source-empty',
  'source-network',
  'source-429',
  'source-404',
] as const
export type SourceFault = (typeof SOURCE_FAULTS)[number]

/** The macro registry: what the step vocabulary cannot express on its own. */
export const MACROS = ['openPalette', 'openNavDrawer', 'closeOverlays', 'scrollTo'] as const
export type Macro = (typeof MACROS)[number]

/** Shared capture-host groups: pages every host serves alike, under `captures/_shared/<group>/<host>/<dataset>/`. */
export const SHARED_GROUPS = ['auth', 'developers', 'account'] as const
export type SharedGroup = (typeof SHARED_GROUPS)[number]

/** How a fault shot is judged: what it waits for, and what counts as proof. */
export type FaultKind = 'loading' | 'error' | 'empty' | 'network' | 'session'

/** Exactly one locator. `css` / `testId` first: an accessible name breaks under FR. */
export type Target =
  | { readonly css: string }
  | { readonly testId: string }
  | { readonly role: string; readonly name?: string }
  | { readonly text: string }

export interface ShotStep {
  readonly kind: 'shot'
  readonly state: string
  readonly mode: 'full' | 'viewport'
  readonly crop?: { readonly selector: string; readonly pad?: number }
  readonly mask?: readonly string[]
  readonly only?: {
    readonly viewports?: readonly ViewportName[]
    readonly schemes?: readonly Scheme[]
  }
  readonly fault?: string
}

export type InterceptMatch = string | { readonly source: string }

/**
 * What an `upload` step sends: a synthesised file (`synth`, the smallest valid
 * one of its kind) or a committed FIXTURE (`fixture`, a path relative to
 * `behaviour/`, for a page whose next state depends on the file's columns or
 * rows — a CSV import's column mapping). A fixture never leaves `behaviour/`.
 */
export type UploadFile =
  | { readonly name: string; readonly synth: 'png' | 'pdf' | 'csv' }
  | { readonly name: string; readonly fixture: string }

export type Step =
  | { readonly kind: 'goto'; readonly path: string; readonly expectStatus?: number }
  | { readonly kind: 'click' | 'hover' | 'check'; readonly target: Target }
  | { readonly kind: 'select' | 'fill'; readonly target: Target; readonly value: string }
  | { readonly kind: 'press'; readonly key: string; readonly target?: Target }
  | {
      readonly kind: 'upload'
      readonly target: Target
      readonly file: UploadFile
    }
  | {
      readonly kind: 'waitFor'
      readonly target: Target
      readonly state?: 'visible' | 'hidden' | 'attached' | 'detached'
      readonly timeoutMs?: number
    }
  | {
      readonly kind: 'waitForResponse'
      readonly match: string
      readonly status?: number
      readonly timeoutMs?: number
    }
  | { readonly kind: 'waitForUrl'; readonly match: string; readonly timeoutMs?: number }
  | {
      readonly kind: 'request'
      readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
      readonly path: string
      readonly body?: unknown
      readonly expectStatus?: number
    }
  | { readonly kind: 'use'; readonly macro: Macro; readonly target?: Target }
  | {
      readonly kind: 'intercept'
      readonly match: InterceptMatch
      readonly method?: string
      readonly status?: number
      readonly abort?: boolean
      readonly delay?: number
      readonly body?: unknown
      readonly times?: number
    }
  | { readonly kind: 'clearIntercepts' }
  | { readonly kind: 'offline'; readonly on: boolean }
  | { readonly kind: 'expireSession'; readonly mode: 'cookies' | 'revoke' }
  | {
      /**
       * Open the first link in the newest mail to `to` whose href CONTAINS
       * `matching` (a literal substring, never a regex), read from Mailpit
       * (`--smtp mailpit`). The link's origin is rewritten to the host under
       * capture.
       */
      readonly kind: 'mailLink'
      readonly to: string
      readonly matching: string
      readonly timeoutMs?: number
    }
  /**
   * Remember the current URL (path + query) as `$captured.<as>` — or, with
   * `param`, only that query parameter's value — for a later `goto`.
   */
  | { readonly kind: 'captureUrl'; readonly as: string; readonly param?: string }
  /** Wait until ANY of the targets reaches the state; the record names the one that did. */
  | {
      readonly kind: 'waitForAny'
      readonly targets: readonly Target[]
      readonly state?: 'visible' | 'hidden' | 'attached' | 'detached'
      readonly timeoutMs?: number
    }
  /** Setup-only: set the role's console language (`POST /api/auth/update-user`). */
  | { readonly kind: 'setLanguage'; readonly language: string }
  /**
   * Setup-only: sign the setup's session in as one SEEDED account, by email,
   * with the run's seed password — the later steps of the same setup act as
   * that person. `as` names a role, so it reaches only a role's first account.
   */
  | { readonly kind: 'signIn'; readonly email: string }
  /**
   * Setup-only: script the AI mock's next answer (`--ai mock`): text, or a
   * tool-call turn. Seeds are matched in order; `once` answers one request.
   */
  | { readonly kind: 'aiMock'; readonly seed: AiMockSeed }
  /**
   * Setup-only: wait `ms` of real time before the next step, for a limit the
   * engine counts on the real clock (a form takes ten answers a minute from one
   * submitter). `reason` is required, so a pause never reads as a guess at a
   * race; at most {@link MAX_PAUSE_MS}.
   */
  | { readonly kind: 'pause'; readonly ms: number; readonly reason: string }
  | ShotStep

export type StepKind = Step['kind']

export interface Matrix {
  readonly viewports: readonly ViewportName[]
  readonly schemes: readonly Scheme[]
}

export interface Scenario {
  readonly id: string
  /** `anonymous`, `admin`, `viewer`, or a role named in the host's `seed/users.yaml`. */
  readonly as: string
  readonly datasets?: readonly Dataset[]
  readonly context?: {
    readonly locale?: string
    readonly storage?: Readonly<Record<string, string>>
  }
  readonly setup: readonly Step[]
  readonly steps: readonly Step[]
  readonly repeatSideEffects?: boolean
  readonly forEach?: ForEach
  /**
   * `forEach: { consoleRoutes: { include } }`: which parts of the console walk
   * this scenario takes. The bare string `"consoleRoutes"` means every part.
   * The component pages are host-specific.
   */
  readonly routesInclude?: readonly RouteKind[]
  readonly faults?: readonly SourceFault[]
  readonly matrix?: Matrix
  readonly faultMatrix?: Matrix
  readonly shared?: SharedGroup
  /** Skip (never fail) the scenario on a host that cannot meet these. */
  readonly requires?: ScenarioRequires
  /** Console scenarios run before the host's app scenarios unless `after-app`. */
  readonly phase?: 'before-app' | 'after-app'
}

export interface ScenarioRequires {
  readonly roles?: readonly string[]
  readonly records?: readonly { readonly table: string; readonly key: string }[]
  readonly hosts?: readonly string[]
}

export interface ScenarioFile {
  readonly matrix: Matrix
  readonly faultMatrix?: Matrix
  readonly scenarios: readonly Scenario[]
}

/** A scenario file that does not decode. The message names WHERE, always. */
export class ScenarioDecodeError extends Error {
  override readonly name = 'ScenarioDecodeError'
}

// ---------------------------------------------------------------------------
// Payload schemas
// ---------------------------------------------------------------------------

const NonEmpty = Schema.String.pipe(Schema.check(Schema.isMinLength(1)))
const Status = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 100, maximum: 599 })))
const Millis = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)))
/** The longest `pause`: one rate-limit window and change, never a minutes-long wait. */
export const MAX_PAUSE_MS = 90_000

const Kebab = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)))

const MatrixSchema = Schema.Struct({
  viewports: Schema.Array(Schema.Literals(VIEWPORT_NAMES)).pipe(
    Schema.check(Schema.isMinLength(1))
  ),
  schemes: Schema.Array(Schema.Literals(SCHEMES)).pipe(Schema.check(Schema.isMinLength(1))),
})

const ShotPayload = Schema.Struct({
  state: Kebab,
  mode: Schema.Literals(['full', 'viewport']),
  crop: Schema.optional(Schema.Struct({ selector: NonEmpty, pad: Schema.optional(Millis) })),
  mask: Schema.optional(Schema.Array(NonEmpty)),
  only: Schema.optional(
    Schema.Struct({
      viewports: Schema.optional(Schema.Array(Schema.Literals(VIEWPORT_NAMES))),
      schemes: Schema.optional(Schema.Array(Schema.Literals(SCHEMES))),
    })
  ),
  fault: Schema.optional(Kebab),
})

const TargetPayload = Schema.Union([
  Schema.Struct({ css: NonEmpty }),
  Schema.Struct({ testId: NonEmpty }),
  Schema.Struct({ role: NonEmpty, name: Schema.optional(NonEmpty) }),
  Schema.Struct({ text: NonEmpty }),
])

const AiMockPayload = Schema.Struct({
  pattern: NonEmpty,
  response: Schema.optional(Schema.String),
  toolCalls: Schema.optional(
    Schema.Array(
      Schema.Struct({ name: NonEmpty, arguments: Schema.Record(Schema.String, Schema.Unknown) })
    ).pipe(Schema.check(Schema.isMinLength(1)))
  ),
  once: Schema.optional(Schema.Boolean),
})

const InterceptPayload = Schema.Struct({
  match: Schema.Union([NonEmpty, Schema.Struct({ source: NonEmpty })]),
  method: Schema.optional(NonEmpty),
  status: Schema.optional(Status),
  abort: Schema.optional(Schema.Boolean),
  delay: Schema.optional(Millis),
  body: Schema.optional(Schema.Unknown),
  times: Schema.optional(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))),
})

const ScenarioHead = Schema.Struct({
  id: Kebab,
  as: NonEmpty,
  datasets: Schema.optional(Schema.Array(Schema.Literals(DATASETS))),
  context: Schema.optional(
    Schema.Struct({
      locale: Schema.optional(NonEmpty),
      storage: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    })
  ),
  setup: Schema.optional(Schema.Array(Schema.Unknown)),
  steps: Schema.Array(Schema.Unknown),
  repeatSideEffects: Schema.optional(Schema.Boolean),
  forEach: Schema.optional(
    Schema.Union([
      Schema.Literals(FOR_EACH_SOURCES),
      Schema.Struct({
        consoleRoutes: Schema.Struct({
          include: Schema.Array(Schema.Literals(ROUTE_KINDS)).pipe(
            Schema.check(Schema.isMinLength(1))
          ),
        }),
      }),
    ])
  ),
  faults: Schema.optional(Schema.Array(Schema.Literals(SOURCE_FAULTS))),
  matrix: Schema.optional(MatrixSchema),
  faultMatrix: Schema.optional(MatrixSchema),
  shared: Schema.optional(Schema.Literals(SHARED_GROUPS)),
  requires: Schema.optional(
    Schema.Struct({
      roles: Schema.optional(Schema.Array(NonEmpty)),
      records: Schema.optional(Schema.Array(Schema.Struct({ table: NonEmpty, key: NonEmpty }))),
      hosts: Schema.optional(Schema.Array(Kebab)),
    })
  ),
  phase: Schema.optional(Schema.Literals(['before-app', 'after-app'])),
})

const FileHead = Schema.Struct({
  matrix: MatrixSchema,
  faultMatrix: Schema.optional(MatrixSchema),
  scenarios: Schema.Array(Schema.Unknown).pipe(Schema.check(Schema.isMinLength(1))),
})

/** `SchemaError(Expected string\n  at ["path"])` → `Expected string at ["path"]`. */
const formatIssue = (error: unknown): string =>
  String(error)
    .replace(/^SchemaError\(/, '')
    .replace(/\)$/, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(' ')

const decodeWith = <A>(schema: Schema.Codec<A, unknown>, value: unknown, where: string): A => {
  const result = Schema.decodeUnknownResult(schema, { onExcessProperty: 'error' })(value)
  if (Result.isFailure(result))
    throw new ScenarioDecodeError(`${where}: ${formatIssue(result.failure)}`)
  return result.success
}

const target = (value: unknown, where: string): Target =>
  decodeWith(TargetPayload as Schema.Codec<Target, unknown>, value, `${where}.target`)

const struct = <F extends Schema.Struct.Fields>(fields: F) => Schema.Struct(fields)

/**
 * Exactly one of `synth` and `fixture`. A fixture is a plain relative path
 * inside `behaviour/`: no absolute path, no `..` segment, forward slashes only.
 */
const uploadFile = (
  file: {
    readonly name: string
    readonly synth?: 'png' | 'pdf' | 'csv' | undefined
    readonly fixture?: string | undefined
  },
  where: string
): UploadFile => {
  const { name, synth, fixture } = file
  if (synth !== undefined && fixture === undefined) return { name, synth }
  if (fixture === undefined || synth !== undefined)
    throw new ScenarioDecodeError(`${where}: exactly one of "synth" and "fixture" is required`)
  if (fixture.startsWith('/') || fixture.includes('\\') || fixture.split('/').includes('..'))
    throw new ScenarioDecodeError(
      `${where}.fixture: "${fixture}" must be a relative path inside behaviour/ (no "/" prefix, no "..", no "\\")`
    )
  return { name, fixture }
}

// One decoder per step kind. The table IS the closed vocabulary: a key absent
// here is an unknown step, and the error lists every key that exists.
const STEP_DECODERS: Readonly<Record<StepKind, (payload: unknown, where: string) => Step>> = {
  goto: (p, w) => ({
    kind: 'goto',
    ...decodeWith(struct({ path: NonEmpty, expectStatus: Schema.optional(Status) }), p, w),
  }),
  click: (p, w) => ({ kind: 'click', target: target(field(p, 'target', w), w) }),
  hover: (p, w) => ({ kind: 'hover', target: target(field(p, 'target', w), w) }),
  check: (p, w) => ({ kind: 'check', target: target(field(p, 'target', w), w) }),
  select: (p, w) => targetAndValue('select', p, w),
  fill: (p, w) => targetAndValue('fill', p, w),
  press: (p, w) => {
    const { key, target: t } = decodeWith(
      struct({ key: NonEmpty, target: Schema.optional(Schema.Unknown) }),
      p,
      w
    )
    return { kind: 'press', key, ...(t === undefined ? {} : { target: target(t, w) }) }
  },
  upload: (p, w) => {
    const { target: t, file } = decodeWith(
      struct({
        target: Schema.Unknown,
        file: struct({
          name: NonEmpty,
          synth: Schema.optional(Schema.Literals(['png', 'pdf', 'csv'])),
          fixture: Schema.optional(NonEmpty),
        }),
      }),
      p,
      w
    )
    return { kind: 'upload', target: target(t, w), file: uploadFile(file, `${w}.file`) }
  },
  waitFor: (p, w) => {
    const { target: t, ...rest } = decodeWith(
      struct({
        target: Schema.Unknown,
        state: Schema.optional(Schema.Literals(['visible', 'hidden', 'attached', 'detached'])),
        timeoutMs: Schema.optional(Millis),
      }),
      p,
      w
    )
    return { kind: 'waitFor', target: target(t, w), ...rest }
  },
  waitForResponse: (p, w) => ({
    kind: 'waitForResponse',
    ...decodeWith(
      struct({
        match: NonEmpty,
        status: Schema.optional(Status),
        timeoutMs: Schema.optional(Millis),
      }),
      p,
      w
    ),
  }),
  waitForUrl: (p, w) => ({
    kind: 'waitForUrl',
    ...decodeWith(struct({ match: NonEmpty, timeoutMs: Schema.optional(Millis) }), p, w),
  }),
  request: (p, w) => ({
    kind: 'request',
    ...decodeWith(
      struct({
        method: Schema.Literals(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
        path: NonEmpty,
        body: Schema.optional(Schema.Unknown),
        expectStatus: Schema.optional(Status),
      }),
      p,
      w
    ),
  }),
  use: (p, w) => {
    if (typeof p === 'string') return useStep({ macro: p }, w)
    return useStep(p, w)
  },
  intercept: (p, w) => {
    const decoded = decodeWith(InterceptPayload, p, w)
    const effects = [decoded.status, decoded.abort, decoded.delay].filter((v) => v !== undefined)
    if (effects.length === 0)
      throw new ScenarioDecodeError(`${w}: an intercept needs one of status, abort or delay`)
    if (decoded.abort === true && (decoded.status !== undefined || decoded.body !== undefined))
      throw new ScenarioDecodeError(`${w}: abort answers nothing, so status and body are refused`)
    return { kind: 'intercept', ...decoded }
  },
  clearIntercepts: (p, w) => {
    if (p !== true) throw new ScenarioDecodeError(`${w}: write \`"clearIntercepts": true\``)
    return { kind: 'clearIntercepts' }
  },
  offline: (p, w) => {
    if (typeof p !== 'boolean') throw new ScenarioDecodeError(`${w}: offline takes true or false`)
    return { kind: 'offline', on: p }
  },
  waitForAny: (p, w) => {
    const { targets, ...rest } = decodeWith(
      struct({
        targets: Schema.Array(Schema.Unknown).pipe(Schema.check(Schema.isMinLength(1))),
        state: Schema.optional(Schema.Literals(['visible', 'hidden', 'attached', 'detached'])),
        timeoutMs: Schema.optional(Millis),
      }),
      p,
      w
    )
    return {
      kind: 'waitForAny',
      targets: targets.map((t, i) => target(t, `${w}.targets[${String(i)}]`)),
      ...rest,
    }
  },
  captureUrl: (p, w) => ({
    kind: 'captureUrl',
    ...decodeWith(
      struct({
        as: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_]*$/))),
        param: Schema.optional(NonEmpty),
      }),
      p,
      w
    ),
  }),
  setLanguage: (p, w) => {
    if (typeof p !== 'string' || !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(p))
      throw new ScenarioDecodeError(`${w}: setLanguage takes a language code, e.g. "fr"`)
    return { kind: 'setLanguage', language: p }
  },
  mailLink: (p, w) => {
    const decoded = decodeWith(
      struct({ to: NonEmpty, matching: NonEmpty, timeoutMs: Schema.optional(Millis) }),
      p,
      w
    )
    return { kind: 'mailLink', ...decoded }
  },
  expireSession: (p, w) => ({
    kind: 'expireSession',
    ...decodeWith(struct({ mode: Schema.Literals(['cookies', 'revoke']) }), p, w),
  }),
  signIn: (p, w) => ({
    kind: 'signIn',
    ...decodeWith(
      struct({ email: Schema.String.pipe(Schema.check(Schema.isPattern(/^[^\s@]+@[^\s@]+$/))) }),
      p,
      w
    ),
  }),
  aiMock: (p, w) => {
    const seed = decodeWith(AiMockPayload, p, w)
    if ((seed.response === undefined) === (seed.toolCalls === undefined))
      throw new ScenarioDecodeError(`${w}: exactly one of "response" and "toolCalls" is required`)
    return { kind: 'aiMock', seed }
  },
  pause: (p, w) => ({
    kind: 'pause',
    ...decodeWith(
      struct({
        ms: Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: MAX_PAUSE_MS }))),
        reason: NonEmpty,
      }),
      p,
      w
    ),
  }),
  shot: (p, w) => ({ kind: 'shot', ...decodeWith(ShotPayload, p, w) }),
}

export const STEP_KINDS: readonly StepKind[] = Object.keys(STEP_DECODERS) as StepKind[]

function field(payload: unknown, key: string, where: string): unknown {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload))
    throw new ScenarioDecodeError(`${where}: expected an object with \`${key}\``)
  const record = payload as Record<string, unknown>
  const extra = Object.keys(record).filter((k) => k !== key)
  if (extra.length > 0)
    throw new ScenarioDecodeError(`${where}: unexpected key(s) ${extra.join(', ')}`)
  if (!(key in record)) throw new ScenarioDecodeError(`${where}: missing \`${key}\``)
  return record[key]
}

function targetAndValue(kind: 'select' | 'fill', payload: unknown, where: string): Step {
  const { target: t, value } = decodeWith(
    struct({ target: Schema.Unknown, value: Schema.String }),
    payload,
    where
  )
  return { kind, target: target(t, where), value }
}

function useStep(payload: unknown, where: string): Step {
  const { macro, target: t } = decodeWith(
    struct({ macro: Schema.Literals(MACROS), target: Schema.optional(Schema.Unknown) }),
    payload,
    where
  )
  if (macro === 'scrollTo' && t === undefined)
    throw new ScenarioDecodeError(`${where}: scrollTo needs a target`)
  return { kind: 'use', macro, ...(t === undefined ? {} : { target: target(t, where) }) }
}

/** Decode one `{ "<kind>": <payload> }` step. */
export const decodeStep = (raw: unknown, where: string): Step => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw new ScenarioDecodeError(`${where}: a step is an object with exactly one key`)
  const keys = Object.keys(raw)
  if (keys.length !== 1)
    throw new ScenarioDecodeError(
      `${where}: a step has exactly one key, found ${keys.length === 0 ? 'none' : keys.join(', ')}`
    )
  const key = keys[0] as string
  const decoder = STEP_DECODERS[key as StepKind] as
    ((payload: unknown, where: string) => Step) | undefined
  if (decoder === undefined)
    throw new ScenarioDecodeError(
      `${where}: unknown step \`${key}\` — the vocabulary is ${STEP_KINDS.join(', ')}`
    )
  return decoder((raw as Record<string, unknown>)[key], `${where} (${key})`)
}

/** The kind of proof a fault shot needs, read off its name. */
export const faultKindOf = (fault: string): FaultKind => {
  if (fault.includes('loading')) return 'loading'
  if (fault.includes('network') || fault.includes('offline')) return 'network'
  if (fault.includes('session')) return 'session'
  if (fault.includes('empty') || fault.endsWith('404')) return 'empty'
  return 'error'
}

/** The fault-in-force rule, over one step list. Throws on an unnamed fault shot. */
const assertFaultsNamed = (steps: readonly Step[], where: string): void => {
  let active: string | undefined
  steps.forEach((step, index) => {
    if (step.kind === 'intercept' || step.kind === 'expireSession') active = step.kind
    if (step.kind === 'offline') active = step.on ? 'offline' : undefined
    if (step.kind === 'clearIntercepts') active = undefined
    if (step.kind === 'shot' && active !== undefined && step.fault === undefined)
      throw new ScenarioDecodeError(
        `${where}[${String(index)}] (shot): an \`${active}\` step is in force, so this shot ` +
          `must name its fault — add \`"fault": "<name>"\` to state \`${step.state}\``
      )
  })
}

/** A `goto` naming `$captured.<n>` needs a `captureUrl { as: n }` earlier in the same list. */
const assertCapturedBeforeUse = (steps: readonly Step[], where: string): void => {
  const captured = new Set<string>()
  steps.forEach((step, index) => {
    if (step.kind === 'captureUrl') captured.add(step.as)
    if (step.kind !== 'goto') return
    for (const [, name] of step.path.matchAll(/\$captured\.([A-Za-z][A-Za-z0-9_]*)/g))
      if (name !== undefined && !captured.has(name))
        throw new ScenarioDecodeError(
          `${where}[${String(index)}] (goto): \`$captured.${name}\` is used before any captureUrl names it`
        )
  })
}

/** API calls and session switches: run once, in a setup, never per matrix cell. */
const SETUP_ONLY_KINDS: ReadonlySet<StepKind> = new Set([
  'request',
  'setLanguage',
  'signIn',
  'aiMock',
])

const decodeSteps = (raw: readonly unknown[], where: string): readonly Step[] =>
  raw.map((step, index) => decodeStep(step, `${where}[${String(index)}]`))

/** Decode one scenario entry. `index` only names it when the id itself is unreadable. */
export const decodeScenario = (raw: unknown, index: number): Scenario => {
  const idHint =
    typeof raw === 'object' && raw !== null && typeof (raw as { id?: unknown }).id === 'string'
      ? `scenario "${(raw as { id: string }).id}"`
      : `scenarios[${String(index)}]`
  const decodedHead = decodeWith(ScenarioHead, raw, idHint)
  // The object form of `forEach` is the selector of a consoleRoutes walk; it is
  // flattened here so the rest of the runner reads one `forEach` string.
  const { forEach: rawForEach, ...headRest } = decodedHead
  const head: typeof headRest & {
    readonly forEach?: ForEach
    readonly routesInclude?: readonly RouteKind[]
  } = {
    ...headRest,
    ...(rawForEach === undefined
      ? {}
      : typeof rawForEach === 'string'
        ? { forEach: rawForEach }
        : {
            forEach: 'consoleRoutes' as const,
            routesInclude: [...new Set(rawForEach.consoleRoutes.include)],
          }),
  }
  const where = `scenario "${head.id}"`
  const setup = decodeSteps(head.setup ?? [], `${where} setup`)
  const steps = decodeSteps(head.steps, `${where} steps`)
  setup.forEach((step, i) => {
    if (step.kind === 'shot')
      throw new ScenarioDecodeError(
        `${where} setup[${String(i)}] (shot): setup runs once, unphotographed — move the shot to steps`
      )
  })
  steps.forEach((step, i) => {
    if (step.kind === 'pause')
      throw new ScenarioDecodeError(
        `${where} steps[${String(i)}] (pause): a pause is setup-only, or it is waited per matrix cell`
      )
    if (SETUP_ONLY_KINDS.has(step.kind))
      throw new ScenarioDecodeError(
        `${where} steps[${String(i)}] (${step.kind}): an API call is setup-only, or it replays per matrix cell`
      )
  })
  if (!steps.some((s) => s.kind === 'shot'))
    throw new ScenarioDecodeError(`${where} steps: no shot — a scenario that photographs nothing`)
  // A forEach scenario opens each item itself; any other must say where it is.
  const firstShot = steps.findIndex((s) => s.kind === 'shot')
  if (head.forEach === undefined && !steps.slice(0, firstShot).some((s) => s.kind === 'goto'))
    throw new ScenarioDecodeError(
      `${where} steps[${String(firstShot)}] (shot): no goto before the first shot, so the shot has no route`
    )
  if (head.faults !== undefined && head.forEach !== 'consoleSources')
    throw new ScenarioDecodeError(`${where}: \`faults\` is the consoleSources template only`)
  assertCapturedBeforeUse(setup, `${where} setup`)
  assertCapturedBeforeUse(steps, `${where} steps`)
  assertFaultsNamed(setup, `${where} setup`)
  assertFaultsNamed(steps, `${where} steps`)
  const states = steps.flatMap((s) => (s.kind === 'shot' ? [s.state] : []))
  const repeated = states.find((s, i) => states.indexOf(s) !== i)
  if (repeated !== undefined)
    throw new ScenarioDecodeError(`${where} steps: state \`${repeated}\` is shot twice`)
  const { setup: _setup, steps: _steps, ...rest } = head
  return { ...rest, setup, steps }
}

/** Decode a whole scenario file. `origin` (its path) prefixes every message. */
export const decodeScenarioFile = (raw: unknown, origin: string): ScenarioFile => {
  try {
    const head = decodeWith(FileHead, raw, 'file')
    const scenarios = head.scenarios.map((s, i) => decodeScenario(s, i))
    const ids = scenarios.map((s) => s.id)
    const dup = ids.find((id, i) => ids.indexOf(id) !== i)
    if (dup !== undefined) throw new ScenarioDecodeError(`scenario id \`${dup}\` is declared twice`)
    return { ...head, scenarios }
  } catch (error) {
    if (error instanceof ScenarioDecodeError)
      throw new ScenarioDecodeError(`${origin}: ${error.message}`)
    throw error
  }
}
