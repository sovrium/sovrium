/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The project the seed scenarios start from: a two-room recording studio's
 * booking desk, one table, every id explicit. Small on purpose: a 16 GB local
 * model must hold the whole file and the tool list in its context.
 *
 * Verified against the real decoder: `sovrium validate app.yaml` reports it
 * valid, and so does each scenario's reference edit (the harness self-test
 * replays them through the stdio verb).
 */
export const STUDIO_APP_YAML = `name: studio
description: Booking desk for a two-room recording studio
tables:
  - id: 1
    name: bookings
    fields:
      - { id: 1, name: client, type: single-line-text, required: true }
      - { id: 2, name: room, type: single-line-text }
      - { id: 3, name: starts_at, type: datetime }
`

export const STUDIO_PROJECT: Readonly<Record<string, string>> = { 'app.yaml': STUDIO_APP_YAML }

/** The same studio as a French owner who built it through the desktop has it: French labels. */
export const STUDIO_APP_YAML_FR = `name: studio
description: Réservations d'un studio d'enregistrement à deux salles
tables:
  - id: 1
    name: bookings
    label: Réservation
    labelPlural: Réservations
    fields:
      - { id: 1, name: client, label: Client, type: single-line-text, required: true }
      - { id: 2, name: room, label: Salle, type: single-line-text }
      - { id: 3, name: starts_at, label: Début, type: datetime }
`

export const STUDIO_PROJECT_FR: Readonly<Record<string, string>> = {
  'app.yaml': STUDIO_APP_YAML_FR,
}
