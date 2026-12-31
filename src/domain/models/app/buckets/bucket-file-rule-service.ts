/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A bucket's condition on each file (`permissions.fileRules`), judged by the
 * table row-rule evaluator.
 *
 * A file condition IS a row rule: the same `when` and `exemptRoles`, read
 * against one row, the file's facts (`uploadedBy`, `folder`, `key`,
 * `mimeType`). So it is judged by the one evaluator every table door uses,
 * never by a second one: the three actions are mapped onto the row-rule
 * operations (`download` is a read, `upload` a create, `delete` a delete) and
 * handed to `rowPassesRule`, and a listing asks the database the same question
 * through the same projection (`rowReadClauseOf`). Both answer alike: an
 * unrestricted caller (an administrator) is not narrowed, a role listed in
 * `exemptRoles` is not narrowed, and a visitor who is not signed in fails any
 * condition that names the signed-in person.
 */

import { rowPassesRule } from '@/domain/models/app/tables/row-level-write-decision-service'
import { carryExemptRoles } from '@/domain/models/app/tables/row-rule-exemption-service'
import { withHeldFields } from '@/domain/models/app/tables/row-rule-held-fields-service'
import type { Bucket } from './bucket'
import type { BucketFileRules } from './permissions'
import type { RowLevelPermissions } from '@/domain/models/app/tables/permissions'
import type {
  CurrentUserContext,
  ReaderFacts,
} from '@/domain/models/app/tables/row-level-evaluator-service'

/** An action a bucket file condition narrows. */
export type BucketFileRuleAction = keyof BucketFileRules

/** The row-rule operation each action is judged as. */
const OPERATION_OF = {
  download: 'read',
  upload: 'create',
  delete: 'delete',
} as const satisfies Record<BucketFileRuleAction, 'read' | 'create' | 'delete'>

/** What a condition reads about one file, stored or about to be. */
export interface BucketFileFacts {
  readonly key: string
  /** The account that stored it (or would store it); absent when nobody is recorded. */
  readonly uploadedBy?: string | undefined
  readonly mimeType?: string | undefined
}

/**
 * The folder of a key: its first segment (`receipts/taxi.pdf` is in
 * `receipts`). A key holding no `/` has no folder.
 */
export const folderOfKey = (key: string): string | undefined => {
  const slash = key.indexOf('/')
  return slash < 0 ? undefined : key.slice(0, slash)
}

/** The file as the row rule reads it: one value per field a condition may name. */
export const bucketFileRuleRecord = (
  facts: BucketFileFacts
): Readonly<Record<string, unknown>> => ({
  uploadedBy: facts.uploadedBy,
  folder: folderOfKey(facts.key),
  key: facts.key,
  mimeType: facts.mimeType,
})

/** `ctx` for a file condition: every fact it may name holds one value. */
export const bucketFileRuleContext = (ctx: ReaderFacts): CurrentUserContext =>
  withHeldFields(ctx, { fields: [] }, undefined)

/** Whether `bucket` states a condition for `action`. */
export const declaresBucketFileRule = (bucket: Bucket, action: BucketFileRuleAction): boolean =>
  bucket.permissions?.fileRules?.[action] !== undefined

/**
 * The bucket's file conditions as row rules, each exemption carried so both
 * evaluators honour it, or `undefined` when the bucket states none.
 */
export const bucketFileRowRules = (bucket: Bucket): RowLevelPermissions | undefined => {
  const rules = bucket.permissions?.fileRules
  if (rules === undefined) return undefined
  return carryExemptRoles({
    ...(rules.download !== undefined ? { read: rules.download } : {}),
    ...(rules.upload !== undefined ? { create: rules.upload } : {}),
    ...(rules.delete !== undefined ? { delete: rules.delete } : {}),
  })
}

/**
 * Whether the caller whose context is `ctx` may perform `action` on the file
 * `facts` describes, under the bucket's condition. No condition passes; a
 * caller with no context fails one that exists. This narrows the action's
 * permission and is judged after it, never instead of it.
 */
export const permitsBucketFileUnderRule = (
  bucket: Bucket,
  action: BucketFileRuleAction,
  facts: BucketFileFacts,
  ctx: CurrentUserContext | undefined
): boolean =>
  !declaresBucketFileRule(bucket, action) ||
  rowPassesRule(bucketFileRowRules(bucket), OPERATION_OF[action], bucketFileRuleRecord(facts), ctx)
