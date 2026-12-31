/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { encodeQrSvg } from '@/domain/models/app/links/qr-code-service'
import { resolveText } from '@/presentation/render/forms/form-field-text'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { QrResult } from '@/domain/models/app/links/qr-code-service'

/** The encoder a code is drawn with: the QR encoder, or a counting stand-in in a test. */
type Encode = typeof encodeQrSvg

/** A form's QR codes, each drawn once per declared language for the life of a config. */
export interface FormQrCodes {
  /** The code of `form`'s address on `origin`, in `lang` when it is a declared language. */
  readonly codeOf: (
    form: Readonly<Form>,
    lang: string | undefined,
    origin: string
  ) => QrResult<string>
}

/** `lang` when the app declares it, else none: an undeclared language is not encoded. */
const declaredLanguage = (app: Readonly<App>, lang: string | undefined): string | undefined =>
  app.languages?.supported.some((language) => language.code === lang) === true ? lang : undefined

/**
 * The form's public address: the instance's origin, at its `path` when it
 * declares one, with `?lang=` for a declared language. Nothing else of the
 * request's query is carried.
 */
const formAddressOf = (origin: string, form: Readonly<Form>, lang: string | undefined): string => {
  const path = typeof form.path === 'string' ? form.path : `/forms/${form.name}`
  return `${origin}${path}${lang === undefined ? '' : `?lang=${encodeURIComponent(lang)}`}`
}

/**
 * The QR codes of `app`'s forms, held for as long as this config is served:
 * one per form and declared language (plus the default), so the cache never
 * holds more than the forms times the languages. The route is public and
 * uncached, so a code read a thousand times is drawn once. A config reload
 * builds the routes, and so this cache, anew; a new origin (a server bound
 * again) starts it afresh. The image is named in the language asked
 * (`form.qrTitle`), the title escaped by the encoder.
 */
export const formQrCodes = (app: Readonly<App>, encode: Encode = encodeQrSvg): FormQrCodes => {
  const codes = new Map<string, QrResult<string>>()
  const state = { origin: '' }
  return {
    codeOf: (form, asked, origin) => {
      if (origin !== state.origin) {
        codes.clear()
        state.origin = origin
      }
      const lang = declaredLanguage(app, asked)
      const key = `${form.name}\u0000${lang ?? ''}`
      const known = codes.get(key)
      if (known !== undefined) return known
      const title = resolveText(form.title, app.languages, form.name, lang)
      const code = encode(formAddressOf(origin, form, lang), {
        title: resolveInterpreterString('form.qrTitle', lang, app.languages)
          .split('{title}')
          .join(title),
      })
      codes.set(key, code)
      return code
    },
  }
}
