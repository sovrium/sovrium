/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { trackerHosts, trackersServed } from '@/domain/models/app/forms/form-tracker-service'
import { FORM_PAGE_STRUCTURAL_DIRECTIVES } from './form-embed-framing'
import type { Form } from '@/domain/models/app/forms'

/**
 * The security policy of a form page that draws tracking pixels
 * (`analytics.trackers`): the page's own policy (its framing, the structural
 * directives) plus `script-src` and `connect-src` naming the page's own origin
 * and exactly the hosts the declared providers need. No image source is
 * restricted, so a picture the form draws from another site still loads. Only
 * a serve where the trackers run (not `?embed=true`, not a draft's preview, not
 * a serve carrying a key to someone's answers); every other response keeps its
 * policy untouched. Inline scripts stay allowed, as on every page today.
 */
export const withTrackerPolicy = (
  form: Readonly<Form>,
  headers: Readonly<Record<string, string>>,
  serve: { readonly framed: boolean; readonly carriesToken: boolean }
): Readonly<Record<string, string>> => {
  const trackers = trackersServed(form, { ...serve, draft: isDraftForm(form) })
  if (trackers.length === 0) return headers
  const hosts = trackerHosts(trackers)
  const base =
    headers['Content-Security-Policy'] ??
    `frame-ancestors 'none'; ${FORM_PAGE_STRUCTURAL_DIRECTIVES}`
  return {
    ...headers,
    'Content-Security-Policy': [
      base,
      ["script-src 'self' 'unsafe-inline'", ...hosts.script].join(' '),
      ["connect-src 'self'", ...hosts.connect].join(' '),
    ].join('; '),
  }
}
