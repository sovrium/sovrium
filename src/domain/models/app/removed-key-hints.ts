/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { migrationHintForRemovedActionsKey } from './actions/removed-keys'
import { migrationHintForRemovedAnalyticsKey } from './analytics/removed-keys'
import { readModelKeyHint } from './app-read-model-binding-validation'
import { migrationHintForRemovedAuthKey } from './auth/removed-keys'
import { migrationHintForRemovedAutomationsKey } from './automations/removed-keys'
import { revealKeyHint } from './automations/trigger/trigger-reveal-validation'
import { migrationHintForRemovedConnectionsKey } from './connections/removed-keys'
import { DesignComponentsSchema } from './design/components'
import { migrationHintForRemovedKey } from './design/removed-keys'
import { migrationHintForRemovedHostedFormKey } from './forms/removed-keys'
import { migrationHintForRemovedLanguagesKey } from './languages/removed-keys'
import { migrationHintForRemovedOnSuccessKey } from './pages/components/action-success-removed-keys'
import { migrationHintForRemovedEventCalendarKey } from './pages/components/component-types/data/calendar/removed-keys'
import { migrationHintForRemovedFormKey } from './pages/components/component-types/data/form/removed-keys'
import { migrationHintForRemovedTableKey } from './pages/components/component-types/data/table/removed-keys'
import { migrationHintForRemovedSidebarKey } from './pages/components/component-types/layout/removed-keys'
import { migrationHintForRemovedModuleKey } from './pages/components/component-types/modules/removed-keys'
import { migrationHintForPromotedTypeKey } from './pages/components/component-types/promoted-removed-keys'
import { RENAMED_COMPONENT_TYPES } from './pages/components/component-types/renamed-types'
import { migrationHintForRepurposedTypeKey } from './pages/components/component-types/repurposed-removed-keys'
import { migrationHintForRemovedCommentsKey } from './pages/components/component-types/specialty/removed-keys'
import { migrationHintForRemovedDataSourceKey } from './pages/components/data-source-removed-keys'
import { fileUploadCaptureKeyHint } from './pages/file-upload-capture-validation'
import { migrationHintForRemovedPageMetaKey } from './pages/meta/removed-keys'
import { printActionKeyHint } from './pages/page-print-validation'
import { subMenuReadGateKeyHint } from './pages/read-state-gate-validation'
import { migrationHintForRemovedPagesKey } from './pages/removed-keys'
import { migrationHintForRemovedSelectionFieldKey } from './tables/fields/field-types/selection/removed-keys'
import { migrationHintForRemovedTablesKey } from './tables/removed-keys'
import { encryptedKeyHint } from './tables/write-only-validation'
import type { ExcessKeyNode } from '@/domain/kernel/config-parsing/decode-problems'

/**
 * `design.components` is keyed by component type, so a renamed type is a renamed key there too —
 * for the types that key accepts (`command` draws no server markup and takes no entry).
 */
const RENAMED_DESIGN_COMPONENT_KEYS: ReadonlyMap<string, string> = new Map(
  RENAMED_COMPONENT_TYPES.filter(([, { replacement }]) =>
    Object.hasOwn(DesignComponentsSchema.fields, replacement)
  ).map(([name, { replacement }]) => [
    name,
    `\`design.components.${name}\` is now \`design.components.${replacement}\`: the component type was renamed to the name shadcn/ui gives it.`,
  ])
)

/**
 * The migration sentence for a key the decoder refused as excess, asked of each
 * module that keeps a list of removed or refused keys, first answer wins:
 * `design` keys (renamed component types under `design.components` included), then the hosted form's fields,
 * a table's single-select fields,
 * the page `table`, the page `form`, the `event-calendar`,
 * the shared modules every data component spreads (its `search` box), a data source (its `system` read
 * included), an `onSuccess`, a `sidebar`, a `comments` thread, the promoted
 * component types and the repurposed ones, then one module per area of the app (`tables`, `auth`,
 * `automations`, action templates, `connections`, `analytics`, `languages`, a page's `meta`, a page itself). `undefined` when none of
 * them knows the key.
 *
 * @param path - Dotted path of the node holding the key.
 * @param discriminant - The node's `type` literal, when it has one.
 * @param key - The property name the author wrote.
 */
type HintLookup = (
  path: string,
  discriminant: string | undefined,
  key: string,
  node?: ExcessKeyNode
) => string | undefined

/** Each module's answer, asked in order. */
const HINT_LOOKUPS: readonly HintLookup[] = [
  (path, _discriminant, key) => migrationHintForRemovedKey(path, key),
  (path, _discriminant, key) =>
    path === 'design.components' ? RENAMED_DESIGN_COMPONENT_KEYS.get(key) : undefined,
  (path, _discriminant, key) => migrationHintForRemovedHostedFormKey(path, key),
  migrationHintForRemovedSelectionFieldKey,
  (_path, discriminant, key) => migrationHintForRemovedTableKey(discriminant, key),
  migrationHintForRemovedFormKey,
  (_path, discriminant, key) => migrationHintForRemovedEventCalendarKey(discriminant, key),
  (_path, discriminant, key) => migrationHintForRemovedModuleKey(discriminant, key),
  (path, _discriminant, key) => migrationHintForRemovedDataSourceKey(path, key),
  (path, _discriminant, key) => migrationHintForRemovedOnSuccessKey(path, key),
  (_path, discriminant, key) => migrationHintForRemovedSidebarKey(discriminant, key),
  (_path, discriminant, key) => migrationHintForRemovedCommentsKey(discriminant, key),
  (_path, discriminant, key) => migrationHintForPromotedTypeKey(discriminant, key),
  (_path, discriminant, key) => migrationHintForRepurposedTypeKey(discriminant, key),
  encryptedKeyHint,
  revealKeyHint,
  (_path, discriminant, key) => fileUploadCaptureKeyHint(discriminant, key),
  printActionKeyHint,
  subMenuReadGateKeyHint,
  readModelKeyHint,
  (path, _discriminant, key) => migrationHintForRemovedTablesKey(path, key),
  (path, _discriminant, key) => migrationHintForRemovedAuthKey(path, key),
  (path, _discriminant, key) => migrationHintForRemovedAutomationsKey(path, key),
  (path, _discriminant, key) => migrationHintForRemovedActionsKey(path, key),
  (path, _discriminant, key) => migrationHintForRemovedConnectionsKey(path, key),
  (path, _discriminant, key) => migrationHintForRemovedAnalyticsKey(path, key),
  (path, _discriminant, key) => migrationHintForRemovedLanguagesKey(path, key),
  (path, _discriminant, key) => migrationHintForRemovedPageMetaKey(path, key),
  (path, _discriminant, key) => migrationHintForRemovedPagesKey(path, key),
]

export const migrationHintForExcessKey = (
  path: string,
  discriminant: string | undefined,
  key: string,
  node?: ExcessKeyNode
): string | undefined =>
  HINT_LOOKUPS.reduce<string | undefined>(
    (found, lookup) => found ?? lookup(path, discriminant, key, node),
    undefined
  )
