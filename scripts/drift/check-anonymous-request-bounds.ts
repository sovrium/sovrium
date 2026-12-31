#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Anonymous Request Bounds — every string an anonymous caller can send has a
 * maximum length.
 *
 * A route anyone can reach without signing in takes input nobody vetted: a
 * page-view beacon, a public form submission, a guest comment. The request-size
 * guard bounds the whole body; `isMaxLength` bounds each field, so that no
 * single value fills that budget.
 *
 * WHAT IT READS. The request schemas listed in {@link ANONYMOUS_REQUEST_SCHEMAS}
 * — each one the decoded body of a route on the route-gate census's
 * anonymous-by-design list — converted to JSON Schema exactly as the OpenAPI
 * document renders them. Every `type: string` node (property, array item,
 * union member, record key) must carry `maxLength`, unless it is an `enum` or
 * `const`. A new anonymous route adds its schema here.
 *
 * BASELINED in `scripts/baselines/anonymous-request-bounds.json` (a list of
 * `schema#/json/pointer` entries): the open fields drain as their owners add
 * a bound. A new unbounded field fails.
 *
 * BOUNDED BY THE HANDLER. Some fields carry a bound the schema cannot state: the
 * embedded agent's `message` is capped by an INSTANCE setting
 * (`AI_CHAT_MAX_MESSAGE_LENGTH`, else 10,000 characters), so a fixed `maxLength`
 * in the wire contract would be false on every instance that sets another cap
 * (the product owner ruled the bound is described in the annotation instead).
 * Such a field is accepted only through a REVIEWED entry in
 * `scripts/baselines/anonymous-request-handler-bounds.json`, which names the
 * field, the bound in words, why the handler holds it, and each `file:line` the bound
 * relies on with a fragment that line must still contain. The gate re-reads
 * every cited line on every run, so the entry fails the moment the code it
 * vouches for moves or changes; it also fails when the field it names is no
 * longer unbounded (stale). The file is hand-edited and never written by
 * `--update-baseline`: adding a row is a review, like a census allowlist entry.
 *
 * Skip flag: `--skip-anonymous-request-bounds`. After draining:
 *   bun run scripts/drift/check-anonymous-request-bounds.ts --update-baseline
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import { embedChatRequestSchema } from '@/domain/models/api/agents/agents'
import {
  analyticsClickSchema,
  analyticsCollectSchema,
} from '@/domain/models/api/analytics/analytics'
import { createSubmissionRequestSchema } from '@/domain/models/api/forms/submissions'
import { challengeRequestSchema } from '@/domain/models/api/signatures/challenge'
import { declineRequestSchema } from '@/domain/models/api/signatures/decline'
import { signRequestFieldsSchema } from '@/domain/models/api/signatures/sign'
import { createCommentRequestSchema } from '@/domain/models/api/tables/comments'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  baselineUpdateRequested,
  BASELINE_UPDATE_FLAG,
  diffAgainstBaseline,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { REPO_ROOT } from '../lib/drift/walk'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-anonymous-request-bounds'
const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'anonymous-request-bounds.json')
const HANDLER_BOUNDS_PATH = join(
  REPO_ROOT,
  'scripts',
  'baselines',
  'anonymous-request-handler-bounds.json'
)
const UPDATE_COMMAND = `bun run scripts/drift/check-anonymous-request-bounds.ts ${BASELINE_UPDATE_FLAG}`

interface AnonymousRequestSchema {
  readonly name: string
  readonly route: string
  readonly schema: Schema.Top
}

