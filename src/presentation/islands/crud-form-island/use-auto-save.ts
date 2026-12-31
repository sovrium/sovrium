/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { LOCAL_ZONE, toLocalInputValue } from '@/domain/kernel/time/zoned-datetime'
import { toDateInputValue } from '@/presentation/design/field-control-attributes'
import { fieldWidgetOf, recordValueText } from '@/presentation/design/field-type-behavior'
import { type FieldDef } from '../parts/crud-form/fields'
import { readLinkedIds } from '../parts/crud-form/record-picker-value'
import { clearMarkOf, isMarkedCleared, toWireFields } from '../parts/crud-form/wire-values'
import { AUTO_SAVE_DEBOUNCE_MS } from '../runtime/auto-save-debounce'
import { readsAsTrue } from '../runtime/cell-value-semantics'
import { type CrudFormIslandProps, type FormState, type SubmitContext } from './types'

type Texts = Readonly<Record<string, string>>

/** A plain decimal: digits, at most one point, an optional minus. */
const PLAIN_DECIMAL = /^-?\d*\.?\d*$/

/** A decimal as its exact text, without leading or trailing zeros. Never a float. */
const exactDecimal = (text: string): string =>
  PLAIN_DECIMAL.test(text)
    ? text
        .replace(/^(-?)0+(?=\d)/, '$1')
        .replace(/(\.\d*?)0+$/, '$1')
        .replace(/\.$/, '')
    : text

/** A list as its items, whether JSON text or a comma list. */
function listItems(text: string): string {
  const items = text.startsWith('[')
    ? readLinkedIds(text, true)
    : text
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '')
  return items.join('\n')
}

/** The widgets whose value is a list of items. */
const LIST_WIDGET = /^(multi-select|record-picker|user-picker)$/

/** A non-empty text as the value a control of the field's kind reads, or `undefined` for plain text. */
function typedValue(field: FieldDef, trimmed: string): string | undefined {
  const widget = fieldWidgetOf(field.type)
  if (field.type === 'array' || LIST_WIDGET.test(widget)) return listItems(trimmed)
  // Both sides hold an instant: compared as the minute the control shows.
  if (widget === 'datetime')
    return toLocalInputValue(trimmed, field.timeZone ?? LOCAL_ZONE) || trimmed
  if (widget === 'date') return toDateInputValue(trimmed) || trimmed
  if (widget === 'checkbox') return String(readsAsTrue(trimmed))
  if (widget === 'number') return exactDecimal(trimmed)
  return undefined
}

/**
 * A field's text as the value it stands for, so two encodings of one value
 * compare equal: a record's value, and the text the form holds or a
 * server-drawn form carried into it. An empty text is no value at all.
 */
function valueOf(field: FieldDef, text: string): string {
  const trimmed = text.trim()
  return trimmed === '' ? '' : (typedValue(field, trimmed) ?? text)
}

/**
 * The changed fields as the write sends them. A plain decimal a floating-point
 * number cannot hold exactly is sent as its text, which the column stores as
 * typed, to the last digit.
 */
function wireFieldsOf(ctx: SubmitContext, changed: Readonly<Record<string, string>>) {
  return Object.fromEntries(
    Object.entries(toWireFields(ctx.fields, changed, ctx.uiStrings)).map(([name, sent]) => {
      const text = exactDecimal((changed[name] ?? '').trim())
      const inexact = typeof sent === 'number' && PLAIN_DECIMAL.test(text) && String(sent) !== text
      return [name, inexact ? text : sent]
    })
  )
}

/** What the record stores for each field, as the form read it. */
function storedValues(fields: readonly FieldDef[], record: CrudFormIslandProps['record']): Texts {
  return Object.fromEntries(fields.map((f) => [f.name, recordValueText(record?.[f.name])]))
}

/**
 * Whether a field still holds what it opened on without the reader changing it:
 * the default a field the record leaves empty opens on. Opening the page never
 * writes it, and it is not what the record holds either.
 */
function opensOnDefault(field: FieldDef, value: string, stored: string): boolean {
  if (valueOf(field, stored) !== '') return false
  const opened = field.defaultValue === undefined ? '' : String(field.defaultValue)
  return valueOf(field, value) === valueOf(field, opened)
}

