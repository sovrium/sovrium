/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { describingRecordFields } from '@/presentation/render/elements/crud-form/describing-record-fields'
import { RECORD_FIELDS_KEY } from '@/presentation/render/elements/crud-form/endpoint-form-with-record'
import { stampTree } from './auth-form-facts-stamp'
import type { App } from '@/domain/models/app'
import type { FieldWriter } from '@/domain/models/app/tables/field-write-permission-service'

/** Where an organisation is opened. */
const OPENING_ADDRESS = '/api/organizations'

/** A form posting to that address. */
const opensOrganization = (node: Readonly<Record<string, unknown>>): boolean => {
  const { type, endpoint } = node
  return (
    type === 'form' &&
    isRecord(endpoint) &&
    endpoint['url'] === OPENING_ADDRESS &&
    (endpoint['method'] ?? 'POST') === 'POST'
  )
}

/**
 * `components` with every form that opens an organisation handed the fields of
 * the record describing it: read off `app`, the app whose organisations are
 * opened (the operator's own on a mounted console), for `opener`, in `lang`.
 * The same reference in an app keeping no such record, or asking nothing for it.
 */
export function stampOpeningForms<T>(
  components: T,
  app: App,
  opener: FieldWriter | undefined,
  lang: string | undefined
): T {
  if (app.auth?.organizations?.table === undefined) return components
  const fields = describingRecordFields(app, opener, lang)
  if (fields.length === 0) return components
  return stampTree(components, (node) =>
    opensOrganization(node) ? { ...node, [RECORD_FIELDS_KEY]: fields } : node
  ) as T
}
