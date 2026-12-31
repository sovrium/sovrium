/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What explore types into a form control: a VALID value read off the control's
 * native attributes, and one value per applicable INVALID class. Pure.
 *
 * The console stamps no general field-type attribute, so the signal is the
 * element itself, in priority order: `type`, then `inputmode`, then the
 * constraints (`min`/`max`/`step`, `maxlength`, `pattern`, `accept`). Dates
 * derive from `--clock`, never from the machine. A `select` takes its FIRST
 * REAL option (never a literal: owner and assignee options are engine-generated
 * user ids), and a file input a synthesised file chosen from `accept`.
 */

import type { SynthKind } from './synth-files'

export interface FieldSignal {
  readonly tag: 'input' | 'textarea' | 'select'
  readonly type?: string
  readonly inputmode?: string
  readonly name?: string
  readonly required: boolean
  readonly min?: string
  readonly max?: string
  readonly step?: string
  readonly maxlength?: number
  readonly pattern?: string
  readonly accept?: string
  /** For a select: the values of its options, the placeholder included. */
  readonly options?: readonly string[]
}

export type FieldValue =
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'select'; readonly value: string }
  | { readonly kind: 'check'; readonly value: boolean }
  | { readonly kind: 'file'; readonly synth: SynthKind; readonly name: string }
  | { readonly kind: 'skip'; readonly reason: string }

export const INVALID_CLASSES = [
  'empty-required',
  'bad-email',
  'bad-url',
  'too-long',
  'out-of-range',
  'pattern-mismatch',
] as const
export type InvalidClass = (typeof INVALID_CLASSES)[number]

const numberIn = (field: FieldSignal): string => {
  const min = field.min === undefined ? undefined : Number(field.min)
  const max = field.max === undefined ? undefined : Number(field.max)
  if (min !== undefined && Number.isFinite(min)) return String(min)
  if (max !== undefined && Number.isFinite(max)) return String(Math.min(max, 1))
  return '1'
}

const fileKind = (accept: string | undefined): SynthKind => {
  const a = (accept ?? '').toLowerCase()
  if (a.includes('pdf')) return 'pdf'
  if (a.includes('csv') || a.includes('text/')) return 'csv'
  return 'png'
}

/** A value the control should accept. `clock` is the run's ISO instant. */
export const validValueFor = (field: FieldSignal, clock: string): FieldValue => {
  if (field.tag === 'select') {
    const real = (field.options ?? []).find((o) => o !== '')
    return real === undefined
      ? { kind: 'skip', reason: 'select with no real option' }
      : { kind: 'select', value: real }
  }
  const day = clock.slice(0, 10)
  switch (field.type) {
    case 'hidden':
    case 'submit':
    case 'button':
      return { kind: 'skip', reason: `${field.type} input` }
    case 'checkbox':
    case 'radio':
      return { kind: 'check', value: true }
    case 'file': {
      const synth = fileKind(field.accept)
      return { kind: 'file', synth, name: `explore.${synth}` }
    }
    case 'email':
      return { kind: 'text', value: 'explore@capture.example' }
    case 'url':
      return { kind: 'text', value: 'https://example.com/explore' }
    case 'tel':
      return { kind: 'text', value: '+33 1 99 00 45 67' }
    case 'number':
    case 'range':
      return { kind: 'text', value: numberIn(field) }
    case 'date':
      return { kind: 'text', value: day }
    case 'datetime-local':
      return { kind: 'text', value: `${day}T10:00` }
    case 'time':
      return { kind: 'text', value: '10:00' }
    case 'month':
      return { kind: 'text', value: day.slice(0, 7) }
    case 'color':
      return { kind: 'text', value: '#3366cc' }
    case 'password':
      return { kind: 'text', value: 'Explore-Pass-123!' }
    default:
      break
  }
  if (field.inputmode === 'numeric' || field.inputmode === 'decimal')
    return { kind: 'text', value: numberIn(field) }
  if (field.inputmode === 'email') return { kind: 'text', value: 'explore@capture.example' }
  const base = 'Explore value'
  return {
    kind: 'text',
    value: field.maxlength === undefined ? base : base.slice(0, Math.max(1, field.maxlength)),
  }
}

/** The invalid classes that apply to a control, in a fixed order. */
export const invalidClassesFor = (field: FieldSignal): readonly InvalidClass[] =>
  INVALID_CLASSES.filter((c) => {
    switch (c) {
      case 'empty-required':
        return field.required
      case 'bad-email':
        return field.type === 'email'
      case 'bad-url':
        return field.type === 'url'
      case 'too-long':
        return field.maxlength !== undefined && field.tag !== 'select'
      case 'out-of-range':
        return (
          (field.type === 'number' || field.type === 'range') &&
          (field.min !== undefined || field.max !== undefined)
        )
      case 'pattern-mismatch':
        return field.pattern !== undefined
    }
  })

/** The value that breaks `cls` for this control. */
export const invalidValueFor = (cls: InvalidClass, field: FieldSignal): FieldValue => {
  switch (cls) {
    case 'empty-required':
      return field.tag === 'select' ? { kind: 'select', value: '' } : { kind: 'text', value: '' }
    case 'bad-email':
      return { kind: 'text', value: 'not-an-email' }
    case 'bad-url':
      return { kind: 'text', value: 'not a url' }
    case 'too-long':
      return { kind: 'text', value: 'x'.repeat((field.maxlength ?? 10) + 5) }
    case 'out-of-range':
      return {
        kind: 'text',
        value:
          field.max !== undefined
            ? String(Number(field.max) + 1)
            : String(Number(field.min ?? 0) - 1),
      }
    case 'pattern-mismatch':
      return { kind: 'text', value: '~~~' }
  }
}
