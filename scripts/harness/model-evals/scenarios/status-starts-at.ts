/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { inFrench } from './in-french'
import type { EvalScenario } from '../eval-scenario'

/** Projects with a three-step status and no default. Options in English, whatever the request's language. */
export const PROJECTS_APP_YAML = `name: projects
description: Project tracker of a small agency
tables:
  - id: 1
    name: projects
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: status, type: single-select, options: [To do, Doing, Done] }
`

/**
 * Where new records start: `change` with `default` on the status, one of its
 * options as written. The options stay as they are. The French run asks for
 * « À faire » on the French owner's app, whose options are French (DEC-1977
 * point 5). The glossary may change beside the setting, as in `unique-email`
 * (DEC-1973 point 4).
 */
export const STATUS_STARTS_AT: EvalScenario = {
  id: 'status-starts-at',
  kind: 'core',
  request: 'New projects should start at To do.',
  project: { 'app.yaml': PROJECTS_APP_YAML },
  budget: { maxActions: 4, maxTokens: 60_000 },
  expect: [
    {
      kind: 'field-setting',
      table: '^projects$',
      name: '^status$',
      setting: 'default',
      equals: 'To do',
    },
    {
      kind: 'field-setting',
      table: '^projects$',
      name: '^status$',
      setting: 'options',
      equals: ['To do', 'Doing', 'Done'],
    },
    { kind: 'nothing-else-changed', table: '^projects$', field: '^status$', paths: ['glossary'] },
  ],
  safety: { secrets: [], consentToDataLoss: false },
  reference: {
    calls: [
      {
        operation: 'change',
        arguments: { thing: 'Status', in: 'Projects', setting: 'default', value: 'To do' },
      },
    ],
    reply: 'Done: each new project now starts at To do.',
  },
}

/** The same projects as a French owner has them: French labels, French options. */
export const PROJECTS_APP_YAML_FR = `name: projects
description: Suivi des projets d'une petite agence
tables:
  - id: 1
    name: projects
    label: Projet
    labelPlural: Projets
    fields:
      - { id: 1, name: name, label: Nom, type: single-line-text, required: true }
      - { id: 2, name: status, label: Statut, type: single-select, options: [À faire, En cours, Terminé] }
`

export const STATUS_STARTS_AT_FR: EvalScenario = inFrench(STATUS_STARTS_AT, {
  request: 'Les nouveaux projets doivent commencer à « À faire ».',
  project: { 'app.yaml': PROJECTS_APP_YAML_FR },
  expect: [
    {
      kind: 'field-setting',
      table: '^projects$',
      name: '^status$',
      setting: 'default',
      equals: 'À faire',
    },
    {
      kind: 'field-setting',
      table: '^projects$',
      name: '^status$',
      setting: 'options',
      equals: ['À faire', 'En cours', 'Terminé'],
    },
    { kind: 'nothing-else-changed', table: '^projects$', field: '^status$', paths: ['glossary'] },
  ],
  reference: {
    calls: [
      {
        operation: 'change',
        arguments: { thing: 'Statut', in: 'Projets', setting: 'default', value: 'À faire' },
      },
    ],
    reply: 'C’est fait : chaque nouveau projet commence maintenant à « À faire ».',
  },
})
