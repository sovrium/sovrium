/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every `$currentUser.attributes.<name>` a row rule, a view's filters or a
 * page data source's filter names must be declared in `auth.attributes`: a typo would otherwise
 * silently admit no row. Refused by `sovrium validate` and the boot.
 */

import { classifyCurrentUserValue } from '@/domain/models/app/pages/current-user-ref'
import type { AuthAttribute } from '@/domain/models/app/auth/attributes'

/** The attribute names a value names as `$currentUser.attributes.<name>`, in either form. */
const attributeNamesOf = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : [value]).flatMap((entry: unknown) => {
    const classified = classifyCurrentUserValue(entry)
    return classified.kind === 'reference' && classified.ref.path.kind === 'attribute'
      ? [classified.ref.path.name]
      : []
  })

/** Every `value` a row rule or a filter holds, at any depth, with no knowledge of its shape. */
const valuesIn = (node: unknown): readonly unknown[] => {
  if (Array.isArray(node)) return node.flatMap(valuesIn)
  if (typeof node !== 'object' || node === null) return []
  const record = node as Readonly<Record<string, unknown>>
  const own = 'value' in record && 'field' in record ? [record['value']] : []
  return [
    ...own,
    ...Object.entries(record)
      .filter(([key]) => key !== 'value')
      .flatMap(([, child]) => valuesIn(child)),
  ]
}

interface ReferencesCheckedApp {
  readonly auth?: { readonly attributes?: readonly AuthAttribute[] | undefined } | undefined
  readonly tables?: ReadonlyArray<{
    readonly name: string
    readonly rowLevelPermissions?: unknown
    readonly views?: ReadonlyArray<{ readonly id: unknown; readonly filters?: unknown }> | undefined
  }>
  readonly pages?: ReadonlyArray<unknown> | undefined
}

/**
 * The first `$currentUser.attributes.<name>` a row rule or a page's data
 * source filter names that `auth.attributes` does not declare, as a refusal.
 */
export const validateAttributeReferences = (app: ReferencesCheckedApp): string | undefined => {
  const declared = new Set((app.auth?.attributes ?? []).map((attribute) => attribute.name))
  const inRules = (app.tables ?? []).flatMap((table) =>
    valuesIn(table.rowLevelPermissions)
      .flatMap(attributeNamesOf)
      .map((name) => ({ name, where: `table "${table.name}"'s row rule` }))
  )
  const inViews = (app.tables ?? []).flatMap((table) =>
    (table.views ?? []).flatMap((view) =>
      valuesIn(view.filters)
        .flatMap(attributeNamesOf)
        .map((name) => ({ name, where: `table "${table.name}"'s view "${String(view.id)}"` }))
    )
  )
  const inPages = valuesIn(app.pages ?? [])
    .flatMap(attributeNamesOf)
    .map((name) => ({ name, where: 'a page data source filter' }))
  const undeclared = [...inRules, ...inViews, ...inPages].find((entry) => !declared.has(entry.name))
  return undeclared === undefined
    ? undefined
    : `${undeclared.where} reads $currentUser.attributes.${undeclared.name}, an attribute auth.attributes does not declare — declare it, or read one that is declared.`
}
