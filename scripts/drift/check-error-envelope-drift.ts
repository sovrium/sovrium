#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Error Envelope Drift — every code the API's error sanitizer answers is a code
 * the published error envelope declares.
 *
 * Two lists name the codes an error answer may carry, and this check ties
 * them:
 *
 * - `ErrorCode` (`src/presentation/api/runtime/error-status-code.ts`): the codes
 *   `sanitizeError` puts on the wire, each with its status in `STATUS_BY_CODE`;
 * - `errorResponseSchema.code` (`src/domain/models/api/error.ts`): the envelope's
 *   literal list, rendered into the OpenAPI document a client generates from,
 *   and its runtime twin `ApiErrorCode`.
 *
 * A code added to the sanitizer and not to the envelope is an answer a generated
 * client refuses to decode. This check fails on that shape.
 *
 * Rules:
 *   1. every member of the `ErrorCode` union is a literal of `errorResponseSchema.code`;
 *   2. every value of `ApiErrorCode` is a literal of `errorResponseSchema.code`.
 *
 * Read how: the `ErrorCode` union is a complete literal in one file, so it is
 * PARSED (the TypeScript AST; a comment naming a code is not a member); the
 * envelope is IMPORTED, so the check reads the decoder's own list. Floors: the
 * union holds ≥ 15 members and the envelope ≥ 25 literals, so a rename of
 * either cannot turn the check vacuous.
 *
 * Not covered: the HTTP STATUS of each code, and a status answered with no
 * envelope (the `499` an outside table answers a caller who went away carries
 * no body and no code). The published status map in
 * `src/presentation/api/openapi/api-reference.docs.md` is prose, held by no gate.
 *
 * ENFORCING against a DRAIN-ONLY list: {@link KNOWN_UNDECLARED_CODES} names the
 * sanitizer codes the envelope does not declare, each with its reason. A code
 * leaving the list by being declared fails until its row goes, so the list can
 * only shrink; a NEW undeclared code fails at once. Skip flag:
 * `--skip-error-envelope-drift`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { ApiErrorCode, errorResponseSchema } from '@/domain/models/api/error'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const TAG = 'Error Envelope Drift'
const CHECK = 'check-error-envelope-drift'

/** The sanitizer's code list, repo-relative. */
export const ERROR_CODE_MODULE = 'src/presentation/api/runtime/error-status-code.ts'

/** The string-literal members of `export type ErrorCode = …` in `text`. Pure. */
export const errorCodeUnionOf = (text: string): readonly string[] => {
  const source = ts.createSourceFile(ERROR_CODE_MODULE, text, ts.ScriptTarget.Latest, true)
  const alias = source.statements.find(
    (statement): statement is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(statement) && statement.name.text === 'ErrorCode'
  )
  if (alias === undefined) return []
  const members = ts.isUnionTypeNode(alias.type) ? alias.type.types : [alias.type]
  return members.flatMap((member) =>
    ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal) ? [member.literal.text] : []
  )
}

/**
 * The sanitizer codes the envelope does not declare. To drain a row, declare
 * its code in `errorResponseSchema.code` and `ApiErrorCode`
 * (`src/domain/models/api/`), then delete it here.
 */
export const KNOWN_UNDECLARED_CODES: ReadonlyMap<string, string> = new Map()

export interface EnvelopeInput {
  readonly sanitizerCodes: readonly string[]
  readonly apiErrorCodes: readonly string[]
  readonly envelopeCodes: readonly string[]
}

/** The verdict over the three lists. Pure. */
export const evaluateErrorEnvelope = (
  input: EnvelopeInput,
  known: ReadonlyMap<string, string> = new Map()
): DriftOutcome => {
  const declared = new Set(input.envelopeCodes)
  const failures = [
    ...input.sanitizerCodes
      .filter((code) => !declared.has(code) && !known.has(code))
      .map(
        (code) =>
          `${code}: answered by the sanitizer (${ERROR_CODE_MODULE}) but not a literal of errorResponseSchema.code`
      ),
    ...input.apiErrorCodes
      .filter((code) => !declared.has(code))
      .map(
        (code) => `${code}: a value of ApiErrorCode but not a literal of errorResponseSchema.code`
      ),
    ...[...known.keys()]
      .filter((code) => declared.has(code) || !input.sanitizerCodes.includes(code))
      .map(
        (code) =>
          `${code}: declared by the envelope now, or no longer a sanitizer code — remove it from KNOWN_UNDECLARED_CODES`
      ),
  ]
  const summary =
    `${TAG}: ${input.sanitizerCodes.length} sanitizer code(s) and ` +
    `${input.apiErrorCodes.length} ApiErrorCode value(s) against ` +
    `${input.envelopeCodes.length} envelope literal(s); ${known.size} known undeclared (drain-only).`
  if (failures.length === 0) return { ok: true, report: `${summary} Every other code is declared.` }
  return {
    ok: false,
    report: [
      `${TAG}: ${failures.length} code(s) the envelope does not declare:`,
      '',
      ...failures.map((failure) => `  ${failure}`),
      '',
      `  ${summary}`,
      '  Add the code to errorResponseSchema.code and ApiErrorCode in',
      '  src/domain/models/api/error.ts, in the same commit as the code that answers it.',
    ].join('\n'),
  }
}

/** The envelope's literal list, read off the decoder itself. */
const envelopeCodes = (): readonly string[] => {
  const code = errorResponseSchema.fields.code as unknown as { readonly literals?: unknown }
  return Array.isArray(code.literals)
    ? code.literals.filter((value): value is string => typeof value === 'string')
    : []
}

export const runErrorEnvelopeDrift = (): DriftOutcome => {
  const input: EnvelopeInput = {
    sanitizerCodes: errorCodeUnionOf(readFileSync(join(REPO_ROOT, ERROR_CODE_MODULE), 'utf8')),
    apiErrorCodes: Object.values(ApiErrorCode),
    envelopeCodes: envelopeCodes(),
  }
  assertFloors([
    {
      check: CHECK,
      name: `ErrorCode union member(s) in ${ERROR_CODE_MODULE}`,
      actual: input.sanitizerCodes.length,
      min: 15,
      why: 'The ErrorCode union moved or changed shape: repoint ERROR_CODE_MODULE.',
    },
    {
      check: CHECK,
      name: 'errorResponseSchema.code literal(s)',
      actual: input.envelopeCodes.length,
      min: 25,
      why: 'The envelope stopped being a literal list the check can read.',
    },
  ])
  const outcome = evaluateErrorEnvelope(input, KNOWN_UNDECLARED_CODES)
  censusLine(TAG, [
    `${input.sanitizerCodes.length} sanitizer code(s) read`,
    'ENFORCING against a drain-only list of known undeclared codes',
    'not covered: each code’s HTTP status, a status answered with no envelope (499), and the published status map (prose)',
  ])
  return outcome
}

if (import.meta.main) {
  const outcome = runErrorEnvelopeDrift()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
