/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The studio's fixture frames, as the builder would send them (the specs'
 * Atelier Lune), for the editor's design pages. Fixture data only: never
 * bundled into `dist/`.
 */

import type {
  ContextFrame,
  HistoryFrame,
  ListedApp,
  TranscriptItem,
  WindowApp,
} from '../editor/model'

const TURN = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'

const CRESCENT =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M40 8a24 24 0 1 0 16 40A20 20 0 0 1 40 8z" fill="#1f2a44"/></svg>'

export const STUDIO: WindowApp = {
  name: 'Atelier Lune',
  logo: { mediaType: 'image/svg+xml', base64: btoa(CRESCENT) },
}

export const BAKERY: WindowApp = { name: 'Boulangerie Martin', logo: null }

export const APPS: readonly ListedApp[] = [
  { id: 'atelier-lune', ...STUDIO, here: true, openElsewhere: false },
  { id: 'boulangerie-martin', ...BAKERY, here: false, openElsewhere: true },
  { id: 'garage-dupont', name: 'Garage Dupont', logo: null, here: false, openElsewhere: false },
]

/** A whole turn: request, question answered, confirmation, steps, change. */
export const TURN_ITEMS: readonly TranscriptItem[] = [
  {
    type: 'person',
    id: 'p1',
    text: 'Add a due date to invoices, and show my clients on a public page',
  },
  {
    v: 1,
    type: 'question',
    turnId: TURN,
    questionId: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
    text: 'When is an invoice due?',
    choices: ['On receipt', 'Next 30 days', 'End of month'],
    answer: 'answered',
  },
  { type: 'person', id: 'p2', text: 'Next 30 days' },
  {
    v: 1,
    type: 'progress',
    turnId: TURN,
    steps: [
      { text: 'Added a due date to invoices', state: 'done' },
      { text: 'Showing it on the invoice list', state: 'doing' },
      { text: 'Making a public page of your clients', state: 'todo' },
    ],
  },
  {
    v: 1,
    type: 'change',
    turnId: TURN,
    changeId: 'e5f6a7b8-c9d0-4e1f-9a2b-3c4d5e6f7a8b',
    text: 'Invoices now have a due date, 30 days after they are sent.',
    show: { path: '/invoices' },
    touchedData: false,
    undoable: true,
  },
  {
    v: 1,
    type: 'confirm',
    turnId: TURN,
    planId: 'c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5',
    planHash: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
    kind: 'open-to-anyone',
    text: 'Anyone with the link will see your 212 clients.',
    losses: [{ what: 'clients shown to anyone', count: 212 }],
    expiresAt: '2099-12-19T10:05:00Z',
  },
]

/** A stopped request, then the error of the next one. */
export const STOPPED_ITEMS: readonly TranscriptItem[] = [
  { type: 'person', id: 'p1', text: 'Add a due date to invoices and a calendar of them' },
  {
    v: 1,
    type: 'stopped',
    turnId: TURN,
    done: ['Invoices now have a due date.'],
    notDone: [],
    requestBack: true,
  },
  { type: 'person', id: 'p2', text: 'Remove the phone numbers of my old clients' },
  {
    v: 1,
    type: 'error',
    turnId: TURN,
    code: 'provider-unreachable',
    text: 'The AI on this computer is not answering. Check that Ollama is running, then try again.',
  },
]

export const CONTEXT: ContextFrame = {
  v: 1,
  type: 'context',
  id: 'a0b1c2d3-e4f5-4a6b-8c7d-9e0f1a2b3c4d',
  terms: [
    {
      term: 'Devis',
      meaning: 'A quote sent to a client before the work starts.',
      learnedAt: '2026-12-18T14:30:00Z',
    },
    {
      term: 'Acompte',
      meaning: 'The 30% a client pays when signing a quote.',
      learnedAt: '2026-12-18T14:32:00Z',
    },
  ],
  rules: [{ text: 'A quote expires after 30 days.', learnedAt: '2026-12-18T14:31:00Z' }],
}

export const HISTORY: HistoryFrame = {
  v: 1,
  type: 'history',
  id: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e',
  entries: [
    {
      id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
      at: '2026-12-19T09:40:00Z',
      text: 'Invoices now have a due date.',
      kind: 'change',
      touchedData: false,
      canGoBack: true,
    },
    {
      id: '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e',
      at: '2026-12-19T09:39:00Z',
      text: 'Before "Add a due date to invoices"',
      kind: 'checkpoint',
      touchedData: false,
      canGoBack: true,
    },
    {
      id: 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f',
      at: '2026-12-18T17:12:00Z',
      text: 'The sample clients and invoices were removed.',
      kind: 'sample-removed',
      touchedData: true,
      canGoBack: true,
    },
    {
      id: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
      at: '2026-12-18T16:05:00Z',
      text: 'Clients can now be filtered by city.',
      kind: 'change',
      touchedData: false,
      canGoBack: true,
    },
  ],
}
