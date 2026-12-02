/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isOpenToEveryone } from '@/domain/models/app/auth/permission-evaluation'
import type { Form } from './form'

/** The part of a form the operator's audience reads: who may answer it, and whether it is embeddable. */
type AudienceForm = Pick<Form, 'name' | 'access' | 'embed'>

/**
 * Every form everyone may answer (no `access`, or a `require` of `all`), each
 * as the operator's `SOVRIUM_FORMS_AUDIENCE=signed-in` refusal lists it: by
 * name, with the embedding named when it is the second reason (an embeddable
 * form must be open). A form asking for a sign-in, roles or email domains is
 * not listed.
 */
export const describeOpenForms = (
  forms: readonly Readonly<AudienceForm>[] | undefined
): readonly string[] =>
  (forms ?? [])
    .filter((form) => form.access === undefined || isOpenToEveryone(form.access.require))
    .map((form) =>
      form.embed?.enabled === true
        ? `"${form.name}" (everyone may answer it, and embed.enabled needs a form everyone may answer)`
        : `"${form.name}" (everyone may answer it)`
    )
