/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write-only field in an edit form bound to a record: a set-or-replace
 * control.
 *
 * Nobody reads the value back, so the form never receives it: the record it is
 * handed is read under the records API's own plan, which withholds every
 * write-only column, and the control is drawn EMPTY. Its helper says whether a
 * value is stored ("Set" / "Not set", the `_writeOnly` flag the records API
 * answers the same reader) and nothing else. Left empty, the save leaves the
 * stored value as it is (`form-update-fields.ts` on a native post, the
 * `writeOnly` mark in `wire-values.ts` on a script save); typed into, it
 * replaces it. Who gets the control is the field's write rule, as for any
 * other field (`updateFieldDefsForReader`).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { stampedWritableWriteOnly } from '@/presentation/render/props/writable-write-only-fields'
import type { ResolvedFieldDef } from './crud-form-types'
import type { Languages } from '@/domain/models/app/languages'
import type { Tables } from '@/domain/models/app/tables'

/** The names of the fields `table` declares write-only. */
export const writeOnlyNamesOf = (table: Tables[number] | undefined): ReadonlySet<string> =>
  new Set(
    (table?.fields ?? [])
      .filter((field) => (field as { readonly writeOnly?: unknown }).writeOnly === true)
      .map((field) => field.name)
  )

/** The words the helper says, in the page's language. */
const presenceWords = (context: {
  readonly lang?: string | undefined
  readonly languages?: Languages | undefined
}): { readonly set: string; readonly unset: string } => {
  const lang = context.lang ?? context.languages?.default
  return {
    set: resolveInterpreterString('form.writeOnlySet', lang, context.languages),
    unset: resolveInterpreterString('form.writeOnlyUnset', lang, context.languages),
  }
}

/**
 * `defs` with each write-only field drawn as a set-or-replace control: marked
 * `writeOnly`, never required (empty keeps the stored value), a single-line
 * text masked as it is typed, and its helper saying whether `record`'s
 * `_writeOnly` flag reports a value. A reader the flag is not given for gets no
 * helper word. A form drawn before its record is known, in the sheet a row
 * opens, carries both helpers (`presence`): the sheet picks one from the flag of
 * the row that opens it.
 *
 * A field the form offers unread (`unreadFieldsOffered`) is drawn as declared,
 * says nothing of what is stored, and is saved the same way: never required,
 * and left empty it keeps the stored value.
 */
export function withWriteOnlyControls(
  defs: readonly ResolvedFieldDef[],
  input: {
    readonly table: Tables[number] | undefined
    readonly record: Readonly<Record<string, unknown>>
    readonly context: {
      readonly lang?: string | undefined
      readonly languages?: Languages | undefined
    }
    readonly component?: { readonly props?: unknown } | undefined
  }
): readonly ResolvedFieldDef[] {
  const names = writeOnlyNamesOf(input.table)
  const unread = stampedWritableWriteOnly(input.component ?? {})
  if (names.size === 0 && unread.size === 0) return defs
  const writeOnly = input.record['_writeOnly']
  const flags = isRecord(writeOnly) ? writeOnly : {}
  const words = presenceWords(input.context)
  return defs.map((def) => {
    if (!names.has(def.name))
      return unread.has(def.name) ? { ...def, writeOnly: true, required: false } : def
    const helper = (word: string): string =>
      def.description === undefined ? word : `${def.description} (${word})`
    const presence = { set: helper(words.set), unset: helper(words.unset) }
    const flag = flags[def.name]
    const description =
      flag === true ? presence.set : flag === false ? presence.unset : def.description
    const { defaultValue: _defaultValue, ...rest } = def
    return {
      ...rest,
      writeOnly: true,
      required: false,
      autocomplete: 'off',
      ...(def.type === 'single-line-text' ? { control: 'password' as const } : {}),
      ...(description === undefined ? {} : { description }),
      ...(input.record['id'] === undefined ? { presence } : {}),
    }
  })
}
