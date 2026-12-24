/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import { cn } from '@/presentation/design/class-merge'
import { computeDrawerInputClasses } from '@/presentation/design/drawer-input-default-classes'
import {
  computeFieldErrorClasses,
  computeFieldLabelClasses,
} from '@/presentation/design/field-default-classes'
import { fieldWidgetOf } from '@/presentation/design/field-type-behavior'
import {
  computeFormControlClasses,
  computeFormLayoutClasses,
} from '@/presentation/design/form-layout-classes'
import {
  SHEET_FOOTER_SUBMIT_RECIPE,
  SHEET_PART_RECIPES,
  type ElementPartName,
  type FormPartName,
  type FormParts,
} from '@/presentation/design/form-part-classes'
import {
  computeInputDefaultClasses,
  computeTextareaDefaultClasses,
} from '@/presentation/design/input-default-classes'
import { computeInputGroupFieldClasses } from '@/presentation/design/input-group-field-classes'
import { computeInputGroupClasses } from '@/presentation/design/input-group-root-classes'
import { resolveComponentStyle } from '@/presentation/design/resolve-component-classes'
import { finishedFormPart } from './endpoint-form-parts'
import type { Design } from '@/domain/models/app/design'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'

/** A field as the server sees it: its column type and the control an author chose. */
interface ControlledField {
  readonly type?: unknown
  readonly control?: unknown
  readonly allowMultiple?: unknown
}

/** A control's finished classes: its own, and a single link's input group. */
interface ControlClasses {
  readonly input: string
  readonly group?: string
}

const ELEMENT_PARTS: readonly ElementPartName[] = ['body', 'label', 'submit', 'error', 'summary']

const declared = (styles: ComponentDesignResolution, name: FormPartName): boolean =>
  (styles.parts[name] ?? '') !== ''

const widgetOf = (field: ControlledField): string =>
  typeof field.type === 'string' ? fieldWidgetOf(field.type) : 'text'

/** A page form's controls: a text area, the choice select (the part alone), the record picker, an input. */
const formControlRecipe = (field: ControlledField): string => {
  if (field.control === 'textarea' || widgetOf(field) === 'textarea')
    return computeTextareaDefaultClasses()
  if (widgetOf(field) === 'select') return ''
  if (widgetOf(field) === 'record-picker') return `${computeFormControlClasses()} w-full`
  return computeInputDefaultClasses()
}

/** A record sheet's controls: its text area, its choice select (the part alone), its box input. */
const sheetControlRecipe = (field: ControlledField): string => {
  if (widgetOf(field) === 'textarea' || field.type === 'json')
    return cn(computeDrawerInputClasses(), 'h-auto min-h-20')
  if (field.type === 'single-select' || field.type === 'status') return ''
  return computeDrawerInputClasses()
}

/**
 * The fields, each naming its control's finished classes by index, and those
 * classes listed once each: the `input` part's classes travel once per form,
 * however many fields share them.
 */
const indexInputs = <Field extends object>(
  fields: readonly Field[],
  classesOf: (field: ControlledField) => ControlClasses
): { readonly fields: readonly Field[]; readonly inputs: readonly string[] } => {
  const drawn = fields.map((field) => classesOf(field as ControlledField))
  const inputs = [
    ...new Set(
      drawn.flatMap(({ input, group }) => (group === undefined ? [input] : [input, group]))
    ),
  ]
  return {
    inputs,
    fields: fields.map((field, index) => {
      const { input, group } = drawn[index]!
      return {
        ...field,
        inputPart: inputs.indexOf(input),
        ...(group === undefined ? {} : { groupPart: inputs.indexOf(group) }),
      }
    }),
  }
}

/** The element parts the app declares, finished over each element's recipe. */
const elementParts = (
  styles: ComponentDesignResolution,
  recipes: Readonly<Record<ElementPartName, string>>,
  bodyAuthor?: string
): FormParts =>
  Object.fromEntries(
    ELEMENT_PARTS.filter((name) => declared(styles, name)).map((name) => [
      name,
      finishedFormPart(styles, name, recipes[name], name === 'body' ? bodyAuthor : undefined),
    ])
  )

/** The sheet's element parts: its `submit` finished over both of its Saves. */
const sheetElementParts = (styles: ComponentDesignResolution): FormParts => {
  const parts = elementParts(styles, SHEET_PART_RECIPES)
  return parts.submit === undefined
    ? parts
    : { ...parts, footerSubmit: finishedFormPart(styles, 'submit', SHEET_FOOTER_SUBMIT_RECIPE) }
}

/** The fields and the finished parts, or the fields alone when the app declares no form part. */
const withFormParts = <Field extends object>(
  fields: readonly Field[],
  styles: ComponentDesignResolution | undefined,
  parts: (styles: ComponentDesignResolution) => FormParts,
  classesOf: (styles: ComponentDesignResolution) => (field: ControlledField) => ControlClasses
): { readonly fields: readonly Field[]; readonly formParts?: FormParts } => {
  if (
    styles === undefined ||
    !([...ELEMENT_PARTS, 'input'] as const).some((n) => declared(styles, n))
  )
    return { fields }
  if (!declared(styles, 'input')) return { fields, formParts: parts(styles) }
  const indexed = indexInputs(fields, classesOf(styles))
  return { fields: indexed.fields, formParts: { ...parts(styles), inputs: indexed.inputs } }
}

/**
 * A page form's fields and its parts (`formParts`), finished here so the
 * island lays class strings as they come. The form's own `className` sits over
 * its `body` part, as the island draws its own form.
 */
export const crudFormParts = <Field extends object>(
  fields: readonly Field[],
  styles: ComponentDesignResolution | undefined,
  className: string | undefined
): { readonly fields: readonly Field[]; readonly formParts?: FormParts } =>
  withFormParts(
    fields,
    styles,
    (s) =>
      elementParts(
        s,
        {
          body: computeFormLayoutClasses(),
          label: computeFieldLabelClasses(),
          submit: computeButtonDefaultClasses(),
          error: computeFieldErrorClasses(),
          summary: '',
        },
        className
      ),
    (s) => (field) => ({ input: finishedFormPart(s, 'input', formControlRecipe(field)) })
  )

/**
 * A record sheet's entries and its parts: the sheet's form is a form. A single
 * link's input group carries the part (`groupPart`), its search box inside it
 * the text alone, so the box keeps one border.
 */
export const sheetFormParts = <Entries>(
  entries: Entries,
  design: Design | undefined
): { readonly recordFields: Entries; readonly formParts?: FormParts } => {
  if (!Array.isArray(entries)) return { recordFields: entries }
  const { fields, formParts } = withFormParts(
    entries as readonly object[],
    resolveComponentStyle(design, 'form'),
    (s) => sheetElementParts(s),
    (s) => (field) =>
      field.type === 'relationship' && field.allowMultiple !== true
        ? {
            input: cn(finishedFormPart(s, 'input', computeInputGroupFieldClasses()), 'border-0'),
            group: finishedFormPart(s, 'input', computeInputGroupClasses()),
          }
        : { input: finishedFormPart(s, 'input', sheetControlRecipe(field)) }
  )
  return {
    recordFields: fields as Entries,
    ...(formParts === undefined ? {} : { formParts }),
  }
}
