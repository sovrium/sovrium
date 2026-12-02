/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { printableQrOrigin } from '@/domain/models/app/links/qr-origin-service'
import { declaredBaseUrl } from '@/domain/models/process-env/server'
import type { Form } from '@/domain/models/app/forms'

/**
 * The « Open in Take a Test » address of a locked quiz: the form's address on
 * the instance's declared `BASE_URL`, read and judged by the same two helpers
 * the QR codes' origin is (`declaredBaseUrl`, `printableQrOrigin`), never by a
 * request's `Host`. `undefined` with no declared address, or one nobody can
 * reach (`0.0.0.0`): the link is not drawn then. Unlike a QR code, it does not
 * fall back to the address the server bound, which names the machine and not
 * the site.
 */
export const secureAssessmentHref = (
  env: Readonly<Record<string, string | undefined>>,
  form: Readonly<Pick<Form, 'name' | 'path'>>
): string | undefined => {
  const declared = declaredBaseUrl(env)
  const origin = declared === undefined ? undefined : printableQrOrigin(declared)
  if (origin === undefined) return undefined
  const path = typeof form.path === 'string' ? form.path : `/forms/${encodeURIComponent(form.name)}`
  return `ms-edu-secureassessment:${origin}${path}#enforceLockdown`
}
