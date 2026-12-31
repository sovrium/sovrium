/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The server's mark on the parts an island draws only on the records carrying
 * the field they stand on (`isPartDrawnOn`).
 */

import { pruneNodes } from '@/domain/models/app/pages/component-prune-service'
import { someNodeIn } from '@/domain/models/app/pages/component-tree-has-type'
import { readRecordCondition } from './record-visibility'
import type { IsClosed } from './closed-record-fields'
import type { Page } from '@/domain/models/app/pages'
import type { RecordPart } from '@/domain/models/app/tables/condition-match-service'
import type { FieldCondition } from '@/domain/models/app/tables/condition-operators'

/** The key of the mark, which no configuration sets: one written there is taken out. */
const MARK = '_onlyWhereCarried' satisfies keyof RecordPart

/** `node` marked with its conditions on the fields `isOpened` names; the node itself for none. */
export const markedWhereCarried = <N extends object>(node: N, isOpened: IsClosed): N => {
  const { type, visibleWhen } = node as {
    readonly type?: unknown
    readonly visibleWhen?: FieldCondition
  }
  const conditions = [readRecordCondition(node), type === 'button' ? visibleWhen : undefined]
  const marked = conditions.filter((given) => given !== undefined && isOpened(given.field))
  return marked.length === 0 ? node : { ...node, [MARK]: marked }
}

const isMarked = (node: object): boolean => Object.hasOwn(node, MARK)

const withoutMark = (node: object): object =>
  isMarked(node) ? Object.fromEntries(Object.entries(node).filter(([key]) => key !== MARK)) : node

/** A page's components as their author may write them: the mark is the server's alone. */
export const withoutWrittenMarks = (components: Page['components']): Page['components'] =>
  !someNodeIn(components, isMarked)
    ? components
    : (pruneNodes(components, {
        keep: () => true,
        reshape: withoutMark,
      }) as Page['components'])
