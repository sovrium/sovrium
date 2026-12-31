/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Result, Schema, SchemaAST } from 'effect'
import { optionsFor } from './decode'
import { formatPath, toArray } from './decode-findings'
import { suggestKey } from './key-suggestion'
import type { SchemaIssue } from 'effect'

/**
 * Which name of a request its contract does not know.
 *
 * A request that gives an access is read whole or refused: a limit under a
 * misspelt name would otherwise be dropped, and the access made without it.
 * The contract says so on itself, with the `strictKeys` annotation
 * (`strict-keys.ts`); this is the one way a door learns which name is unknown,
 * and words it. Each door then answers with its own code.
 */

/** A name the contract does not know, with its path and the sentence that says so. */
export interface UnknownName {
  /** Where the name stands, `scope.acess` or `files[1].expires`. */
  readonly path: string
  readonly message: string
}

/** The longest path a refusal repeats: a name is the caller's own text. */
const MAX_SHOWN_PATH = 120

/** The longest name compared with the known ones: comparing costs its length, and no known name is longer. */
const MAX_COMPARED_NAME = 64

type Segments = readonly (string | number)[]

interface Finding {
  readonly segments: Segments
  readonly accepted: readonly string[]
}

const acceptedBy = (ast: SchemaAST.AST): readonly string[] =>
  SchemaAST.isObjects(ast) ? ast.propertySignatures.map(({ name }) => String(name)) : []

const segmentsOf = (path: readonly PropertyKey[]): Segments =>
  toArray(path).map((key) => (typeof key === 'number' ? key : String(key)))

/** A union: a member that knows every name is the one meant, and only its values are wrong. */
const unknownInUnion = (
  members: readonly SchemaIssue.Issue[],
  segments: Segments
): Finding | undefined =>
  members.some(
    (member) => member._tag === 'Composite' && findUnknown(member, segments) === undefined
  )
    ? undefined
    : firstUnknown(members, segments)

/** The first unknown name an issue holds, in the order the contract was read. */
function findUnknown(issue: SchemaIssue.Issue, segments: Segments): Finding | undefined {
  if (issue._tag === 'UnexpectedKey') return { segments, accepted: acceptedBy(issue.ast) }
  if (issue._tag === 'Pointer') {
    return findUnknown(issue.issue, [...segments, ...segmentsOf(issue.path)])
  }
  if (issue._tag === 'Composite') return firstUnknown(issue.issues, segments)
  if (issue._tag === 'AnyOf') return unknownInUnion(issue.issues, segments)
  if (issue._tag === 'Filter' || issue._tag === 'Encoding')
    return findUnknown(issue.issue, segments)
  // The others are about a value, not a name.
  return undefined
}

function firstUnknown(
  issues: readonly SchemaIssue.Issue[],
  segments: Segments
): Finding | undefined {
  return issues.reduce<Finding | undefined>(
    (found, child) => found ?? findUnknown(child, segments),
    undefined
  )
}

const shownPath = (segments: Segments): string => {
  const path = formatPath(segments)
  return path.length > MAX_SHOWN_PATH ? `${path.slice(0, MAX_SHOWN_PATH)}…` : path
}

const messageOf = (path: string, { segments, accepted }: Finding): string => {
  const name = String(segments.at(-1) ?? '')
  const suggestion = name.length > MAX_COMPARED_NAME ? undefined : suggestKey(name, accepted)
  const hint = suggestion === undefined ? '' : ` Did you mean '${suggestion}'?`
  return `This request does not take the name '${path}'.${hint}`
}

/**
 * The first name of `value` that `schema` does not know, at any depth, or
 * `undefined`. A name is looked for before any value is judged, so a request
 * wrong in both ways is told its unknown name.
 *
 * Reads the `strictKeys` annotation as the decoders of `decode.ts` do: a
 * contract without it takes unknown names, and this answers `undefined`.
 */
export const unknownNameIn =
  (schema: Schema.Top) =>
  (value: unknown): UnknownName | undefined => {
    const options = optionsFor(schema)
    if (options.onExcessProperty !== 'error') return undefined
    // Same widening reason as `decodeOrThrow`.
    const result = Schema.decodeUnknownResult(schema as never, { ...options, errors: 'all' })(value)
    if (Result.isSuccess(result)) return undefined
    const found = findUnknown(result.failure.issue, [])
    if (found === undefined) return undefined
    const path = shownPath(found.segments)
    return { path, message: messageOf(path, found) }
  }
