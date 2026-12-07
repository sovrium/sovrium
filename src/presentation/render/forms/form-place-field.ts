/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An address or a location question resolved to what the form draws: an
 * address is a group of one box per part it asks, each with its browser
 * autofill hint, and a search box above them when the question asks for
 * suggestions and the operator named a geocoder; a location is a group of
 * Latitude and Longitude number boxes and, once the page's script runs, a
 * « Use my location » button. Every word is in the page language. A
 * standalone question and a table field bound to a `geolocation` column
 * resolve alike.
 */

import {
  OPTIONAL_ADDRESS_PARTS,
  placeQuestionOf,
} from '@/domain/models/app/forms/form-place-answer-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { isGeocoderConfigured } from '@/domain/models/process-env/geocoder'
import { renderEnv } from '@/presentation/render/page/render-env'
import { resolveDocumentLang } from './form-document-lang'
import type { ResolvedFormField, ResolvedPlaceControl } from './form-resolved-field'
import type { Form } from '@/domain/models/app/forms'
import type { PlaceField } from '@/domain/models/app/forms/form-place-answer-service'
import type { Languages } from '@/domain/models/app/languages'

/** Each address part's word and autofill hint. */
const ADDRESS_BOXES: Readonly<Record<string, { readonly key: string; readonly hint: string }>> = {
  street: { key: 'form.addressStreet', hint: 'address-line1' },
  line2: { key: 'form.addressLine2', hint: 'address-line2' },
  city: { key: 'form.addressCity', hint: 'address-level2' },
  region: { key: 'form.addressRegion', hint: 'address-level1' },
  postalCode: { key: 'form.addressPostalCode', hint: 'postal-code' },
  country: { key: 'form.addressCountry', hint: 'country-name' },
}

/** True when an address field asks for suggestions and the operator named a geocoder. */
const suggests = (field: PlaceField & { readonly address?: { readonly autocomplete?: boolean } }) =>
  field.address?.autocomplete === true && isGeocoderConfigured(renderEnv())

/**
 * The control an address or a location question takes, and its words;
 * nothing for any other field.
 */
export const placeOverlay = (
  field: PlaceField & { readonly address?: { readonly autocomplete?: boolean } },
  column: { readonly name: string; readonly type?: string } | undefined,
  page: { readonly languages: Languages | undefined; readonly activeLang: string | undefined }
): Partial<Pick<ResolvedFormField, 'inputElement' | 'htmlInputType' | 'place'>> => {
  const question = placeQuestionOf(field, column === undefined ? [] : [column])
  if (question === undefined) return {}
  const lang = resolveDocumentLang(page.languages, page.activeLang)
  const word = (key: string): string => resolveInterpreterString(key, lang, page.languages)
  const place: ResolvedPlaceControl =
    question.kind === 'address'
      ? {
          kind: 'address',
          boxes: question.parts.map((part) => ({
            part,
            word: word(ADDRESS_BOXES[part]?.key ?? ''),
            hint: ADDRESS_BOXES[part]?.hint ?? 'off',
            ...(question.required && !OPTIONAL_ADDRESS_PARTS.includes(part)
              ? { missing: word(`${ADDRESS_BOXES[part]?.key ?? ''}MissingNamed`) }
              : {}),
          })),
          ...(suggests(field)
            ? {
                search: {
                  label: word('form.addressSearch'),
                  unavailable: word('form.addressSuggestionsUnavailable'),
                },
              }
            : {}),
        }
      : {
          kind: 'location',
          boxes: [
            { part: 'latitude', word: word('form.locationLatitude') },
            { part: 'longitude', word: word('form.locationLongitude') },
          ],
          device: { label: word('form.locationUse'), unreadable: word('form.locationUnreadable') },
        }
  return { inputElement: question.kind, htmlInputType: question.kind, place }
}

/** True when a form asks a location: its page allows the browser's location to itself. */
export const formAsksLocation = (
  form: Readonly<Pick<Form, 'fields'>>,
  columns: ReadonlyArray<{ readonly name: string; readonly type?: string }>
): boolean =>
  form.fields.some((field) => placeQuestionOf(field as PlaceField, columns)?.kind === 'location')

/** True when a form draws an address search: its page loads the island that draws it. */
export const formDrawsAddressSearch = (form: Readonly<Pick<Form, 'fields'>>): boolean =>
  form.fields.some(
    (field) =>
      field.kind === 'standalone' &&
      field.inputType === 'address' &&
      suggests(field as PlaceField & { readonly address?: { readonly autocomplete?: boolean } })
  )
