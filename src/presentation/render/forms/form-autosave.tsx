/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { InlineScript } from '@/presentation/design/inline-script'
import { AUTOSAVE_SCRIPT } from './form-runtime-autosave'
import type { FormLinkState } from './form-prefill-resolver'
import type { Form } from '@/domain/models/app/forms'
import type { Languages } from '@/domain/models/app/languages'

/** Whether a form keeps a signed-in respondent's answers as she types. */
const autosaves = (form: Readonly<Form>): boolean =>
  form.saveAndResume?.enabled === true && form.saveAndResume.autosave === true

/** The notice an autosaved draft reopens with, above the form. */
export function AutosaveRestoredNotice({
  link,
  lang,
  languages,
}: {
  readonly link: FormLinkState | undefined
  readonly lang: string | undefined
  readonly languages: Languages | undefined
}) {
  if (link?.restored !== true) return undefined
  return (
    <p
      className="form-notice text-sm"
      role="status"
      data-form-notice="autosave-restored"
    >
      {resolveInterpreterString('form.autosaveRestored', lang, languages)}
    </p>
  )
}

/**
 * The autosave behaviour, after the form on its own page. Nothing on the page
 * of an edit link, nor for a form that does not autosave.
 */
export function FormAutosave({
  form,
  link,
}: {
  readonly form: Readonly<Form>
  readonly link: FormLinkState | undefined
}) {
  if (!autosaves(form) || link?.editing === true) return undefined
  return (
    <>
      <script
        type="application/json"
        data-autosave-config=""
        dangerouslySetInnerHTML={{ __html: serializeJsonForScript({ formName: form.name }) }}
      />
      <InlineScript source={AUTOSAVE_SCRIPT} />
    </>
  )
}
