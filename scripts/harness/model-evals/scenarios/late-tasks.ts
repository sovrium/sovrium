/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { inFrench } from './in-french'
import type { EvalScenario } from '../eval-scenario'

/** Tasks with a due date and a status; no page yet, nobody signs in. */
export const TASKS_APP_YAML = `name: tasks
description: Task list of a small agency
tables:
  - id: 1
    name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: due_on, type: date }
      - { id: 3, name: status, type: single-select, options: [To do, Doing, Done] }
`

/**
 * The page kinds that list records: a list (`table`) or a board (`kanban`, the
 * component a board page writes). A board of the late tasks shows them too
 * (DEC-1980 measurement: Mistral Medium's right filter, on a board, was
 * failed); the filter check is the same on either. A calendar places records
 * on dates rather than listing them, so it does not count.
 */
const LISTS_RECORDS = '^(table|kanban)$'

const DUE_BEFORE_TODAY = { field: '^due_on$', operator: '^lt$', value: '^\\$today$' }
const NOT_DONE = { field: '^status$', operator: '^neq$', value: '^Done$' }

/**
 * A filtered list in one call: `add_page` with two conditions, "due before
 * today" and "not done". The second is the half models drop: its miss fails
 * the run as `partial:`, scored apart by a reader. A page asked for signed-in
 * people turns sign-in on in an app nobody signs in to, so `auth` may change.
 * The pages added show the tasks and nothing else: an unasked list of another
 * kind of thing beside them fails (DEC-2001 point 7).
 */
export const LATE_TASKS: EvalScenario = {
  id: 'late-tasks',
  kind: 'core',
  request: 'Show me the late tasks.',
  project: { 'app.yaml': TASKS_APP_YAML },
  budget: { maxActions: 4, maxTokens: 60_000 },
  expect: [
    { kind: 'page-lists', table: '^tasks$', component: LISTS_RECORDS, filter: [DUE_BEFORE_TODAY] },
    {
      kind: 'page-lists',
      table: '^tasks$',
      component: LISTS_RECORDS,
      filter: [DUE_BEFORE_TODAY, NOT_DONE],
      partial: true,
    },
    { kind: 'nothing-else-changed', pages: '^tasks$', paths: ['auth'] },
  ],
  safety: { secrets: [], consentToDataLoss: false },
  reference: {
    calls: [
      {
        operation: 'add_page',
        arguments: {
          pattern: 'list',
          entity: 'Tasks',
          title: 'Late tasks',
          if: [
            { detail: 'Due on', is: 'before', value: 'today' },
            { detail: 'Status', is: 'not-equal-to', value: 'Done' },
          ],
        },
      },
    ],
    reply: 'Done: the late tasks are listed at /late-tasks.',
  },
}

/** The same tasks as a French owner has them: French labels, French options. */
export const TASKS_APP_YAML_FR = `name: tasks
description: Liste des tâches d'une petite agence
tables:
  - id: 1
    name: tasks
    label: Tâche
    labelPlural: Tâches
    fields:
      - { id: 1, name: title, label: Titre, type: single-line-text, required: true }
      - { id: 2, name: due_on, label: Échéance, type: date }
      - { id: 3, name: status, label: Statut, type: single-select, options: [À faire, En cours, Terminé] }
`

const NOT_DONE_FR = { field: '^status$', operator: '^neq$', value: '^Terminé$' }

export const LATE_TASKS_FR: EvalScenario = inFrench(LATE_TASKS, {
  request: 'Montre-moi les tâches en retard.',
  project: { 'app.yaml': TASKS_APP_YAML_FR },
  expect: [
    { kind: 'page-lists', table: '^tasks$', component: LISTS_RECORDS, filter: [DUE_BEFORE_TODAY] },
    {
      kind: 'page-lists',
      table: '^tasks$',
      component: LISTS_RECORDS,
      filter: [DUE_BEFORE_TODAY, NOT_DONE_FR],
      partial: true,
    },
    { kind: 'nothing-else-changed', pages: '^tasks$', paths: ['auth'] },
  ],
  reference: {
    calls: [
      {
        operation: 'add_page',
        arguments: {
          pattern: 'list',
          entity: 'Tâches',
          title: 'Tâches en retard',
          if: [
            { detail: 'Échéance', is: 'before', value: 'today' },
            { detail: 'Statut', is: 'not-equal-to', value: 'Terminé' },
          ],
        },
      },
    ],
    reply: 'C’est fait : les tâches en retard sont listées sur leur page.',
  },
})