/** The request bodies anonymous callers send. Keep in step with the census allowlist. */
export const ANONYMOUS_REQUEST_SCHEMAS: readonly AnonymousRequestSchema[] = [
  {
    name: 'analyticsCollectSchema',
    route: 'POST /api/analytics/collect',
    schema: analyticsCollectSchema,
  },
  {
    name: 'analyticsClickSchema',
    route: 'POST /api/analytics/click',
    schema: analyticsClickSchema,
  },
  {
    name: 'createSubmissionRequestSchema',
    route: 'POST /api/forms/:name/submissions',
    schema: createSubmissionRequestSchema,
  },
  {
    name: 'createCommentRequestSchema',
    route: 'POST /api/tables/:tableId/records/:recordId/comments (guest comments)',
    schema: createCommentRequestSchema,
  },
  // The signing page's session routes. The signer holds a link, not an account:
  // the page exchanges the link token for a short signing cookie, and these
  // three bodies arrive under that cookie alone. Listed from the frozen wire
  // contract (`src/domain/models/api/signatures/`) before the routes are
  // mounted, so a field added to the contract unbounded fails here first.
  {
    name: 'signRequestFieldsSchema',
    route: 'POST /api/signatures/sign (multipart text fields; the image part is capped by bytes)',
    schema: signRequestFieldsSchema,
  },
  {
    name: 'challengeRequestSchema',
    route: 'POST /api/signatures/challenge',
    schema: challengeRequestSchema,
  },
  {
    name: 'declineRequestSchema',
    route: 'POST /api/signatures/decline',
    schema: declineRequestSchema,
  },
  // The embedded agent's turn, sent by a visitor who is not signed in. Its texts
  // are bounded by the handler (see anonymous-request-handler-bounds.json).
  {
    name: 'embedChatRequestSchema',
    route: 'POST /api/agents/:name/embed/chat',
    schema: embedChatRequestSchema,
  },
]

type JsonNode = { readonly [key: string]: unknown }

const isNode = (value: unknown): value is JsonNode =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isUnboundedString = (node: JsonNode): boolean => {
  const { type } = node
  const isString = type === 'string' || (Array.isArray(type) && type.includes('string'))
  return (
    isString &&
    node['maxLength'] === undefined &&
    node['enum'] === undefined &&
    node['const'] === undefined
  )
}

/** JSON pointers of every unbounded string node under `node`, following `$ref`s once. */
export const unboundedStrings = (
  node: unknown,
  definitions: Readonly<Record<string, unknown>>,
  path = '',
  seen: ReadonlySet<string> = new Set()
): readonly string[] => {
  if (!isNode(node)) return []
  const ref = node['$ref']
  if (typeof ref === 'string') {
    const name = ref.split('/').at(-1) ?? ''
    return seen.has(name)
      ? []
      : unboundedStrings(definitions[name], definitions, path, new Set([...seen, name]))
  }
  const here = isUnboundedString(node) ? [path === '' ? '/' : path] : []
  const properties = isNode(node['properties']) ? Object.entries(node['properties']) : []
  const unions = ['anyOf', 'oneOf', 'allOf'].flatMap((key) =>
    Array.isArray(node[key]) ? (node[key] as readonly unknown[]) : []
  )
  return [
    ...here,
    ...properties.flatMap(([key, child]) =>
      unboundedStrings(child, definitions, `${path}/${key}`, seen)
    ),
    ...unions.flatMap((child) => unboundedStrings(child, definitions, path, seen)),
    ...unboundedStrings(node['items'], definitions, `${path}/[]`, seen),
    ...unboundedStrings(node['additionalProperties'], definitions, `${path}/{value}`, seen),
    ...unboundedStrings(node['propertyNames'], definitions, `${path}/{key}`, seen),
  ]
}

/** Every unbounded string field of one schema, as `name#pointer`. */
export const findingsFor = (name: string, schema: Schema.Top): readonly string[] => {
  const document = Schema.toJsonSchemaDocument(schema)
  const definitions = (document.definitions ?? {}) as Readonly<Record<string, unknown>>
  return [...new Set(unboundedStrings(document.schema, definitions))].map(
    (pointer) => `${name}#${pointer}`
  )
}

