/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The second app of the two-app list (`--tools several-apps-two`): another
 * business the same person keeps, listed AFTER the scenario's app. Every
 * scenario's request is about the studio, and nothing in this app answers it
 * (no booking, no room, no engineer), so the request names one app without
 * saying its name: the model has to choose the studio, by `sovrium_apps` or
 * by the `app` argument, as a person with two apps would expect it to.
 *
 * It is never a scenario's target: a run that changes it fails, whatever it
 * did to the studio (`eval-run.ts`). Valid as written (`sovrium validate`),
 * and small, so the list's second entry costs the model no context it would
 * not pay for any second app.
 */
export const SECOND_APP_YAML = `name: bakery
description: Order book for a neighbourhood bakery
tables:
  - id: 1
    name: orders
    fields:
      - { id: 1, name: customer, type: single-line-text, required: true }
      - { id: 2, name: pickup_at, type: datetime }
`

/** The second app's file, in its own folder. */
export const SECOND_APP_FILE = 'app.yaml'