/**
 * The fields whose value differs from what the record stores, compared by
 * value. Only those are sent, so untouched columns are never re-written
 * (APP-AUTOSAVE-026). A field the reader never changed that still shows the
 * default it opened on is left out; every change she makes is sent, even
 * back to that default.
 */
function changedFields(
  fields: readonly FieldDef[],
  values: Texts,
  stored: Texts,
  changedByReader: ReadonlySet<string>
): Record<string, string> {
  return Object.fromEntries(
    fields.flatMap((f) => {
      const value = values[f.name] ?? ''
      const held = stored[f.name] ?? ''
      if (valueOf(f, value) === valueOf(f, held)) return []
      if (!changedByReader.has(f.name) && opensOnDefault(f, value, held)) return []
      return [
        [f.name, value] as const,
        // A cleared field carries its mark, so the save sends it as `null`.
        ...(isMarkedCleared(values, f.name) ? [[clearMarkOf(f.name), '1'] as const] : []),
      ]
    })
  )
}

/** One save as sent: whether it is still the last one, and how to take it back if refused. */
interface SentSave {
  readonly isLatest: () => boolean
  readonly refused: () => void
}

/**
 * What the form knows of the record, and of the saves it sent. `stored` is
 * what the record stores: as read, then as each save SENT it, from the moment
 * it is sent, and as another save of the form (its explicit save) held it.
 */
interface SaveBook {
  readonly stored: () => Texts
  readonly send: (sent: Texts, values: Texts) => SentSave
  readonly heldElsewhere: (held: Texts | undefined) => void
}

function createSaveBook(read: Texts): SaveBook {
  let stored = read
  let lastSent = 0
  // The values each auto-save handed the form as held, to tell its own saves from others.
  const ownHeld = new WeakSet<Texts>()
  return {
    stored: () => stored,
    send: (sent, values) => {
      const before = stored
      stored = { ...before, ...sent }
      ownHeld.add(values)
      lastSent += 1
      const number = lastSent
      return {
        isLatest: () => number === lastSent,
        // A refused save leaves the record as it was, where no later save replaced it.
        refused: () => {
          stored = Object.fromEntries(
            Object.entries(stored).map(([name, text]) => [
              name,
              text === sent[name] ? (before[name] ?? '') : text,
            ])
          )
        },
      }
    },
    heldElsewhere: (held) => {
      if (held && !ownHeld.has(held)) stored = { ...stored, ...held }
    },
  }
}

/**
 * Sends the changed fields. What it sends is held as stored at once, before
 * the answer: a reader going back to an earlier value while this save is on
 * its way is then a change, and is sent too. Skips the network call when
 * nothing changed, so a blur on an untouched field is a no-op.
 */
async function sendAutoSave(
  ctx: SubmitContext,
  book: SaveBook,
  values: Texts,
  changed: Record<string, string>
): Promise<void> {
  // A link list the editor left alone compares equal, item by item, so it is
  // never sent: sent, it would REPLACE the record's links and take off one
  // made meanwhile, elsewhere.
  if (!ctx.recordId || Object.keys(changed).length === 0) return
  // A cleared field's mark rides along; only field names are ever compared.
  const save = book.send(changed, values)
  ctx.rememberHeld?.(values)
  ctx.setState({ isPending: true })
  try {
    // Each changed link list is the whole set kept: one write removes a link taken off.
    const updated = await ctx.updateRecord.mutateAsync({
      recordId: ctx.recordId,
      fields: wireFieldsOf(ctx, changed),
      linkLists: 'replace',
    })
    // An earlier save answered after a later one was sent says nothing new.
    if (!save.isLatest()) return
    // Auto-save sends no version, but it does produce one. The form's explicit
    // save still declares the version it holds, so it must learn this one — or
    // it would be refused (409) for conflicting with its own auto-save.
    ctx.rememberUpdatedAt?.(updated)
    ctx.setState({ isPending: false })
  } catch (err) {
    save.refused()
    const error = err as { message?: string }
    ctx.setState({ error: error.message ?? 'Auto-save failed', isPending: false })
  }
}

/** The names of the fields whose value moved from `previous` to `values`. */
function movedFields(
  fields: readonly FieldDef[],
  previous: Texts,
  values: Texts
): readonly string[] {
  return fields.filter((f) => values[f.name] !== previous[f.name]).map((f) => f.name)
}

