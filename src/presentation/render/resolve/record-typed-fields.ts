/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mapStringsFillingAddresses } from '@/domain/kernel/url/action-url'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'
import { fillRecordIntoTypedField } from '@/presentation/render/elements/button-navigate-action'
import { withEditSelectRecord } from './edit-select-record'
import { readerZoneCurrentLabelOf } from './reader-zone-substitution'
import { fillAddress, holdAddresses, isAddressProp } from './record-address-attributes'
import { withCrumbText } from './record-crumb-text'
import { fillProseField } from './record-template-substitution'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * The keys `substituteRecordInComponent` (`record-substitution.ts`) handles
 * itself, whose semantics (escaping, the plain-text pin, filters,
 * `visibility.record`) a blind string replace would destroy.
 */
const RECORD_SUBSTITUTION_OWN_KEYS = ['props', 'content', 'dataSource', 'children'] as const

/**
 * One typed field filled from the record: `fillField` fills it (a navigate
 * `action`, an endpoint, a request address), and each address an element
 * opens that the record begins is held to the address check, `undefined`
 * (cleared over the authored token) when the check refuses it, at the top and
 * at any depth below.
 */
function fillTypedField(
  key: string,
  value: unknown,
  fillField: (key: string, value: unknown) => unknown,
  fill: (text: string) => string
): unknown {
  if (key === 'action') return fillField(key, value)
  if (isAddressProp(key) && typeof value === 'string') return fillAddress(key, value, fill)
  return holdAddresses(value, fillField(key, value), fill)
}

/**
 * Substitute `$record.*` into a component's own TYPED fields — every string
 * leaf outside the four keys handled explicitly.
 *
 * A button picker's action keeps its field's token for the pick, and the node
 * gains the record's value of that field (`edit-select-record.ts`).
 *
 * An endpoint among them (a code block's `contentFrom`, an option source), and
 * an address a request is sent to (a fetch action's `url`, a toast's
 * `actionUrl`), take each record value as ONE value
 * (`mapStringsFillingAddresses`). A field is filled with its component's `type`
 * beside it, so a key the component itself carries is told as one inside it is.
 *
 * Returns a PARTIAL meant to be spread over the component.
 */
export function substituteRecordInTypedFields(
  component: Component,
  record: Record<string, unknown>
): Partial<Component> {
  const substitute = (value: string, encode?: (text: string) => string): string =>
    value.includes('$record.') ? substituteRecordVars(value, record, encode) : value
  const fill = (key: string, value: unknown): unknown =>
    key === 'action'
      ? fillRecordIntoTypedField(key, value, substitute)
      : (
          mapStringsFillingAddresses({ type: component.type, [key]: value }, substitute) as Record<
            string,
            unknown
          >
        )[key]

  const fields = Object.fromEntries(
    Object.entries(withEditSelectRecord(component, record))
      .filter(([key]) => !(RECORD_SUBSTITUTION_OWN_KEYS as readonly string[]).includes(key))
      .map(([key, value]) => [
        key,
        fillProseField(key, value, record) ?? fillTypedField(key, value, fill, substitute),
      ])
  )
  const { currentLabel } = component as { readonly currentLabel?: unknown }
  return {
    ...fields,
    ...readerZoneCurrentLabelOf(currentLabel, withCrumbText(record)),
  } as Partial<Component>
}
