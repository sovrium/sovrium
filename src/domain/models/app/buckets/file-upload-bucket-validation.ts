/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { declaredBucketNames } from './bucket-identity'
import type { App } from '../app'

/**
 * A STEP STORING INTO OR READING FROM A BUCKET NAMES ONE THE APP DECLARES.
 *
 * The steps are `file/upload`, and the `computer` family's bridges between a
 * person's folder and a bucket, `computer/import` and `computer/export`
 * ([internal ref] D2a). The bucket such a step names is a literal the operator wrote,
 * never a value a run supplies, so it can be checked before the app starts. A
 * name the app does not declare (`buckets`, or the built-in `system`) is
 * refused, naming it: otherwise every delivered file would be stored where no
 * attachment column and no route could reach it. At the app root because it
 * relates `automations` and `actions` to `buckets`. Both places a step is
 * written are walked: every automation, and every reusable action template.
 */

interface UploadStep {
  readonly step: string
  readonly bucket: string
  /** The step's kind as written, `type/operator`. */
  readonly kind: string
}

/** The step kinds that name a bucket to store into or read from. */
const BUCKET_STEP_KINDS: ReadonlySet<string> = new Set([
  'file/upload',
  'computer/import',
  'computer/export',
])

/** The `type/operator` of a node. */
const kindOf = (value: Readonly<Record<string, unknown>>): string =>
  `${String(value['type'])}/${String(value['operator'])}`

/** Whether a node is a step naming a bucket. */
const isUploadStep = (value: Readonly<Record<string, unknown>>): boolean =>
  BUCKET_STEP_KINDS.has(kindOf(value))

/** Every step naming a bucket anywhere under `value`. */
const uploadsIn = (value: unknown, step: string): ReadonlyArray<UploadStep> => {
  if (Array.isArray(value)) return value.flatMap((item) => uploadsIn(item, step))
  if (!isRecord(value)) return []
  const here = typeof value['name'] === 'string' && 'type' in value ? value['name'] : step
  const bucket = isRecord(value['props']) ? value['props']['bucket'] : undefined
  const own =
    isUploadStep(value) && typeof bucket === 'string'
      ? [{ step: here, bucket, kind: kindOf(value) }]
      : []
  return [...own, ...Object.values(value).flatMap((child) => uploadsIn(child, here))]
}

/** One message per step whose `bucket` the app does not declare. */
export const validateFileUploadBuckets = (app: App): readonly string[] => {
  const known = new Set(declaredBucketNames(app.buckets))
  const unknown = (where: string, found: UploadStep): readonly string[] =>
    known.has(found.bucket)
      ? []
      : [
          `${where}: ${found.kind} bucket "${found.bucket}" is not declared; name one of ${[...known].map((name) => `"${name}"`).join(', ')}`,
        ]
  return [
    ...(app.automations ?? []).flatMap((automation) =>
      uploadsIn(automation.actions, '').flatMap((found) =>
        unknown(`automation "${automation.name}", step "${found.step}"`, found)
      )
    ),
    ...(app.actions ?? []).flatMap((template) =>
      uploadsIn(template.action, template.name).flatMap((found) =>
        unknown(`action template "${template.name}", step "${found.step}"`, found)
      )
    ),
  ]
}
