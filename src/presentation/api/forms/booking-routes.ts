/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { registerBookingLinkRoutes } from './booking-link-handlers'
import { handleBookingSlots } from './booking-slots-handler'
import type { FormRenderers } from './form-renderers'
import type { App } from '@/domain/models/app'
import type { Hono } from 'hono'

/**
 * The routes of an appointment question: its free slots, and its private
 * link's page, slots, cancel, move and event file.
 */
export const registerBookingRoutes = (
  honoApp: Hono,
  app: App,
  renderers: Readonly<FormRenderers>
): void => {
  honoApp.get('/api/forms/:name/slots', (c) => handleBookingSlots(c, app))
  registerBookingLinkRoutes(honoApp, app, renderers.renderBookingPage)
}