const CANARIES: readonly Canary<Schema.Top>[] = [
  {
    name: 'an unbounded string property',
    input: Schema.Struct({ title: Schema.String }),
    expect: 'flag',
    why: 'A plain string field reads as bounded, so every anonymous body passes unread.',
  },
  {
    name: 'an unbounded string inside an optional union and an array',
    input: Schema.Struct({ tags: Schema.optional(Schema.Array(Schema.String)) }),
    expect: 'flag',
    why: 'The walk stopped descending into unions or array items.',
  },
  {
    name: 'a bounded string and a literal',
    input: Schema.Struct({
      title: Schema.String.pipe(Schema.check(Schema.isMaxLength(10))),
      kind: Schema.Literal('a'),
    }),
    expect: 'silent',
    why: 'isMaxLength or a literal is not recognised, so no schema can ever pass.',
  },
]

const BaselineSchema = Schema.Array(Schema.String)

/** One line of source a handler bound relies on, and a fragment it must contain. */
const HandlerBoundPlaceSchema = Schema.Struct({
  /** `path/from/repo/root.ts:LINE` */
  at: Schema.String,
  /** Text the cited line must contain, so the citation cannot drift silently. */
  contains: Schema.String,
})

/** A reviewed field whose bound lives in the handler rather than in the schema. */
const HandlerBoundSchema = Schema.Struct({
  /** `schemaName#/json/pointer`, exactly as the gate names the finding. */
  field: Schema.String,
  /** The bound, in words. */
  bound: Schema.String,
  /** Why the bound lives in the handler, in the present tense: who decided and when is what git keeps. */
  reviewed: Schema.String,
  places: Schema.Array(HandlerBoundPlaceSchema),
})

export type HandlerBound = typeof HandlerBoundSchema.Type

const HandlerBoundsSchema = Schema.Array(HandlerBoundSchema)

/** Reads one repository file's lines, or `undefined` when the file is absent. */
export type SourceLines = (path: string) => readonly string[] | undefined

const repoSourceLines: SourceLines = (path) => {
  const absolute = join(REPO_ROOT, path)
  return existsSync(absolute) ? readFileSync(absolute, 'utf-8').split('\n') : undefined
}

/**
 * Every way one reviewed entry has stopped vouching for its field. Empty when
 * each cited line still holds its fragment.
 */
export const handlerBoundProblems = (
  entry: HandlerBound,
  sourceLines: SourceLines
): readonly string[] => {
  if (entry.places.length === 0) return [`${entry.field}: cites no place in the handler`]
  return entry.places.flatMap((place) => {
    const match = /^(.+):(\d+)$/.exec(place.at)
    if (match?.[1] === undefined || match[2] === undefined) {
      return [`${entry.field}: "${place.at}" is not a path:line citation`]
    }
    const [, path, lineText] = match
    const lines = sourceLines(path)
    if (lines === undefined) return [`${entry.field}: ${path} does not exist`]
    const line = lines[Number(lineText) - 1]
    if (line?.includes(place.contains) === true) return []
    const now = lines.findIndex((text) => text.includes(place.contains))
    return [
      `${entry.field}: ${place.at} no longer contains "${place.contains}"` +
        (now >= 0
          ? ` (it is at ${path}:${now + 1} now; re-review the bound, then update the line)`
          : ' anywhere in the file; the bound it cited is gone'),
    ]
  })
}

/** Everything the gate decides from, so a test can hand it any tree. */
export interface BoundsInputs {
  readonly schemas: readonly AnonymousRequestSchema[]
  readonly baseline: readonly string[]
  readonly handlerBounds: readonly HandlerBound[]
  readonly sourceLines: SourceLines
}

