/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a picture choice (`image` on a question's options) that cannot be
 * drawn, naming the form and the field: pictures on some options only (the
 * cards would not line up, and an option without one would read as missing),
 * and pictures on a question whose control has no place for one: a `select`
 * drawn as a list, a ranking, or any question that is not a `radio` or a
 * `multi-select`. A table field's `options` narrow a select column, which a
 * picture choice draws as cards whichever of the two it is. The address of
 * each picture is the schema's to check.
 */

/** The standalone questions a picture choice draws as cards. */
const PICTURE_INPUTS: ReadonlySet<string> = new Set(['radio', 'multi-select'])

interface PictureFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly inputType?: string
  readonly options?: ReadonlyArray<{ readonly value: string; readonly image?: string }>
}

interface PictureFormShape {
  readonly name: string
  readonly fields?: ReadonlyArray<PictureFieldShape>
}

/** The first refusal for one field's pictures, if any. */
const refuseField = (form: PictureFormShape, field: PictureFieldShape): string | undefined => {
  const options = field.options ?? []
  const pictured = options.filter((option) => option.image !== undefined).length
  if (pictured === 0) return undefined
  const name = field.kind === 'table-field' ? field.column : field.name
  const where = `forms '${form.name}' field '${name ?? field.kind}'`
  if (field.kind === 'standalone' && !PICTURE_INPUTS.has(field.inputType ?? '')) {
    return `${where}: pictures on its options make a picture choice, which only a radio or a multi-select question can be (a ${field.inputType ?? 'question'} has no place for them)`
  }
  return pictured === options.length
    ? undefined
    : `${where}: a picture choice gives every option a picture; ${pictured} of its ${options.length} options carry one`
}

/** The first picture-choice refusal across the forms, if any. */
export const validateFormPictureChoices = (
  forms: ReadonlyArray<PictureFormShape>
): string | undefined =>
  forms.reduce<string | undefined>(
    (acc, form) =>
      acc ??
      (form.fields ?? []).reduce<string | undefined>(
        (found, field) => found ?? refuseField(form, field),
        undefined
      ),
    undefined
  )
