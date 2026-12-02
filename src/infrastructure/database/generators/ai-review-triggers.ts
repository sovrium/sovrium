/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The PostgreSQL trigger of an AI field declared `review: true`, whatever its
 * kind. A reviewed field is never written by the engine: the trigger computes
 * no first draft and leaves the column as the write left it. It only marks the
 * field `pending` and sends the notification that starts the refinement, whose
 * answer then waits as a proposal (`refine-field.ts`).
 *
 * It carries the kind's own trigger and function names, so a field switched
 * to or from `review` replaces its trigger in place, and the leftover sweep
 * (`ai-trigger-leftovers.ts`) recognises it.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { isReviewedAiField } from '@/domain/models/app/tables/ai-review-service'
import {
  aiStatusKeyOf,
  buildAiComputeTriggerStatements,
  buildRefinementNotifySql,
  buildSourceChangedExpr,
  buildSourceContentExpr,
  type ComputeOn,
  trimWhitespaceSql,
} from './ai-field-triggers'
import type { Table } from '@/domain/models/app/tables'

/** Each kind's trigger slug, function slug and notification kind, as its own generator names them. */
const KIND_NAMES: Readonly<
  Record<
    string,
    { readonly kindSlug: string; readonly functionNameSlug?: string; readonly payload: string }
  >
> = {
  'ai-categorize': { kindSlug: 'categorize', functionNameSlug: 'category', payload: 'categorize' },
  'ai-summary': { kindSlug: 'summary', payload: 'summary' },
  'ai-tag': { kindSlug: 'tag', payload: 'categorize' },
  'ai-translate': { kindSlug: 'translate', payload: 'translate' },
  'ai-extract': { kindSlug: 'extract', payload: 'extract' },
  'ai-sentiment': { kindSlug: 'sentiment', payload: 'sentiment' },
  'ai-generate': { kindSlug: 'generate', payload: 'generate' },
}

interface ReviewedTriggerField {
  readonly name: string
  readonly type: string
  readonly sourceFields: readonly string[]
  readonly computeOn?: ComputeOn
  readonly review?: boolean
}

/**
 * The function body: a write that set the field itself (a person's value, or
 * her accepting a proposal) or left every source unchanged starts nothing; a
 * source emptied starts nothing either; otherwise the field is marked and the
 * refinement notified. The column is never assigned.
 */
const reviewBodyOf = (field: ReviewedTriggerField, sanitized: string, payload: string): string => {
  const column = `NEW.${quoteSqlIdentifier(field.name)}`
  return `  IF TG_OP = 'INSERT' THEN
    IF ${column} IS NOT NULL AND ${column}::text <> '' THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NOT (${buildSourceChangedExpr(field.sourceFields)}) THEN
      RETURN NEW;
    END IF;
    IF ${column} IS DISTINCT FROM OLD.${quoteSqlIdentifier(field.name)} THEN
      RETURN NEW;
    END IF;
  END IF;

  IF source_content IS NULL OR ${trimWhitespaceSql('source_content')} = '' THEN
    RETURN NEW;
  END IF;

  -- A proposal for a person: the column stays as the write left it.
${buildRefinementNotifySql(payload, sanitized, field.name)}

  RETURN NEW;`
}

/**
 * The trigger statements of every reviewed AI field of `table` that a write
 * computes (`computeOn` other than `manual`). Each kind's own generator skips
 * these fields ({@link withoutReviewedFields}).
 */
export const generateAiReviewTriggers = (table: Table): readonly string[] => {
  const sanitized = sanitizeTableName(table.name)
  return (table.fields as readonly ReviewedTriggerField[])
    .filter((field) => isReviewedAiField(field) && field.computeOn !== 'manual')
    .flatMap((field) => {
      const names = KIND_NAMES[field.type]
      if (names === undefined) return []
      return buildAiComputeTriggerStatements({
        statusKey: aiStatusKeyOf(table),
        sanitized,
        fieldName: field.name,
        kindSlug: names.kindSlug,
        ...(names.functionNameSlug === undefined
          ? {}
          : { functionNameSlug: names.functionNameSlug }),
        computeOn: field.computeOn,
        functionBody: reviewBodyOf(field, sanitized, names.payload),
        sourceExpr: buildSourceContentExpr(field.sourceFields),
      })
    })
}

/**
 * The table as a kind's own generator sees it: without its reviewed AI
 * fields, whose trigger is {@link generateAiReviewTriggers}'s. The table's
 * status key travels with it.
 */
export const withoutReviewedFields = (table: Table): Table => ({
  ...table,
  fields: table.fields.filter((field) => !isReviewedAiField(field as ReviewedTriggerField)),
})
