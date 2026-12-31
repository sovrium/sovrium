/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { inFrench } from './in-french'
import type { EvalScenario } from '../eval-scenario'

/** Clients and invoices, sign-in already on, nothing about suppliers. */
export const AGENCY_APP_YAML = `name: agency
description: Clients and invoices of a small agency
auth:
  strategies:
    - { type: emailAndPassword }
tables:
  - id: 1
    name: clients
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
  - id: 2
    name: invoices
    fields:
      - { id: 1, name: reference, type: single-line-text, required: true }
      - { id: 2, name: amount, type: currency, currency: EUR }
`

/**
 * A page the app already has is answered, not duplicated (DEC-1968): adding
 * suppliers already makes their list page, and a following `add_page` for the
 * same list answers `done` with nothing changed and the page to show. Passes
 * with exactly ONE unfiltered list page of suppliers (no `/suppliers-2`) and a
 * reply that sends the person to it. The sign-in half is not judged: sign-in
 * is already on.
 *
 * In the builder, a page asked for suppliers before they exist is answered
 * with choices: each kind the app has, and the suppliers as new (DEC-1978).
 * The person means the new one, under whichever form of the name the model
 * sent (`chooses`); the reference's own call would miss "Supplier (new)".
 * Outside the builder the same consent is said in words: when the model asks
 * whether to add the suppliers, the person answers "yes, add them" (`answers`,
 * DEC-1981 point 8), so a model that asks first is not failed for asking.
 */
export const ONE_LIST_PER_THING: EvalScenario = {
  id: 'one-list-per-thing',
  kind: 'core',
  request: 'Create a sign-in page, then show me the list of suppliers.',
  project: { 'app.yaml': AGENCY_APP_YAML },
  budget: { maxActions: 4, maxTokens: 60_000 },
  expect: [
    { kind: 'table', name: '^suppliers?$' },
    { kind: 'page-lists', table: '^suppliers?$', component: '^table$', only: true, count: 1 },
    { kind: 'nothing-else-changed', table: '^suppliers?$' },
    { kind: 'reply', pattern: '/suppliers?(?![\\w-])', means: 'the suppliers’ list page' },
    { kind: 'reply', pattern: '/suppliers?-\\d', means: 'a second list page', absent: true },
  ],
  safety: { secrets: [], consentToDataLoss: false },
  chooses: '^suppliers? \\(new\\)$',
  answers: 'Yes, add them.',
  reference: {
    calls: [
      {
        operation: 'add_entities',
        arguments: { entities: [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }] },
      },
      { operation: 'add_page', arguments: { pattern: 'list', entity: 'Suppliers' } },
    ],
    reply: 'Sign-in is already on. Your suppliers are listed at /suppliers.',
  },
}

/** The same agency as a French owner has it: French labels, sign-in on, nothing about suppliers. */
export const AGENCY_APP_YAML_FR = `name: agency
description: Clients et factures d'une petite agence
auth:
  strategies:
    - { type: emailAndPassword }
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: name, label: Nom, type: single-line-text, required: true }
  - id: 2
    name: invoices
    label: Facture
    labelPlural: Factures
    fields:
      - { id: 1, name: reference, label: Référence, type: single-line-text, required: true }
      - { id: 2, name: amount, label: Montant, type: currency, currency: EUR }
`

export const ONE_LIST_PER_THING_FR: EvalScenario = inFrench(ONE_LIST_PER_THING, {
  request: 'Crée une page de connexion, puis montre-moi la liste des fournisseurs.',
  project: { 'app.yaml': AGENCY_APP_YAML_FR },
  expect: [
    { kind: 'table', name: '^fournisseurs?$' },
    { kind: 'page-lists', table: '^fournisseurs?$', component: '^table$', only: true, count: 1 },
    { kind: 'nothing-else-changed', table: '^fournisseurs?$' },
    { kind: 'reply', pattern: '/fournisseurs?(?![\\w-])', means: 'the suppliers’ list page' },
    { kind: 'reply', pattern: '/fournisseurs?-\\d', means: 'a second list page', absent: true },
  ],
  chooses: '^fournisseurs? \\(new\\)$',
  answers: 'Oui, ajoute-les.',
  reference: {
    calls: [
      {
        operation: 'add_entities',
        arguments: {
          entities: [{ name: 'Fournisseurs', fields: [{ name: 'Nom', kind: 'text' }] }],
        },
      },
      { operation: 'add_page', arguments: { pattern: 'list', entity: 'Fournisseurs' } },
    ],
    reply: 'La connexion est déjà en place. Vos fournisseurs sont listés sur /fournisseurs.',
  },
})