interface UseAutoSaveParams {
  readonly island: CrudFormIslandProps
  readonly values: Record<string, string>
  readonly ctx: SubmitContext
  readonly setState: (s: FormState) => void
}

interface UseAutoSaveResult {
  /** True when auto-save is active for this form (edit mode + auto/onBlur). */
  readonly enabled: boolean
  /** Ref to attach to the `<form>` element for validity checks and blur capture. */
  readonly formRef: React.RefObject<HTMLFormElement | null>
}

/**
 * What the form knows of the record and of the reader's edits, kept for the
 * life of the form: what the record stores, updated as each save is sent and
 * when another save of the form (its explicit save) hands back what it held,
 * and the fields the reader changed. A record the page refreshes later is
 * someone's change, not a new baseline.
 */
function useSaveBook(island: CrudFormIslandProps, values: Texts, ctx: SubmitContext) {
  const [book] = useState(() => createSaveBook(storedValues(island.fields, island.record)))
  const seenHeld = useRef(ctx.heldValues)
  if (ctx.heldValues !== seenHeld.current) {
    seenHeld.current = ctx.heldValues
    // Another save of this form stored every value it held.
    book.heldElsewhere(ctx.heldValues)
  }
  const changedByReader = useRef<ReadonlySet<string>>(new Set())
  const seenValues = useRef(values)
  if (values !== seenValues.current) {
    const moved = movedFields(island.fields, seenValues.current, values)
    changedByReader.current = new Set([...changedByReader.current, ...moved])
    seenValues.current = values
  }
  return { book, changedByReader }
}

/**
 * Wires automatic persistence of form edits.
 *
 * Auto-save activates only for `update` (edit) mode with a resolved
 * `recordId` and an `autoSave.saveMode` of `auto` or `onBlur`:
 *
 * - `auto`   — debounced save after each keystroke (Airtable-like). The
 *   debounce window is {@link AUTO_SAVE_DEBOUNCE_MS}.
 * - `onBlur` — save when an edited field loses focus (Notion-like).
 *
 * Create-mode forms never auto-save (APP-AUTOSAVE-028): an explicit submit is
 * always required to create a new record.
 *
 * Before any save the hook runs `form.checkValidity()`; if a native HTML
 * constraint (e.g. `type="email"`) fails, the save is skipped so invalid
 * values are never persisted (APP-AUTOSAVE-025).
 *
 * Only fields whose value differs from what the record stores are sent:
 * opening the page sends nothing, and neither does the page taking a save back.
 */
export function useAutoSave(params: UseAutoSaveParams): UseAutoSaveResult {
  const { island, values, ctx } = params
  const formRef = useRef<HTMLFormElement | null>(null)
  const saveMode = island.autoSave?.saveMode
  const enabled =
    island.operation === 'update' &&
    !!island.recordId &&
    (saveMode === 'auto' || saveMode === 'onBlur')
  const { book, changedByReader } = useSaveBook(island, values, ctx)

  // The latest values and save context, kept in refs: a save reads them fresh,
  // and only an edit of the values arms one. The page taking back a save
  // re-renders the form with a refreshed record; that alone never saves again.
  const valuesRef = useRef(values)
  valuesRef.current = values
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx

  const runSave = useCallback(() => {
    const form = formRef.current
    // Skip persistence when a native HTML constraint fails (e.g. invalid email).
    if (form && !form.checkValidity()) return
    const latest = ctxRef.current
    const { current } = valuesRef
    const diffed = changedFields(latest.fields, current, book.stored(), changedByReader.current)
    void sendAutoSave(latest, book, current, diffed)
  }, [book, changedByReader])

  // `auto` mode: debounce a save after each value change.
  useEffect(() => {
    if (!enabled || saveMode !== 'auto') return
    const handle = setTimeout(runSave, AUTO_SAVE_DEBOUNCE_MS)
    return () => clearTimeout(handle)
  }, [enabled, saveMode, runSave, values])

  // `onBlur` mode: persist when an edited field loses focus.
  useEffect(() => {
    if (!enabled || saveMode !== 'onBlur') return
    const form = formRef.current
    if (!form) return
    const onBlur = () => runSave()
    form.addEventListener('focusout', onBlur)
    return () => form.removeEventListener('focusout', onBlur)
  }, [enabled, saveMode, runSave])

  return { enabled, formRef }
}