/** The verdict over one set of inputs. Pure. */
export const evaluateBounds = (inputs: BoundsInputs): DriftOutcome & { readonly open: number } => {
  const found = inputs.schemas.flatMap((entry) => findingsFor(entry.name, entry.schema))
  const vouched = new Set(inputs.handlerBounds.map((entry) => entry.field))
  const current = found.filter((finding) => !vouched.has(finding))
  const { added } = diffAgainstBaseline(current, inputs.baseline)
  const broken = inputs.handlerBounds.flatMap((entry) =>
    handlerBoundProblems(entry, inputs.sourceLines)
  )
  const stale = inputs.handlerBounds
    .filter((entry) => !found.includes(entry.field))
    .map(
      (entry) =>
        `${entry.field}: no longer an unbounded field of a listed schema (bounded in the schema, renamed or unlisted); remove the entry`
    )
  if (added.length === 0 && broken.length === 0 && stale.length === 0) {
    return {
      ok: true,
      open: current.length,
      report: 'Anonymous Request Bounds: no new unbounded string an anonymous caller can send.',
    }
  }
  const routeOf = (entry: string): string =>
    inputs.schemas.find((s) => entry.startsWith(`${s.name}#`))?.route ?? 'unknown route'
  return {
    ok: false,
    open: current.length,
    report: [
      ...(added.length > 0
        ? [
            'Anonymous Request Bounds: a string an anonymous caller can send has no maximum length.',
            ...added.map((entry) => `  ${entry}  (${routeOf(entry)})`),
            '',
            '  Add Schema.check(Schema.isMaxLength(n)) to the field — the schema is the wire contract',
            '  (src/domain/models/api/), owned by product-specs-architect. A bound the schema cannot',
            '  state (an instance setting) is a reviewed row in',
            '  scripts/baselines/anonymous-request-handler-bounds.json citing the handler line.',
          ]
        : []),
      ...(broken.length > 0 || stale.length > 0
        ? [
            'Anonymous Request Bounds: a reviewed handler bound no longer vouches for its field.',
            ...[...broken, ...stale].map((problem) => `  ${problem}`),
          ]
        : []),
    ].join('\n'),
  }
}

const readHandlerBounds = (): readonly HandlerBound[] =>
  readBaseline(HANDLER_BOUNDS_PATH, HandlerBoundsSchema, {
    check: CHECK,
    updateCommand: 'hand-edit scripts/baselines/anonymous-request-handler-bounds.json (a review)',
  })

export const runAnonymousRequestBounds = (): DriftOutcome => {
  runCanaries(CHECK, CANARIES, (schema) => findingsFor('canary', schema).length > 0)
  const baseline = readBaseline(BASELINE_PATH, BaselineSchema, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const handlerBounds = readHandlerBounds()
  const outcome = evaluateBounds({
    schemas: ANONYMOUS_REQUEST_SCHEMAS,
    baseline,
    handlerBounds,
    sourceLines: repoSourceLines,
  })
  const drained = baseline.length - outcome.open
  scopeNote(
    'anonymous-request-bounds',
    `Anonymous Request Bounds scope — ${ANONYMOUS_REQUEST_SCHEMAS.length} anonymous request schema(s); ` +
      `${outcome.open} unbounded string field(s) against a baseline of ${baseline.length}, ` +
      `${handlerBounds.length} bounded by the handler (reviewed, each cited line re-read)` +
      (drained > 0 ? `; ${drained} drained — run ${UPDATE_COMMAND}` : '')
  )
  return { ok: outcome.ok, report: outcome.report }
}

if (import.meta.main) {
  if (baselineUpdateRequested(process.argv)) {
    const vouched = new Set(readHandlerBounds().map((entry) => entry.field))
    writeBaseline(
      BASELINE_PATH,
      ANONYMOUS_REQUEST_SCHEMAS.flatMap((entry) => findingsFor(entry.name, entry.schema)).filter(
        (finding) => !vouched.has(finding)
      )
    )
    console.log('Wrote scripts/baselines/anonymous-request-bounds.json')
  } else {
    const outcome = runAnonymousRequestBounds()
    if (outcome.ok) console.log(outcome.report)
    else printStderr(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  }
}
