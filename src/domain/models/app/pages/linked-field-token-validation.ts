/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One WARNING per token of a page that names a field through a link
 * (`$record.garage.city`): it prints nothing, since a link holds the id of a
 * record and no other field. The config is still accepted; the warning names
 * the page, the token and the lookup that shows the value.
 *
 * Read on the RAW config, as the deprecation warnings are. A template is read
 * where a page places it, against the record of that page.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { linkedFieldTokensIn, type LinkedFieldToken } from './linked-field-token-service'

/** One warning: where the token is, and what to write instead. */
export interface LinkedFieldTokenWarning {
  readonly path: string
  readonly message: string
}

/** The address a page is known by: its path, the first of a path written per language, or its name. */
const addressOf = ({ path, name }: Readonly<Record<string, unknown>>): string => {
  if (typeof path === 'string') return path
  const first = isRecord(path) ? Object.values(path)[0] : undefined
  return String(first ?? name ?? '')
}

/** The lookup `table` already declares of the field a token names, if any. */
const declaredLookup = (tables: unknown, { binding, link, field }: LinkedFieldToken) => {
  const table = (Array.isArray(tables) ? tables : []).find(
    (candidate: unknown) => isRecord(candidate) && candidate['name'] === binding.table
  ) as Readonly<Record<string, unknown>> | undefined
  const fields = Array.isArray(table?.['fields']) ? table['fields'].filter(isRecord) : []
  const lookup = fields.find(
    (candidate) =>
      candidate['type'] === 'lookup' &&
      candidate['relationshipField'] === link &&
      candidate['relatedField'] === field
  )
  return lookup === undefined ? undefined : String(lookup['name'])
}

/** What to write in place of the token. */
const remedyFor = (tables: unknown, found: LinkedFieldToken): string => {
  const lookup = declaredLookup(tables, found)
  const { binding, link, field } = found
  return lookup === undefined
    ? `declare a lookup on \`${binding.table}\` (relationshipField \`${link}\`, relatedField \`${field}\`) and write \`$record.<lookup>\``
    : `write \`$record.${lookup}\`, the lookup of \`${binding.table}\` that copies it`
}

/** One warning per token of a page naming a field through a link. */
export const collectLinkedFieldTokenWarnings = (
  config: unknown
): readonly LinkedFieldTokenWarning[] => {
  if (!isRecord(config) || !Array.isArray(config['pages'])) return []
  const { tables, components: templates } = config
  return config['pages'].flatMap((page: unknown, index) =>
    isRecord(page)
      ? linkedFieldTokensIn(page, { tables, templates }).map((found) => {
          const { path } = found
          return {
            path,
            message: `pages[${String(index)}] (${addressOf(page)}), ${path}: \`${found.token}\` prints nothing, since \`${found.link}\` holds the id of a \`${found.relatedTable}\` record and no other field; ${remedyFor(tables, found)}`,
          }
        })
      : []
  )
}
