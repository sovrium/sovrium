/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * E2E Tests for Loop Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-LOOP
 *
 * ── Why -003/-004 read rows back ─────────────────────────────────────────────
 *
 * `loop/each` declares `props.continueOnItemError` with the same meaning as the three
 * `record/batch*` operators — "Continue processing remaining items if one fails (default:
 * false)".
 *
 * The pair below pins both halves against the SAME shape, which is what makes -003 meaningful:
 * -004 asserts the default (stop at the first failing item), so a -003 failure isolates the flag
 * rather than reporting that loops cannot handle failures at all. Both read the table back — the
 * step's own status cannot distinguish "stopped at item 2" from "attempted item 3 and it failed
 * too"; only the presence of the row after the failing item can.
 */

/** Emails present in the contacts table, sorted, read through the records API. */
const contactEmails = async (request: {
  get: (url: string) => Promise<{ json: () => Promise<unknown> }>
}): Promise<readonly string[]> => {
  const res = await request.get('/api/tables/contacts/records')
  const { records } = (await res.json()) as {
    readonly records: readonly { readonly fields: { email: string } }[]
  }
  return records.map((r) => r.fields.email).sort()
}

/**
 * A loop that creates one contact per item. `continueOnItemError` is included
 * only when explicitly passed, so the "omitted" case exercises the real default
 * rather than an explicit `false`.
 */
const contactLoopAutomation = (name: string, continueOnItemError?: boolean) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'createEach',
      type: 'loop' as const,
      operator: 'each' as const,
      props: {
        items: '{{trigger.data.items}}',
        ...(continueOnItemError === undefined ? {} : { continueOnItemError }),
        actions: [
          {
            name: 'createContact',
            type: 'record' as const,
            operator: 'create' as const,
            props: { table: 'contacts', data: { email: '{{loop.item.email}}' } },
          },
        ],
      },
    },
  ],
})

const contactsTable = {
  id: 1,
  name: 'contacts',
  fields: [{ id: 1, name: 'email', type: 'email' as const, required: true, unique: true }],
}

/**
 * A loop that copies each caller-supplied item into `notes`, next to an
 * AUTHORED `$env` reference. -005 and -006 share it: the authored text may name
 * an env var and render a template, while each item is caller data that must
 * land as the characters the caller sent.
 */
const NOTE_LOOP_APP = {
  name: 'test-app',
  env: [
    { key: 'SECRET_TOKEN', default: 'highly-sensitive-value-abc123' },
    { key: 'SOURCE_TAG', default: 'loop-source' },
  ],
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'note', type: 'single-line-text' as const },
        { id: 2, name: 'source', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  automations: [
    {
      name: 'copy-notes',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'copyEach',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.items}}',
            actions: [
              {
                name: 'saveNote',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'notes',
                  data: { note: '{{loop.item}}', source: '$env.SOURCE_TAG' },
                },
              },
            ],
          },
        },
      ],
    },
  ],
}

/** Every `notes` row as `[note, source]`, sorted by note. */
const noteRows = async (executeQuery: ExecuteQueryFn): Promise<readonly unknown[][]> => {
  const result = await executeQuery(`SELECT note, source FROM notes ORDER BY note`)
  return result.rows.map((r: { note: unknown; source: unknown }) => [r.note, r.source])
}

/**
 * A call-notes import (APP-AUTOMATION-ACTION-LOOP-EACH-007): for each note, the
 * loop looks the contact up, then files the note under the id it found.
 */
const CALL_NOTES_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [{ id: 1, name: 'email', type: 'email' as const }],
    },
    {
      id: 2,
      name: 'call_notes',
      fields: [
        { id: 1, name: 'contact_ref', type: 'single-line-text' as const },
        { id: 2, name: 'body', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'import-call-notes',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'fileEachNote',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.notes}}',
            actions: [
              {
                name: 'findContact',
                type: 'record' as const,
                operator: 'list' as const,
                props: {
                  table: 'contacts',
                  filter: {
                    conditions: [
                      { field: 'email', operator: 'equals' as const, value: '{{loop.item.email}}' },
                    ],
                  },
                },
              },
              {
                name: 'fileNote',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'call_notes',
                  data: {
                    contact_ref: '{{findContact.record.id}}',
                    body: '{{loop.item.body}}',
                  },
                },
              },
            ],
          },
        },
      ],
    },
  ],
}

/**
 * A team onboarding (APP-AUTOMATION-ACTION-LOOP-EACH-008): a `team` plan branches into a loop
 * that opens one seat per invited address; a `solo` plan opens the owner's seat only. The same
 * loop also runs at the top level of `import-seats`, which is the control.
 */
const seatLoop = (name: string) => ({
  name,
  type: 'loop' as const,
  operator: 'each' as const,
  props: {
    items: '{{trigger.data.invitees}}',
    actions: [
      {
        name: `${name}Seat`,
        type: 'record' as const,
        operator: 'create' as const,
        props: {
          table: 'seats',
          data: { workspace: '{{trigger.data.workspace}}', email: '{{loop.item.email}}' },
        },
      },
    ],
  },
})

const ONBOARDING_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'seats',
      fields: [
        { id: 1, name: 'workspace', type: 'single-line-text' as const },
        { id: 2, name: 'email', type: 'email' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'onboard-workspace',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routePlan',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'team',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.plan}}', operator: 'equals' as const, value: 'team' },
                  ],
                },
                actions: [seatLoop('openTeamSeats')],
              },
              {
                name: 'solo',
                actions: [
                  {
                    name: 'openOwnerSeat',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'seats',
                      data: {
                        workspace: '{{trigger.data.workspace}}',
                        email: '{{trigger.data.owner}}',
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    {
      name: 'import-seats',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [seatLoop('importSeats')],
    },
  ],
}

/** Every seat as `[workspace, email]`, in creation order. */
const seatRows = async (executeQuery: ExecuteQueryFn): Promise<readonly unknown[][]> => {
  const result = await executeQuery('SELECT workspace, email FROM seats ORDER BY id')
  return result.rows.map((r: { workspace: unknown; email: unknown }) => [r.workspace, r.email])
}

/**
 * A maintenance-window import (APP-AUTOMATION-ACTION-LOOP-EACH-009): each
 * window is written with its `starts_at`, and the author tolerates a bad item
 * with `continueOnItemError`. The second window arrives without a start: its
 * template renders nothing, and a datetime column cannot store nothing typed
 * as text — the item fails. Tolerated is not hidden: the run must say which
 * item failed and why.
 */
const WINDOWS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'windows',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'starts_at', type: 'datetime' as const, required: true },
      ],
    },
  ],
  automations: [
    {
      name: 'import-windows',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'writeEachWindow',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.windows}}',
            continueOnItemError: true,
            actions: [
              {
                name: 'writeWindow',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'windows',
                  data: { label: '{{loop.item.label}}', starts_at: '{{loop.item.startsAt}}' },
                },
              },
            ],
          },
        },
      ],
    },
  ],
}

/**
 * A contact sync (APP-AUTOMATION-ACTION-LOOP-EACH-010): each item first pings a CRM that
 * does not answer, a best-effort step marked `continueOnError`, then logs the contact.
 */
const CONTACT_SYNC_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'synced_contacts',
      fields: [{ id: 1, name: 'email', type: 'email' }],
    },
  ],
  automations: [
    {
      name: 'sync-contacts',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'syncEachContact',
          type: 'loop',
          operator: 'each',
          props: {
            items: '{{trigger.data.contacts}}',
            actions: [
              {
                name: 'pingCrm',
                type: 'http',
                operator: 'get',
                continueOnError: true,
                props: { url: 'http://localhost:99999/contacts' },
              },
              {
                name: 'logContact',
                type: 'record',
                operator: 'create',
                props: { table: 'synced_contacts', data: { email: '{{loop.item.email}}' } },
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/** A directory import (APP-AUTOMATION-ACTION-LOOP-EACH-011): a loop over each company's tags, inside a loop over the companies. */
const NESTED_TAGS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'company_tags',
      fields: [{ id: 1, name: 'tag', type: 'single-line-text' }],
    },
  ],
  automations: [
    {
      name: 'import-directory',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'eachCompany',
          type: 'loop',
          operator: 'each',
          props: {
            items: '{{trigger.data.companies}}',
            actions: [
              {
                name: 'eachTag',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{loop.item.tags}}',
                  actions: [
                    {
                      name: 'writeTag',
                      type: 'record',
                      operator: 'create',
                      props: { table: 'company_tags', data: { tag: '{{loop.item}}' } },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/** The same import (APP-AUTOMATION-ACTION-LOOP-EACH-012), writing the outer company and both positions through the loops' names. */
const NESTED_POSITIONS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'company_tags',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' },
        { id: 2, name: 'tag', type: 'single-line-text' },
        { id: 3, name: 'position', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'import-directory',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'eachCompany',
          type: 'loop',
          operator: 'each',
          props: {
            items: '{{trigger.data.companies}}',
            actions: [
              {
                name: 'eachTag',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{loop.item.tags}}',
                  actions: [
                    {
                      name: 'writeTag',
                      type: 'record',
                      operator: 'create',
                      props: {
                        table: 'company_tags',
                        data: {
                          company: '{{loops.eachCompany.item.name}}',
                          tag: '{{loop.item}}',
                          position: '{{loops.eachCompany.index}}.{{loops.eachTag.index}}',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/** An inbox import (APP-AUTOMATION-ACTION-LOOP-EACH-013): a path inside a loop opens a ticket, then notes it. */
const INBOX_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'subject', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'ticket_notes',
      fields: [
        { id: 1, name: 'ticket_ref', type: 'single-line-text' },
        { id: 2, name: 'body', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'import-inbox',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'eachMessage',
          type: 'loop',
          operator: 'each',
          props: {
            items: '{{trigger.data.messages}}',
            actions: [
              {
                name: 'routeByChannel',
                type: 'path',
                operator: 'branch',
                props: {
                  paths: [
                    {
                      name: 'email',
                      condition: {
                        conditions: [
                          {
                            field: '{{loop.item.channel}}',
                            operator: 'equals',
                            value: 'email',
                          },
                        ],
                      },
                      actions: [
                        {
                          name: 'openTicket',
                          type: 'record',
                          operator: 'create',
                          props: {
                            table: 'tickets',
                            data: { subject: '{{loop.item.subject}}' },
                          },
                        },
                        {
                          name: 'noteTicket',
                          type: 'record',
                          operator: 'create',
                          props: {
                            table: 'ticket_notes',
                            data: {
                              ticket_ref: '{{openTicket.id}}',
                              body: 'Imported: {{loop.item.subject}}',
                            },
                          },
                        },
                      ],
                    },
                    {
                      name: 'other',
                      actions: [{ name: 'skip', type: 'date', operator: 'now', props: {} }],
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/** A franchise import (APP-AUTOMATION-ACTION-LOOP-EACH-014): regions, then companies, then tags, three loops deep. */
const FRANCHISE_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'directory_tags',
      fields: [
        { id: 1, name: 'region', type: 'single-line-text' },
        { id: 2, name: 'company', type: 'single-line-text' },
        { id: 3, name: 'tag', type: 'single-line-text' },
        { id: 4, name: 'position', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'import-franchise',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'eachRegion',
          type: 'loop',
          operator: 'each',
          props: {
            items: '{{trigger.data.regions}}',
            actions: [
              {
                name: 'eachCompany',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{loop.item.companies}}',
                  actions: [
                    {
                      name: 'eachTag',
                      type: 'loop',
                      operator: 'each',
                      props: {
                        items: '{{loop.item.tags}}',
                        actions: [
                          {
                            name: 'writeTag',
                            type: 'record',
                            operator: 'create',
                            props: {
                              table: 'directory_tags',
                              data: {
                                region: '{{loops.eachRegion.item.name}}',
                                company: '{{loops.eachCompany.item.name}}',
                                tag: '{{loop.item}}',
                                position:
                                  '{{loops.eachRegion.index}}.{{loops.eachCompany.index}}.{{loop.index}}',
                              },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/**
 * A shipping desk printing one label per copy (REPEAT-001, -002): each label
 * reads `<parcel> copy <loop.item> at <loop.index>`.
 */
const labelDeskApp = (times: number | string, maxTimes?: number) => ({
  name: 'shipping-desk',
  tables: [
    {
      id: 1,
      name: 'labels',
      fields: [{ id: 1, name: 'text', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const, create: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'print-parcel-labels',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'printLabels',
          type: 'loop' as const,
          operator: 'repeat' as const,
          props: {
            times,
            ...(maxTimes === undefined ? {} : { maxTimes }),
            actions: [
              {
                name: 'printLabel',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'labels',
                  data: {
                    text: '{{trigger.data.body.parcel}} copy {{loop.item}} at {{loop.index}}',
                  },
                },
              },
            ],
          },
        },
      ],
    },
  ],
})

/**
 * A warehouse printing a sheet of `inner` labels for each of `outer` pallets
 * (REPEAT-004), then logging the batch; and a manifest import walking the
 * pallets of a list with `loop/each`. A label reads `pallet <p> label <l>`.
 */
const palletDeskApp = (outer: number, inner: number) => ({
  ...labelDeskApp(1),
  automations: [
    {
      name: 'print-pallet-labels',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'eachPallet',
          type: 'loop' as const,
          operator: 'repeat' as const,
          props: {
            times: outer,
            actions: [
              {
                name: 'eachLabel',
                type: 'loop' as const,
                operator: 'repeat' as const,
                props: {
                  times: inner,
                  actions: [
                    {
                      name: 'printLabel',
                      type: 'record' as const,
                      operator: 'create' as const,
                      props: {
                        table: 'labels',
                        data: { text: 'pallet {{loops.eachPallet.item}} label {{loop.item}}' },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
        {
          name: 'logBatch',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'labels', data: { text: 'batch done' } },
        },
      ],
    },
    {
      name: 'import-manifest',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'eachLine',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.body.lines}}',
            actions: [
              {
                name: 'printLabel',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'labels', data: { text: 'manifest {{loop.item}}' } },
              },
            ],
          },
        },
      ],
    },
    {
      // A script printing as many labels as the caller asks, each through
      // context.actions, catching every refused call and carrying on (REPEAT-007)
      name: 'script-labels',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'printFromScript',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: "async function execute(context: CodeContext) { let refused = 0; for (let i = 1; i <= Number(context.inputData.count); i++) { try { await context.actions.record.create({ table: 'labels', data: { text: 'script label ' + i } }) } catch { refused++ } } return { refused } }",
            inputData: { count: '{{trigger.data.body.count}}' },
          },
        },
      ],
    },
  ],
})

/** The run-wide step ceiling a host sets low enough to meet in a test (REPEAT-004). */
const LOW_STEP_CEILING = { SOVRIUM_AUTOMATION_MAX_RUN_STEPS: '40' }

/** A host letting one step keep at most 64 KiB of output (REPEAT-008, -009). */
const SMALL_STEP_OUTPUT = { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: '65536' }

/** Renders a delivery note of `size` characters, the size the caller asks for. */
const renderNoteStep = (size: string) => ({
  name: 'renderNote',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    code: "async function execute(context: CodeContext) { return { note: 'N'.repeat(Number(context.inputData.size)) } }",
    inputData: { size },
  },
})

/**
 * A dispatch office rendering delivery notes (REPEAT-008, -009): one note then
 * a filing record, and a batch whose every pass files a note then renders it,
 * so each pass's last output is the rendered note.
 */
const noteDeskApp = {
  ...labelDeskApp(1),
  name: 'dispatch-office',
  automations: [
    {
      name: 'render-note',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        renderNoteStep('{{trigger.data.body.size}}'),
        {
          name: 'fileNote',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'labels', data: { text: 'note filed' } },
        },
      ],
    },
    {
      name: 'render-batch',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'renderNotes',
          type: 'loop' as const,
          operator: 'repeat' as const,
          props: {
            times: '{{trigger.data.body.copies}}',
            actions: [
              {
                name: 'fileNote',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'labels', data: { text: 'batch note {{loop.item}}' } },
              },
              renderNoteStep('{{trigger.data.body.size}}'),
            ],
          },
        },
        {
          name: 'logBatch',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'labels', data: { text: 'batch filed' } },
        },
      ],
    },
  ],
}

/**
 * The dispatch office with an archive (REPEAT-010): every pass renders a note
 * then files it, so a pass's result is the small filing record while its
 * recorded detail carries the whole note; a closing record follows the loop.
 */
const noteArchiveApp = {
  ...noteDeskApp,
  automations: [
    {
      name: 'archive-notes',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'archiveNotes',
          type: 'loop' as const,
          operator: 'repeat' as const,
          props: {
            times: '{{trigger.data.body.copies}}',
            actions: [
              renderNoteStep('{{trigger.data.body.size}}'),
              {
                name: 'fileNote',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'labels', data: { text: 'archived note {{loop.item}}' } },
              },
            ],
          },
        },
        {
          name: 'closeArchive',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'labels', data: { text: 'archive closed' } },
        },
      ],
    },
    {
      // The same archive walking a list of notes with `loop/each`, the loop
      // released before `loop/repeat`: each item names the size of its note.
      name: 'archive-listed-notes',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'archiveListed',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.body.sizes}}',
            actions: [
              renderNoteStep('{{loop.item}}'),
              {
                name: 'fileNote',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'labels', data: { text: 'listed note {{loop.index}}' } },
              },
            ],
          },
        },
      ],
    },
  ],
}

/** The length of the nested detail a run's step stored, as text (REPEAT-010). */
async function storedNestedLength(
  executeQuery: ExecuteQueryFn,
  runId: string,
  stepName: string
): Promise<number> {
  const result = await executeQuery(
    `SELECT COALESCE(length(nested::text), 0) AS size FROM system.automation_run_steps
      WHERE run_id = $1 AND action_name = $2 ORDER BY step_index LIMIT 1`,
    [runId, stepName]
  )
  return Number(result.rows[0]?.size ?? 0)
}

/** The length of the output a run's step stored, as text (REPEAT-008, -009). */
async function storedOutputLength(
  executeQuery: ExecuteQueryFn,
  runId: string,
  stepName: string
): Promise<number> {
  const result = await executeQuery(
    `SELECT COALESCE(length(output::text), 0) AS size FROM system.automation_run_steps
      WHERE run_id = $1 AND action_name = $2 ORDER BY step_index LIMIT 1`,
    [runId, stepName]
  )
  return Number(result.rows[0]?.size ?? 0)
}

/** The nested step records a loop's stored step keeps, by iteration (REPEAT-006). */
async function recordedIterations(
  executeQuery: ExecuteQueryFn,
  runId: string,
  stepName: string
): Promise<readonly number[]> {
  const result = await executeQuery(
    `SELECT nested FROM system.automation_run_steps WHERE run_id = $1 AND action_name = $2`,
    [runId, stepName]
  )
  const raw = result.rows[0]?.nested as unknown
  const nested = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
    readonly iterations?: readonly { readonly index: number }[]
  } | null
  return (nested?.iterations ?? []).map((iteration) => iteration.index)
}

/** Validate a JSON config; answers the exit code and everything printed. */
async function validateConfig(config: unknown): Promise<{ exitCode: number | null; out: string }> {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, out: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** Every printed label, in the order the run wrote them. */
const printedLabels = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> =>
  (await executeQuery('SELECT text FROM labels ORDER BY id')).rows.map(
    (row: { text: string }) => row.text
  )

test.describe('US-AUTOMATIONS-ACTIONS-LOOP: Loop Action', () => {
  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-001: Loop action iterates over array with {{loop.item}} access',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that loops over a list of recipients and sends notifications
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'notify-all',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'notifyEach',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.recipients}}',
                  maxIterations: 100,
                  actions: [
                    {
                      name: 'logItem',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code: 'async function execute(context: CodeContext) { return { notified: context.inputData.email } }',
                        inputData: { email: '{{loop.item.email}}' },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a list of recipients
      const response = await request.post('/api/automations/notify-all/webhook', {
        data: {
          recipients: [
            { email: 'alice@example.com', name: 'Alice' },
            { email: 'bob@example.com', name: 'Bob' },
            { email: 'charlie@example.com', name: 'Charlie' },
          ],
        },
      })

      // THEN: The loop iterates over all 3 recipients
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-002: Loop action respects maxIterations safety limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a loop limited to 2 iterations over a 5-item array
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'limited-loop',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'loopWithLimit',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.items}}',
                  maxIterations: 2,
                  actions: [
                    {
                      name: 'processItem',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code: 'async function execute(context: CodeContext) { return { index: context.inputData.idx } }',
                        inputData: { idx: '{{loop.index}}' },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with more items than maxIterations
      const response = await request.post('/api/automations/limited-loop/webhook', {
        data: { items: ['a', 'b', 'c', 'd', 'e'] },
      })

      // THEN: The loop stops after maxIterations (2) and does not process all 5 items
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-003: continueOnItemError keeps the loop going past an item whose nested action fails',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: A loop that creates one contact per item, opted into
      // `continueOnItemError`, over a table with a unique email column.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [contactLoopAutomation('loop-lenient', true)],
      })
      await createAuthenticatedAdmin()

      const seeded = await request.post('/api/tables/contacts/records', {
        data: { email: 'taken@example.com' },
      })
      expect(seeded.status()).toBe(201)

      // WHEN: The middle item duplicates the seeded email — a unique-constraint
      // violation, which surfaces identically on both engines — and a third,
      // valid item follows it.
      const response = await request.post('/api/automations/loop-lenient/webhook', {
        data: {
          items: [
            { email: 'first@example.com' },
            { email: 'taken@example.com' },
            { email: 'last@example.com' },
          ],
        },
      })

      // THEN: The item AFTER the failure was still processed. This is the whole
      // meaning of the flag, and the only assertion that can show it.
      expect(await contactEmails(request)).toEqual([
        'first@example.com',
        'last@example.com',
        'taken@example.com',
      ])

      // AND: The run is not failed — the author opted into tolerating the item.
      expect(response.status()).toBe(200)
      const run = await getLatestRunByName(executeQuery, 'loop-lenient')
      expect(run.status).not.toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-004: without continueOnItemError a failed item stops the loop and halts the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: The same loop with the flag OMITTED (the documented default),
      // plus a follow-up action whose absent row proves the run halted.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          contactsTable,
          { id: 2, name: 'audit', fields: [{ id: 1, name: 'note', type: 'single-line-text' }] },
        ],
        automations: [
          {
            ...contactLoopAutomation('loop-strict'),
            actions: [
              ...contactLoopAutomation('loop-strict').actions,
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: { table: 'audit', data: { note: 'loop completed' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const seeded = await request.post('/api/tables/contacts/records', {
        data: { email: 'taken@example.com' },
      })
      expect(seeded.status()).toBe(201)

      // WHEN: The same three items are submitted
      const response = await request.post('/api/automations/loop-strict/webhook', {
        data: {
          items: [
            { email: 'first@example.com' },
            { email: 'taken@example.com' },
            { email: 'last@example.com' },
          ],
        },
      })

      // THEN: The loop STOPPED at the failing item — `last@example.com` was
      // never attempted.
      expect(await contactEmails(request)).toEqual(['first@example.com', 'taken@example.com'])

      // AND: The run failed and the follow-up action never ran. 500, not 200: a
      // run ending in failure escalates the synchronous webhook status so a
      // caller is never told the work completed when it did not.
      expect(response.status()).toBe(500)
      const run = await getLatestRunByName(executeQuery, 'loop-strict')
      expect(run.status).toBe('failed')

      const auditRes = await request.get('/api/tables/audit/records')
      const audit = (await auditRes.json()) as { readonly records: readonly unknown[] }
      expect(audit.records).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-005: an authored $env reference inside a nested action resolves, while $env text arriving in a loop item is kept verbatim',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a loop whose nested action writes each item next to an authored
      // `$env.SOURCE_TAG`, in an app that also declares a secret
      await startServerWithSchema(NOTE_LOOP_APP)

      // WHEN: an anonymous caller sends env references as loop items
      const response = await request.post('/api/automations/copy-notes/webhook', {
        data: { items: ['$env.SECRET_TOKEN', 'see $env.NOT_DECLARED here'] },
      })
      expect(response.status()).toBe(200)

      // THEN: each item is stored as the characters sent, and the authored
      // reference beside it resolved
      expect(await noteRows(executeQuery)).toEqual([
        ['$env.SECRET_TOKEN', 'loop-source'],
        ['see $env.NOT_DECLARED here', 'loop-source'],
      ])
      const result = await executeQuery(`SELECT note, source FROM notes`)
      expect(JSON.stringify(result.rows)).not.toContain('highly-sensitive-value-abc123')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-006: {{…}} text arriving in a loop item is stored verbatim, never rendered as a template in the nested action',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same loop, which fills `{{loop.item}}` into a nested record write
      await startServerWithSchema(NOTE_LOOP_APP)

      // WHEN: a caller's item is itself template text naming another value of
      // the run, and that value is present in the same request
      const response = await request.post('/api/automations/copy-notes/webhook', {
        data: { items: ['hello {{trigger.data.marker}}'], marker: 'rendered-a-second-time' },
      })
      expect(response.status()).toBe(200)

      // THEN: the row holds the caller's characters: the item was filled in
      // once, and what it carried was not read as a template
      expect(await noteRows(executeQuery)).toEqual([
        ['hello {{trigger.data.marker}}', 'loop-source'],
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION: user can complete full loop action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      startAuthenticatedServerWithSchema,
      executeQuery,
    }) => {
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'loop-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'loopItems',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.items}}',
                  maxIterations: 10,
                  actions: [
                    {
                      name: 'processItem',
                      type: 'code',
                      operator: 'runTypescript',
                      props: { code: 'async function execute() { return {} }' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-001: iterates with loop.item access', async () => {
        const response = await request.post('/api/automations/loop-test/webhook', {
          data: { items: ['one', 'two', 'three'] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-002: respects maxIterations', async () => {
        // Send more items than maxIterations (10) — automation should still succeed
        const response = await request.post('/api/automations/loop-test/webhook', {
          data: { items: Array.from({ length: 15 }, (_, i) => `item-${i}`) },
        })
        // Automation completes (maxIterations caps iteration count)
        expect(response.status()).toBe(200)
      })

      // ── Story 2: APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION-2: a loop honours continueOnItemError in both positions', async () => {
          await startAuthenticatedServerWithSchema(
            {
              name: 'test-app',
              tables: [contactsTable],
              automations: [
                contactLoopAutomation('loop-lenient', true),
                contactLoopAutomation('loop-strict'),
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()

          const seeded = await request.post('/api/tables/contacts/records', {
            data: { email: 'taken@example.com' },
          })
          expect(seeded.status()).toBe(201)
        })

        await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-003: continueOnItemError processes the item after a failure', async () => {
          const response = await request.post('/api/automations/loop-lenient/webhook', {
            data: {
              items: [
                { email: 'first@example.com' },
                { email: 'taken@example.com' },
                { email: 'last@example.com' },
              ],
            },
          })

          expect(response.status()).toBe(200)
          expect(await contactEmails(request)).toEqual([
            'first@example.com',
            'last@example.com',
            'taken@example.com',
          ])
          const run = await getLatestRunByName(executeQuery, 'loop-lenient')
          expect(run.status).not.toBe('failed')
        })

        await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-004: the default stops at the first failing item', async () => {
          // `dupe@example.com` is created by the first item, so the second item
          // collides with it and the third must never be attempted.
          const response = await request.post('/api/automations/loop-strict/webhook', {
            data: {
              items: [
                { email: 'dupe@example.com' },
                { email: 'dupe@example.com' },
                { email: 'never@example.com' },
              ],
            },
          })

          expect(response.status()).toBe(500)
          // Asserted as the FULL expected set, not `not.toContain`: a negative
          // alone would also pass if the loop had written nothing at all.
          expect(await contactEmails(request)).toEqual([
            'dupe@example.com',
            'first@example.com',
            'last@example.com',
            'taken@example.com',
          ])
          const run = await getLatestRunByName(executeQuery, 'loop-strict')
          expect(run.status).toBe('failed')
        })
      }

      // ── Story 3: APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION-3
      {
        await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION-3: a loop body resolves its authored env references and keeps caller items literal', async () => {
          await startServerWithSchema(NOTE_LOOP_APP, { freshDatabase: true })
        })

        await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-005: authored $env resolves, an item naming $env stays literal', async () => {
          const response = await request.post('/api/automations/copy-notes/webhook', {
            data: { items: ['$env.SECRET_TOKEN'] },
          })
          expect(response.status()).toBe(200)
          expect(await noteRows(executeQuery)).toEqual([['$env.SECRET_TOKEN', 'loop-source']])
        })
      }

      // ── Story 4: APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION-4
      {
        await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION-4: a loop item carrying template text is stored as sent', async () => {
          // Same app as story 3, rebooted on a fresh database on purpose:
          // EACH-006 asserts the notes table holds exactly its one row
          await startServerWithSchema(NOTE_LOOP_APP, { freshDatabase: true })
        })

        await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-006: {{…}} in an item is not rendered in the nested action', async () => {
          const response = await request.post('/api/automations/copy-notes/webhook', {
            data: { items: ['hello {{trigger.data.marker}}'], marker: 'rendered-a-second-time' },
          })
          expect(response.status()).toBe(200)
          expect(await noteRows(executeQuery)).toEqual([
            ['hello {{trigger.data.marker}}', 'loop-source'],
          ])
        })
      }

      // ── Story 5: APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION-5
      {
        await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION-5: a call-notes import files each note under the contact its own item found', async () => {
          await startServerWithSchema(CALL_NOTES_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-007: a nested action reads the earlier action of its own item', async () => {
          const contactIds = await Promise.all(
            ['nadia.benali@coop-lez.example', 'paul.martin@maison-vidal.example'].map(
              async (email) => {
                const created = await request.post('/api/tables/contacts/records', {
                  data: { fields: { email } },
                })
                expect(created.status()).toBe(201)
                return String(((await created.json()) as { id: string | number }).id)
              }
            )
          )
          const response = await request.post('/api/automations/import-call-notes/webhook', {
            data: {
              notes: [
                { email: 'paul.martin@maison-vidal.example', body: 'Wants the quote by Friday' },
                { email: 'nadia.benali@coop-lez.example', body: 'Asked about the annual plan' },
              ],
            },
          })
          expect(response.status(), await response.text()).toBe(200)
          const rows = await executeQuery(`SELECT contact_ref, body FROM call_notes ORDER BY id`)
          expect(rows.rows).toEqual([
            { contact_ref: contactIds[1], body: 'Wants the quote by Friday' },
            { contact_ref: contactIds[0], body: 'Asked about the annual plan' },
          ])
        })
      }
    }
  )

  // REGRESSION-SPLIT: suite-perf 41s — the loops inside paths and loops are split off so neither passes a third of its timeout
  test(
    'APP-AUTOMATION-ACTION-LOOP-NESTED-REGRESSION: loops inside paths and loops read their own item and the loops around them',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      test.setTimeout(120_000)

      // ── Story 6: a loop inside a path runs as at the top level
      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-008: a loop inside a branch path opens one seat per invitee', async () => {
        await startServerWithSchema(ONBOARDING_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const invitees = [
          { email: 'lea.moreau@atelier-brun.example' },
          { email: 'noah.petit@atelier-brun.example' },
        ]
        const onboarded = await request.post('/api/automations/onboard-workspace/webhook', {
          data: { workspace: 'atelier-brun', plan: 'team', invitees },
        })
        expect(onboarded.status(), await onboarded.text()).toBe(200)
        expect(await seatRows(executeQuery)).toEqual(
          invitees.map(({ email }) => ['atelier-brun', email])
        )
      })

      // ── Story 7: a tolerated item still says why it failed
      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-009: a tolerated item is reported with the column that refused it', async () => {
        await startServerWithSchema(WINDOWS_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/import-windows/webhook', {
          data: {
            windows: [
              { label: 'Database upgrade', startsAt: '2026-11-03T22:00:00Z' },
              { label: 'Certificate rotation' },
            ],
          },
        })
        expect(response.status(), await response.text()).toBe(200)
        const run = await getLatestRunByName(executeQuery, 'import-windows')
        const steps = await findRunSteps(executeQuery, run.id)
        const output = steps.find((step) => step.actionName === 'writeEachWindow')?.output as {
          readonly failed?: number
          readonly results?: readonly { readonly error?: string }[]
        }
        expect(output?.failed).toBe(1)
        expect(output?.results?.[1]?.error).toMatch(/starts_at/)
      })

      // ── Story 10: a skipped item marks the run (shares EACH-009's boot)
      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-015: a skipped item ends the run completed-with-errors', async () => {
        // Same WINDOWS_APP boot as EACH-009: the run reads are of the latest run
        const clean = await request.post('/api/automations/import-windows/webhook', {
          data: { windows: [{ label: 'Kernel patch', startsAt: '2026-11-05T22:00:00Z' }] },
        })
        expect(clean.status(), await clean.text()).toBe(200)
        expect((await getLatestRunByName(executeQuery, 'import-windows')).status).toBe('completed')
        const partial = await request.post('/api/automations/import-windows/webhook', {
          data: {
            windows: [
              { label: 'Backup restore drill' },
              { label: 'DNS cutover', startsAt: '2026-11-12T22:00:00Z' },
            ],
          },
        })
        expect(partial.status(), await partial.text()).toBe(200)
        const partialRun = await getLatestRunByName(executeQuery, 'import-windows')
        expect(partialRun.status).toBe('completed-with-errors')
      })

      // ── Story 8: a nested continueOnError keeps the item going
      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-010: a failing nested action marked continueOnError lets its item run on, and the run ends completed-with-errors', async () => {
        await startServerWithSchema(CONTACT_SYNC_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/sync-contacts/webhook', {
          data: {
            contacts: [
              { email: 'lea.moreau@atelier-brun.example' },
              { email: 'noah.petit@maison-vidal.example' },
            ],
          },
        })
        const { id: runId } = (await response.json()) as { id: string }
        const logged = await executeQuery('SELECT email FROM synced_contacts ORDER BY id')
        expect(logged.rows).toEqual([
          { email: 'lea.moreau@atelier-brun.example' },
          { email: 'noah.petit@maison-vidal.example' },
        ])
        const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
          readonly status: string
          readonly steps: readonly {
            readonly name: string
            readonly status: string
            readonly output?: { readonly failed?: number }
          }[]
        }
        expect(detail.status).toBe('completed-with-errors')
        const loop = detail.steps.find((step) => step.name === 'syncEachContact')
        expect(loop?.status).toBe('completed')
        expect(loop?.output?.failed).toBe(0)
      })

      // ── Story 9: nested loops read their own item and the loops around them
      const companies = [
        { name: 'Atelier Brun', tags: ['bakery', 'organic'] },
        { name: 'Maison Vidal', tags: ['wine'] },
      ]

      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-011: inside a nested loop, {{loop.item}} is the inner item', async () => {
        await startServerWithSchema(NESTED_TAGS_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/import-directory/webhook', {
          data: { companies },
        })
        expect(response.status(), await response.text()).toBe(200)
        const rows = await executeQuery('SELECT tag FROM company_tags ORDER BY id')
        expect(rows.rows).toEqual([{ tag: 'bakery' }, { tag: 'organic' }, { tag: 'wine' }])
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-012: the enclosing loop reads as {{loops.<loop name>.*}}', async () => {
        await startServerWithSchema(NESTED_POSITIONS_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/import-directory/webhook', {
          data: { companies },
        })
        expect(response.status(), await response.text()).toBe(200)
        const rows = await executeQuery(
          'SELECT company, tag, position FROM company_tags ORDER BY id'
        )
        expect(rows.rows).toEqual([
          { company: 'Atelier Brun', tag: 'bakery', position: '0.0' },
          { company: 'Atelier Brun', tag: 'organic', position: '0.1' },
          { company: 'Maison Vidal', tag: 'wine', position: '1.0' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-013: a path inside a loop reads its own earlier action and the item', async () => {
        await startServerWithSchema(INBOX_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/import-inbox/webhook', {
          data: {
            messages: [
              { channel: 'email', subject: 'Invoice 2026-114 overdue' },
              { channel: 'chat', subject: 'Quick question' },
              { channel: 'email', subject: 'Delivery address change' },
            ],
          },
        })
        expect(response.status(), await response.text()).toBe(200)
        const tickets = await executeQuery('SELECT CAST(id AS TEXT) AS id FROM tickets ORDER BY id')
        const notes = await executeQuery('SELECT ticket_ref, body FROM ticket_notes ORDER BY id')
        expect(notes.rows).toEqual([
          { ticket_ref: tickets.rows[0]?.id, body: 'Imported: Invoice 2026-114 overdue' },
          { ticket_ref: tickets.rows[1]?.id, body: 'Imported: Delivery address change' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-EACH-014: three loops deep, both enclosing loops read by name', async () => {
        await startServerWithSchema(FRANCHISE_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/import-franchise/webhook', {
          data: {
            regions: [
              { name: 'Occitanie', companies },
              { name: 'Bretagne', companies: [{ name: 'Crêperie Le Goff', tags: ['restaurant'] }] },
            ],
          },
        })
        expect(response.status(), await response.text()).toBe(200)
        const rows = await executeQuery(
          'SELECT region, company, tag, position FROM directory_tags ORDER BY id'
        )
        expect(rows.rows).toEqual([
          { region: 'Occitanie', company: 'Atelier Brun', tag: 'bakery', position: '0.0.0' },
          { region: 'Occitanie', company: 'Atelier Brun', tag: 'organic', position: '0.0.1' },
          { region: 'Occitanie', company: 'Maison Vidal', tag: 'wine', position: '0.1.0' },
          { region: 'Bretagne', company: 'Crêperie Le Goff', tag: 'restaurant', position: '1.0.0' },
        ])
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 47s — loop/repeat is split off so each finishes in a fraction of its timeout
  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-REGRESSION: a warehouse prints its labels with loop/repeat, under the run step ceiling',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)

      // GIVEN: the label desk with a templated number of copies; one boot
      // serves REPEAT-005, -001 and -002, in that order
      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-005: a templated times above maxTimes fails before any repetition; a written times refuses maxTimes', async () => {
        await startServerWithSchema(labelDeskApp('{{trigger.data.body.copies}}'))
        await request.post('/api/automations/print-parcel-labels/webhook', {
          data: { parcel: 'PX-5150', copies: 150 },
        })
        const refused = await getLatestRunByName(executeQuery, 'print-parcel-labels')
        expect(refused.status).toBe('failed')
        expect(refused.error).toContain('maxTimes')
        expect(await printedLabels(executeQuery)).toEqual([])
        const bounded = await validateConfig(labelDeskApp(150, 200))
        expect(bounded.exitCode, bounded.out).toBe(1)
        expect(bounded.out).toContain('maxTimes')
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-001: a repeat runs its actions the rendered number of times, loop.item from 1 and loop.index from 0', async () => {
        // Same boot as REPEAT-005, which printed nothing: the labels table is empty
        const response = await request.post('/api/automations/print-parcel-labels/webhook', {
          data: { parcel: 'PX-1042', copies: 3 },
        })
        expect(response.status(), await response.text()).toBe(200)
        expect(await printedLabels(executeQuery)).toEqual([
          'PX-1042 copy 1 at 0',
          'PX-1042 copy 2 at 1',
          'PX-1042 copy 3 at 2',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-002: zero repetitions run nothing; text, a negative or a fraction fails before any repetition', async () => {
        await request.post('/api/automations/print-parcel-labels/webhook', {
          data: { parcel: 'PX-0000', copies: 0 },
        })
        expect((await getLatestRunByName(executeQuery, 'print-parcel-labels')).status).toBe(
          'completed'
        )
        for (const copies of ['three', -1, 2.5]) {
          await request.post('/api/automations/print-parcel-labels/webhook', {
            data: { parcel: 'PX-9999', copies },
          })
          const run = await getLatestRunByName(executeQuery, 'print-parcel-labels')
          expect(run.status, String(copies)).toBe('failed')
          expect(run.error, String(copies)).toContain("'printLabels'")
        }
        expect(await printedLabels(executeQuery)).toHaveLength(3)
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-003: a repetition reads its own earlier actions, and the next step reads the count', async () => {
        await startServerWithSchema(
          {
            ...labelDeskApp(2),
            automations: [
              {
                name: 'print-parcel-labels',
                trigger: { type: 'webhook' as const, method: 'POST' as const },
                actions: [
                  {
                    name: 'printLabels',
                    type: 'loop' as const,
                    operator: 'repeat' as const,
                    props: {
                      times: 2,
                      actions: [
                        {
                          name: 'reserveTracking',
                          type: 'data' as const,
                          operator: 'set' as const,
                          props: {
                            fields: { tracking: 'TRK-{{trigger.data.body.parcel}}-{{loop.item}}' },
                          },
                        },
                        {
                          name: 'printLabel',
                          type: 'record' as const,
                          operator: 'create' as const,
                          props: {
                            table: 'labels',
                            data: { text: '{{reserveTracking.result.tracking}}' },
                          },
                        },
                      ],
                    },
                  },
                  {
                    name: 'recordBatch',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: { table: 'labels', data: { text: 'batch of {{printLabels.count}}' } },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await request.post('/api/automations/print-parcel-labels/webhook', {
          data: { parcel: 'PX-7' },
        })
        expect(await printedLabels(executeQuery)).toEqual([
          'TRK-PX-7-1',
          'TRK-PX-7-2',
          'batch of 2',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-006: a loop records the nested steps of its first 100 iterations, every one running and counting', async () => {
        await startServerWithSchema(labelDeskApp(150), { freshDatabase: true })
        await request.post('/api/automations/print-parcel-labels/webhook', {
          data: { parcel: 'PX-0150' },
        })
        const run = await getLatestRunByName(executeQuery, 'print-parcel-labels')
        expect(run.status).toBe('completed')
        expect(await printedLabels(executeQuery)).toHaveLength(150)
        const repeat = (await findRunSteps(executeQuery, run.id)).find(
          (step) => step.actionName === 'printLabels'
        )
        expect(repeat?.output).toMatchObject({ count: 150, iterationsRecorded: 100 })
        const recorded = await recordedIterations(executeQuery, run.id, 'printLabels')
        expect(recorded).toEqual(Array.from({ length: 100 }, (_, i) => i))
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-004: a run reaching the step ceiling fails before the next execution, counted at every depth', async () => {
        await startServerWithSchema(palletDeskApp(10, 10), {
          env: LOW_STEP_CEILING,
          freshDatabase: true,
        })
        await request.post('/api/automations/print-pallet-labels/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'print-pallet-labels')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('SOVRIUM_AUTOMATION_MAX_RUN_STEPS')
        expect(run.error).toContain("'printLabel'")
        const labels = await printedLabels(executeQuery)
        expect(labels).toHaveLength(35)
        expect(labels.at(-1)).toBe('pallet 4 label 5')
        await request.post('/api/automations/import-manifest/webhook', {
          data: { lines: Array.from({ length: 50 }, (_, i) => `L${i + 1}`) },
        })
        expect(
          (await printedLabels(executeQuery)).filter((l) => l.startsWith('manifest'))
        ).toHaveLength(39)
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-007: a script catching every refused context.actions call still fails its run on the step ceiling', async () => {
        await request.post('/api/automations/script-labels/webhook', { data: { count: 60 } })
        const run = await getLatestRunByName(executeQuery, 'script-labels')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('SOVRIUM_AUTOMATION_MAX_RUN_STEPS')
        expect(
          (await printedLabels(executeQuery)).filter((l) => l.startsWith('script label'))
        ).toHaveLength(39)
      })

      // One boot with a 64 KiB step output bound serves REPEAT-008 then -009
      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-008: a step whose output passes the output bound fails naming it, keeping none of it', async () => {
        await startServerWithSchema(noteDeskApp, { env: SMALL_STEP_OUTPUT, freshDatabase: true })
        await request.post('/api/automations/render-note/webhook', { data: { size: 1000 } })
        expect((await getLatestRunByName(executeQuery, 'render-note')).status).toBe('completed')
        await request.post('/api/automations/render-note/webhook', { data: { size: 100_000 } })
        const large = await getLatestRunByName(executeQuery, 'render-note')
        expect(large.status).toBe('failed')
        expect(large.error).toContain("'renderNote'")
        expect(large.error).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
        expect(await storedOutputLength(executeQuery, large.id, 'renderNote')).toBeLessThan(65_536)
        expect(await printedLabels(executeQuery)).toEqual(['note filed'])
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-009: a loop whose results pass the output bound fails at the iteration that passes it', async () => {
        await request.post('/api/automations/render-batch/webhook', {
          data: { copies: 10, size: 20_000 },
        })
        const run = await getLatestRunByName(executeQuery, 'render-batch')
        expect(run.status).toBe('failed')
        expect(run.error).toContain("'renderNotes'")
        expect(run.error).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
        const labels = await printedLabels(executeQuery)
        expect(labels.filter((label) => label.startsWith('batch note'))).toHaveLength(4)
        expect(labels).not.toContain('batch filed')
        expect(await storedOutputLength(executeQuery, run.id, 'renderNotes')).toBeLessThan(65_536)
      })

      await test.step('APP-AUTOMATION-ACTION-LOOP-REPEAT-010: a loop keeps the detail of the iterations that fit the output bound, saying how many, and completes', async () => {
        await startServerWithSchema(noteArchiveApp, { env: SMALL_STEP_OUTPUT, freshDatabase: true })
        await request.post('/api/automations/archive-notes/webhook', {
          data: { copies: 10, size: 20_000 },
        })
        const run = await getLatestRunByName(executeQuery, 'archive-notes')
        expect(run.status).toBe('completed')
        const recorded = await recordedIterations(executeQuery, run.id, 'archiveNotes')
        expect(recorded.length).toBeGreaterThan(0)
        expect(recorded.length).toBeLessThanOrEqual(3)
        expect(await storedNestedLength(executeQuery, run.id, 'archiveNotes')).toBeLessThanOrEqual(
          65_536
        )
        const loop = (await findRunSteps(executeQuery, run.id)).find(
          (step) => step.actionName === 'archiveNotes'
        )
        expect(loop?.output).toMatchObject({ count: 10, iterationsRecorded: recorded.length })
        await request.post('/api/automations/archive-listed-notes/webhook', {
          data: { sizes: Array.from({ length: 10 }, () => 20_000) },
        })
        const listed = await getLatestRunByName(executeQuery, 'archive-listed-notes')
        expect(listed.status).toBe('completed')
        const listedRecorded = await recordedIterations(executeQuery, listed.id, 'archiveListed')
        expect(listedRecorded.length).toBeGreaterThan(0)
        expect(listedRecorded.length).toBeLessThanOrEqual(3)
        expect(
          await storedNestedLength(executeQuery, listed.id, 'archiveListed')
        ).toBeLessThanOrEqual(65_536)
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-007: a nested action reads the output of an earlier nested action of the same iteration as {{name.*}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a call-notes import whose loop, for each note, first looks the
      // contact up by email (`findContact`), then files the note under
      // `{{findContact.record.id}}` — two actions of the same iteration
      await startServerWithSchema(CALL_NOTES_APP)
      await createAuthenticatedAdmin()
      const contactIds = await Promise.all(
        ['nadia.benali@coop-lez.example', 'paul.martin@maison-vidal.example'].map(async (email) => {
          const created = await request.post('/api/tables/contacts/records', {
            data: { fields: { email } },
          })
          expect(created.status()).toBe(201)
          return String(((await created.json()) as { id: string | number }).id)
        })
      )

      // WHEN: two notes arrive, one per contact, in the reverse order of the
      // contacts' creation
      const response = await request.post('/api/automations/import-call-notes/webhook', {
        data: {
          notes: [
            { email: 'paul.martin@maison-vidal.example', body: 'Wants the quote by Friday' },
            { email: 'nadia.benali@coop-lez.example', body: 'Asked about the annual plan' },
          ],
        },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: each note is filed under the contact its OWN iteration found —
      // not under an empty reference, and not under another iteration's lookup
      const rows = await executeQuery(`SELECT contact_ref, body FROM call_notes ORDER BY id`)
      expect(rows.rows).toEqual([
        { contact_ref: contactIds[1], body: 'Wants the quote by Friday' },
        { contact_ref: contactIds[0], body: 'Asked about the annual plan' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-008: a loop inside a branch path runs its record writes for every item, as the same loop does at the top level',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an onboarding whose `team` path loops over the invitees to open
      // one seat each, and an import running the same loop at the top level
      await startServerWithSchema(ONBOARDING_APP)
      await createAuthenticatedAdmin()
      const invitees = [
        { email: 'lea.moreau@atelier-brun.example' },
        { email: 'noah.petit@atelier-brun.example' },
        { email: 'ines.carvalho@atelier-brun.example' },
      ]

      // WHEN (control): the same three invitees are imported by the top-level loop
      const imported = await request.post('/api/automations/import-seats/webhook', {
        data: { workspace: 'imported', invitees },
      })

      // THEN: one seat per invitee is opened
      expect(imported.status(), await imported.text()).toBe(200)
      expect(await seatRows(executeQuery)).toEqual(invitees.map(({ email }) => ['imported', email]))

      // WHEN: a team workspace is onboarded with the same three invitees
      const onboarded = await request.post('/api/automations/onboard-workspace/webhook', {
        data: { workspace: 'atelier-brun', plan: 'team', invitees },
      })

      // THEN: the team path's loop opened one seat per invitee, in order
      const onboardRun = await getLatestRunByName(executeQuery, 'onboard-workspace')
      const stepErrors = (await findRunSteps(executeQuery, onboardRun.id))
        .filter((step) => step.error !== null)
        .map((step) => `${step.actionName}: ${String(step.error)}`)
      expect(onboarded.status(), stepErrors.join('\n')).toBe(200)
      expect(await seatRows(executeQuery)).toEqual([
        ...invitees.map(({ email }) => ['imported', email]),
        ...invitees.map(({ email }) => ['atelier-brun', email]),
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-009: an item tolerated by continueOnItemError is still reported in the run, with its position and the reason it failed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a maintenance-window import that tolerates a bad item
      await startServerWithSchema(WINDOWS_APP)
      await createAuthenticatedAdmin()

      // WHEN: three windows arrive, the second one without a start
      const response = await request.post('/api/automations/import-windows/webhook', {
        data: {
          windows: [
            { label: 'Database upgrade', startsAt: '2026-11-03T22:00:00Z' },
            { label: 'Certificate rotation' },
            { label: 'Kernel patch', startsAt: '2026-11-05T22:00:00Z' },
          ],
        },
      })

      // THEN: the run is not failed — the author tolerated the item…
      expect(response.status(), await response.text()).toBe(200)
      const run = await getLatestRunByName(executeQuery, 'import-windows')
      expect(run.status).not.toBe('failed')

      // …the two complete windows are stored, and nothing for the bad one
      const stored = await executeQuery('SELECT label FROM windows ORDER BY id')
      expect(stored.rows).toEqual([{ label: 'Database upgrade' }, { label: 'Kernel patch' }])

      // AND: the loop step reports one failed item, in its own position, with
      // a reason naming the column that refused it
      const steps = await findRunSteps(executeQuery, run.id)
      const loopStep = steps.find((step) => step.actionName === 'writeEachWindow')
      const output = loopStep?.output as {
        readonly failed?: number
        readonly results?: readonly { readonly error?: string }[]
      }
      expect(output?.failed).toBe(1)
      expect(output?.results?.[0]?.error).toBeUndefined()
      expect(output?.results?.[1]?.error).toMatch(/starts_at/)
      expect(output?.results?.[2]?.error).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-010: a failing nested action marked continueOnError lets the rest of its item run, and the run ends completed-with-errors',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a contact sync whose loop, for each contact, first pings a CRM
      // that does not answer — a best-effort step marked continueOnError — and
      // then logs the contact
      await startServerWithSchema(CONTACT_SYNC_APP)
      await createAuthenticatedAdmin()

      // WHEN: two contacts are synced while the CRM is down
      const response = await request.post('/api/automations/sync-contacts/webhook', {
        data: {
          contacts: [
            { email: 'lea.moreau@atelier-brun.example' },
            { email: 'noah.petit@maison-vidal.example' },
          ],
        },
      })
      const { id: runId } = (await response.json()) as { id: string }

      // THEN: both contacts are logged — the failed ping did not end their item
      const logged = await executeQuery('SELECT email FROM synced_contacts ORDER BY id')
      expect(logged.rows).toEqual([
        { email: 'lea.moreau@atelier-brun.example' },
        { email: 'noah.petit@maison-vidal.example' },
      ])

      // AND: the run ends completed-with-errors, the loop step completed with no
      // failed item, and each item records the failed ping, then the log
      const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
        readonly status: string
        readonly steps: readonly {
          readonly name: string
          readonly status: string
          readonly output?: { readonly failed?: number }
          readonly iterations?: readonly {
            readonly steps: readonly {
              readonly name: string
              readonly status: string
              readonly error?: string
            }[]
          }[]
        }[]
      }
      expect(detail.status).toBe('completed-with-errors')
      const loop = detail.steps.find((step) => step.name === 'syncEachContact')
      expect(loop?.status).toBe('completed')
      expect(loop?.output?.failed).toBe(0)
      expect(
        (loop?.iterations ?? []).map((item) => item.steps.map((step) => [step.name, step.status]))
      ).toEqual([
        [
          ['pingCrm', 'failed'],
          ['logContact', 'completed'],
        ],
        [
          ['pingCrm', 'failed'],
          ['logContact', 'completed'],
        ],
      ])
      expect(loop?.iterations?.[0]?.steps[0]?.error ?? '').not.toBe('')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-011: inside a loop nested in a loop, {{loop.item}} is the inner item',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a directory import whose outer loop walks the companies and whose
      // inner loop walks each company's tags, writing one row per tag
      await startServerWithSchema(NESTED_TAGS_APP)
      await createAuthenticatedAdmin()

      // WHEN: two companies arrive, with two tags and one tag
      const response = await request.post('/api/automations/import-directory/webhook', {
        data: {
          companies: [
            { name: 'Atelier Brun', tags: ['bakery', 'organic'] },
            { name: 'Maison Vidal', tags: ['wine'] },
          ],
        },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: one row per tag, each holding the tag itself — not the company
      // the outer loop was on, and not nothing
      const rows = await executeQuery('SELECT tag FROM company_tags ORDER BY id')
      expect(rows.rows).toEqual([{ tag: 'bakery' }, { tag: 'organic' }, { tag: 'wine' }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-012: inside a nested loop, the enclosing loop item and position read as {{loops.<loop name>.item}} and {{loops.<loop name>.index}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same directory import, whose inner action also writes the
      // company the OUTER loop is on, read through that loop's name, and both
      // positions
      await startServerWithSchema(NESTED_POSITIONS_APP)
      await createAuthenticatedAdmin()

      // WHEN: two companies arrive, with two tags and one tag
      const response = await request.post('/api/automations/import-directory/webhook', {
        data: {
          companies: [
            { name: 'Atelier Brun', tags: ['bakery', 'organic'] },
            { name: 'Maison Vidal', tags: ['wine'] },
          ],
        },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: each tag row names the company the outer loop was on, and both
      // positions — the inner loop's own name reads its own item too
      const rows = await executeQuery('SELECT company, tag, position FROM company_tags ORDER BY id')
      expect(rows.rows).toEqual([
        { company: 'Atelier Brun', tag: 'bakery', position: '0.0' },
        { company: 'Atelier Brun', tag: 'organic', position: '0.1' },
        { company: 'Maison Vidal', tag: 'wine', position: '1.0' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-013: inside a path nested in a loop, a later action of the path reads an earlier action of the same path and the loop item',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an inbox import whose loop, for each message, branches on its
      // channel; the `email` path opens a ticket, then notes it under
      // `{{openTicket.id}}` with the message's own subject
      await startServerWithSchema(INBOX_APP)
      await createAuthenticatedAdmin()

      // WHEN: two emails and a chat message are imported
      const response = await request.post('/api/automations/import-inbox/webhook', {
        data: {
          messages: [
            { channel: 'email', subject: 'Invoice 2026-114 overdue' },
            { channel: 'chat', subject: 'Quick question' },
            { channel: 'email', subject: 'Delivery address change' },
          ],
        },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: each email's note names the ticket its own path opened just
      // before it, and carries its own subject
      const tickets = await executeQuery(
        'SELECT CAST(id AS TEXT) AS id, subject FROM tickets ORDER BY id'
      )
      expect(tickets.rows.map((row: { subject: string }) => row.subject)).toEqual([
        'Invoice 2026-114 overdue',
        'Delivery address change',
      ])
      const notes = await executeQuery('SELECT ticket_ref, body FROM ticket_notes ORDER BY id')
      expect(notes.rows).toEqual([
        { ticket_ref: tickets.rows[0]?.id, body: 'Imported: Invoice 2026-114 overdue' },
        { ticket_ref: tickets.rows[1]?.id, body: 'Imported: Delivery address change' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-014: three loops deep, the innermost action reads both enclosing loops by name and its own item as {{loop.item}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a franchise directory import that walks regions, then each
      // region's companies, then each company's tags, and writes one row per
      // tag naming the region and the company it sits under
      await startServerWithSchema(FRANCHISE_APP)
      await createAuthenticatedAdmin()

      // WHEN: two regions arrive — Occitanie with two companies, Bretagne
      // with one
      const response = await request.post('/api/automations/import-franchise/webhook', {
        data: {
          regions: [
            {
              name: 'Occitanie',
              companies: [
                { name: 'Atelier Brun', tags: ['bakery', 'organic'] },
                { name: 'Maison Vidal', tags: ['wine'] },
              ],
            },
            {
              name: 'Bretagne',
              companies: [{ name: 'Crêperie Le Goff', tags: ['restaurant'] }],
            },
          ],
        },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: each tag row names its own region and company, read through
      // the two enclosing loops' names, and its three positions
      const rows = await executeQuery(
        'SELECT region, company, tag, position FROM directory_tags ORDER BY id'
      )
      expect(rows.rows).toEqual([
        { region: 'Occitanie', company: 'Atelier Brun', tag: 'bakery', position: '0.0.0' },
        { region: 'Occitanie', company: 'Atelier Brun', tag: 'organic', position: '0.0.1' },
        { region: 'Occitanie', company: 'Maison Vidal', tag: 'wine', position: '0.1.0' },
        { region: 'Bretagne', company: 'Crêperie Le Goff', tag: 'restaurant', position: '1.0.0' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-EACH-015: a run whose loop skipped an item under continueOnItemError ends completed-with-errors, and completed when no item failed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the maintenance-window import that tolerates a bad item
      await startServerWithSchema(WINDOWS_APP)
      await createAuthenticatedAdmin()

      // WHEN: two complete windows arrive
      const clean = await request.post('/api/automations/import-windows/webhook', {
        data: {
          windows: [
            { label: 'Database upgrade', startsAt: '2026-11-03T22:00:00Z' },
            { label: 'Kernel patch', startsAt: '2026-11-05T22:00:00Z' },
          ],
        },
      })
      expect(clean.status(), await clean.text()).toBe(200)

      // THEN: no item was skipped, so the run is completed
      const cleanRun = await getLatestRunByName(executeQuery, 'import-windows')
      expect(cleanRun.status).toBe('completed')

      // WHEN: three windows arrive, the second one without a start
      const partial = await request.post('/api/automations/import-windows/webhook', {
        data: {
          windows: [
            { label: 'Certificate rotation', startsAt: '2026-11-10T22:00:00Z' },
            { label: 'Backup restore drill' },
            { label: 'DNS cutover', startsAt: '2026-11-12T22:00:00Z' },
          ],
        },
      })
      expect(partial.status(), await partial.text()).toBe(200)

      // THEN: the loop skipped an item, so the run does not read completed: it
      // ends completed-with-errors, as a run with a tolerated failed step does
      const partialRun = await getLatestRunByName(executeQuery, 'import-windows')
      expect(partialRun.id).not.toBe(cleanRun.id)
      expect(partialRun.status).toBe('completed-with-errors')

      // AND: the two complete windows of that run were still written
      const stored = await executeQuery('SELECT label FROM windows ORDER BY id')
      expect(stored.rows).toEqual([
        { label: 'Database upgrade' },
        { label: 'Kernel patch' },
        { label: 'Certificate rotation' },
        { label: 'DNS cutover' },
      ])
    }
  )

  // ==========================================================================
  // loop/repeat: run the nested actions a set number of times (REPEAT-001..003)
  // A shipping desk prints one label per copy an order asks for. The rows of
  // `labels`, in the order they were written, are what the repetitions did.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-001: a loop/repeat runs its actions the number of times times renders to, reading the repetition number from 1 as loop.item and its position from 0 as loop.index',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a desk that prints as many labels as the order asks for
      await startServerWithSchema(labelDeskApp('{{trigger.data.body.copies}}'))

      // WHEN: an order asks for three copies of parcel PX-1042
      const response = await request.post('/api/automations/print-parcel-labels/webhook', {
        data: { parcel: 'PX-1042', copies: 3 },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: three labels were printed, numbered from 1, positioned from 0
      expect(await printedLabels(executeQuery)).toEqual([
        'PX-1042 copy 1 at 0',
        'PX-1042 copy 2 at 1',
        'PX-1042 copy 3 at 2',
      ])
      const run = await getLatestRunByName(executeQuery, 'print-parcel-labels')
      expect(run.status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-002: a times rendering to zero runs nothing and the run completes; one rendering to text, a negative or a fraction fails the step before any repetition runs, naming the step and the value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same desk, its count read from the order
      await startServerWithSchema(labelDeskApp('{{trigger.data.body.copies}}'))

      // WHEN: an order asks for no copy
      await request.post('/api/automations/print-parcel-labels/webhook', {
        data: { parcel: 'PX-0000', copies: 0 },
      })

      // THEN: nothing was printed and the run completed
      expect(await printedLabels(executeQuery)).toEqual([])
      expect((await getLatestRunByName(executeQuery, 'print-parcel-labels')).status).toBe(
        'completed'
      )

      // WHEN: orders arrive whose count is text, negative or a fraction
      for (const copies of ['three', -1, 2.5]) {
        await request.post('/api/automations/print-parcel-labels/webhook', {
          data: { parcel: 'PX-9999', copies },
        })

        // THEN: the run failed at the repeat, naming it and the value it was given
        const run = await getLatestRunByName(executeQuery, 'print-parcel-labels')
        expect(run.status, String(copies)).toBe('failed')
        expect(run.error, String(copies)).toContain("'printLabels'")
        expect(run.error, String(copies)).toContain(String(copies))
      }

      // AND: not one label of those orders was printed, not even a first copy
      expect(await printedLabels(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-003: a repetition reads the outputs of the earlier actions of the same repetition, and the step after the repeat reads the loop output as its count of repetitions',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a desk whose repetition first reserves a tracking number, then
      // prints the label carrying it, and finally records how many it printed
      await startServerWithSchema({
        ...labelDeskApp(2),
        automations: [
          {
            name: 'print-parcel-labels',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'printLabels',
                type: 'loop' as const,
                operator: 'repeat' as const,
                props: {
                  times: 2,
                  actions: [
                    {
                      name: 'reserveTracking',
                      type: 'data' as const,
                      operator: 'set' as const,
                      props: {
                        fields: { tracking: 'TRK-{{trigger.data.body.parcel}}-{{loop.item}}' },
                      },
                    },
                    {
                      name: 'printLabel',
                      type: 'record' as const,
                      operator: 'create' as const,
                      props: {
                        table: 'labels',
                        data: { text: '{{reserveTracking.result.tracking}}' },
                      },
                    },
                  ],
                },
              },
              {
                name: 'recordBatch',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'labels', data: { text: 'batch of {{printLabels.count}}' } },
              },
            ],
          },
        ],
      })

      // WHEN: parcel PX-7 is labelled
      await request.post('/api/automations/print-parcel-labels/webhook', {
        data: { parcel: 'PX-7' },
      })

      // THEN: each label carries the tracking number its own repetition reserved,
      // and the step after the repeat read how many repetitions ran
      expect(await printedLabels(executeQuery)).toEqual(['TRK-PX-7-1', 'TRK-PX-7-2', 'batch of 2'])
      const run = await getLatestRunByName(executeQuery, 'print-parcel-labels')
      const repeat = (await findRunSteps(executeQuery, run.id)).find(
        (step) => step.actionName === 'printLabels'
      )
      expect(repeat?.output).toMatchObject({ count: 2 })
    }
  )

  // ==========================================================================
  // Bounds on one run's work (REPEAT-004..006, DEC-1379). A count a webhook
  // sends, nested repetitions and a long list could each make one run do work
  // without end; every criterion pairs the bound with a run inside it.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-004: a run that reaches the SOVRIUM_AUTOMATION_MAX_RUN_STEPS step executions, counted at every depth, fails before the next execution, naming the ceiling, the variable and the step it stopped at, and the steps after it never run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a warehouse printing two sheets of three labels, on a host whose
      // runs may execute at most 40 steps each
      await startServerWithSchema(palletDeskApp(2, 3), { env: LOW_STEP_CEILING })

      // WHEN: the small order is printed
      await request.post('/api/automations/print-pallet-labels/webhook', { data: {} })

      // THEN: its ten executions (the outer repeat, two inner repeats, six
      // labels and the batch log) fit under the ceiling: the run completed
      // (the control: the ceiling stops only a run that reaches it)
      expect((await getLatestRunByName(executeQuery, 'print-pallet-labels')).status).toBe(
        'completed'
      )
      expect(await printedLabels(executeQuery)).toEqual([
        'pallet 1 label 1',
        'pallet 1 label 2',
        'pallet 1 label 3',
        'pallet 2 label 1',
        'pallet 2 label 2',
        'pallet 2 label 3',
        'batch done',
      ])

      // WHEN: the full order of ten sheets of ten labels is printed
      await startServerWithSchema(palletDeskApp(10, 10), {
        env: LOW_STEP_CEILING,
        freshDatabase: true,
      })
      await request.post('/api/automations/print-pallet-labels/webhook', { data: {} })

      // THEN: the run failed, naming the ceiling, the variable and the label
      // step that would have been the 41st execution
      const run = await getLatestRunByName(executeQuery, 'print-pallet-labels')
      expect(run.status).toBe('failed')
      expect(run.error).toContain('40')
      expect(run.error).toContain('SOVRIUM_AUTOMATION_MAX_RUN_STEPS')
      expect(run.error).toContain("'printLabel'")

      // AND: every execution counted, the repeats themselves included: the outer
      // repeat, then per sheet its inner repeat and its labels, so the run
      // printed three full sheets and five labels of the fourth, and stopped
      const labels = await printedLabels(executeQuery)
      expect(labels).toHaveLength(35)
      expect(labels.at(-1)).toBe('pallet 4 label 5')

      // AND: the batch was never logged
      expect(labels).not.toContain('batch done')

      // WHEN: a manifest of 50 lines is walked by a loop/each under the same ceiling
      await request.post('/api/automations/import-manifest/webhook', {
        data: { lines: Array.from({ length: 50 }, (_, i) => `L${i + 1}`) },
      })

      // THEN: the walk is held to the same ceiling: the loop and 39 lines ran
      const manifest = await getLatestRunByName(executeQuery, 'import-manifest')
      expect(manifest.status).toBe('failed')
      expect(manifest.error).toContain('SOVRIUM_AUTOMATION_MAX_RUN_STEPS')
      expect(
        (await printedLabels(executeQuery)).filter((l) => l.startsWith('manifest'))
      ).toHaveLength(39)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-005: a times rendered from a template above maxTimes, 100 unless the step raises it, fails the step before any repetition runs, naming the step, the value and maxTimes; a written times needs no maxTimes and refuses one at validation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the desk printing as many labels as the order asks for, with no maxTimes
      await startServerWithSchema(labelDeskApp('{{trigger.data.body.copies}}'))

      // WHEN: an order asks for 150 copies
      await request.post('/api/automations/print-parcel-labels/webhook', {
        data: { parcel: 'PX-5150', copies: 150 },
      })

      // THEN: the run failed at the repeat, naming it, the count and the bound
      const refused = await getLatestRunByName(executeQuery, 'print-parcel-labels')
      expect(refused.status).toBe('failed')
      expect(refused.error).toContain("'printLabels'")
      expect(refused.error).toContain('150')
      expect(refused.error).toContain('maxTimes')
      expect(refused.error).toContain('100')

      // AND: not one label of it was printed
      expect(await printedLabels(executeQuery)).toEqual([])

      // WHEN: an order asks for exactly 100 copies
      await request.post('/api/automations/print-parcel-labels/webhook', {
        data: { parcel: 'PX-5100', copies: 100 },
      })

      // THEN: it is within the default bound: 100 labels are printed
      expect((await getLatestRunByName(executeQuery, 'print-parcel-labels')).status).toBe(
        'completed'
      )
      expect(await printedLabels(executeQuery)).toHaveLength(100)

      // WHEN: the desk raises the bound to 200 and an order asks for 150 copies
      await startServerWithSchema(labelDeskApp('{{trigger.data.body.copies}}', 200), {
        freshDatabase: true,
      })
      await request.post('/api/automations/print-parcel-labels/webhook', {
        data: { parcel: 'PX-5150', copies: 150 },
      })

      // THEN: the 150 labels are printed
      expect(await printedLabels(executeQuery)).toHaveLength(150)

      // WHEN: the count is written in the config instead, with a bound beside it
      const bounded = await validateConfig(labelDeskApp(150, 200))
      const written = await validateConfig(labelDeskApp(150))

      // THEN: the bound is refused, since a written count is its own, and the
      // same count written without it validates
      expect(bounded.exitCode, bounded.out).toBe(1)
      expect(bounded.out).toContain('maxTimes')
      expect(written.exitCode, written.out).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-006: a loop step records the nested steps of its first 100 iterations only, while every iteration runs and counts in its output, which then reads iterationsRecorded 100',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the desk printing 150 labels, a count written in the config
      await startServerWithSchema(labelDeskApp(150))

      // WHEN: parcel PX-0150 is labelled
      await request.post('/api/automations/print-parcel-labels/webhook', {
        data: { parcel: 'PX-0150' },
      })

      // THEN: every one of the 150 labels was printed and the run completed
      const run = await getLatestRunByName(executeQuery, 'print-parcel-labels')
      expect(run.status).toBe('completed')
      const labels = await printedLabels(executeQuery)
      expect(labels).toHaveLength(150)
      expect(labels.at(-1)).toBe('PX-0150 copy 150 at 149')

      // AND: the repeat's output counts them all, and says how many it recorded
      const repeat = (await findRunSteps(executeQuery, run.id)).find(
        (step) => step.actionName === 'printLabels'
      )
      expect(repeat?.output).toMatchObject({ count: 150, iterationsRecorded: 100 })
      expect((repeat?.output as { results?: readonly unknown[] })?.results).toHaveLength(150)

      // AND: its stored detail holds the first 100 iterations, positions 0 to 99
      const recorded = await recordedIterations(executeQuery, run.id, 'printLabels')
      expect(recorded).toEqual(Array.from({ length: 100 }, (_, i) => i))

      // WHEN: a short order of three labels is printed
      await startServerWithSchema(labelDeskApp(3), { freshDatabase: true })
      await request.post('/api/automations/print-parcel-labels/webhook', {
        data: { parcel: 'PX-0003' },
      })

      // THEN: under the bound every iteration is recorded, and the output says nothing more
      // (the control: the detail is cut only past 100)
      const short = await getLatestRunByName(executeQuery, 'print-parcel-labels')
      expect(await recordedIterations(executeQuery, short.id, 'printLabels')).toEqual([0, 1, 2])
      const shortRepeat = (await findRunSteps(executeQuery, short.id)).find(
        (step) => step.actionName === 'printLabels'
      )
      expect(shortRepeat?.output).not.toHaveProperty('iterationsRecorded')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-007: a code step that catches every refused context.actions call still fails its run on SOVRIUM_AUTOMATION_MAX_RUN_STEPS, naming the variable, even as the run last step, and the calls past the ceiling never run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a script printing labels through context.actions, swallowing any
      // refused call, on a host whose runs may execute at most 40 steps each
      await startServerWithSchema(palletDeskApp(1, 1), { env: LOW_STEP_CEILING })

      // WHEN: the script is asked for 20 labels
      await request.post('/api/automations/script-labels/webhook', { data: { count: 20 } })

      // THEN: its 21 executions fit under the ceiling: the run completed with all 20
      // (the control: the ceiling stops only a run that reaches it)
      expect((await getLatestRunByName(executeQuery, 'script-labels')).status).toBe('completed')
      const scripted = async () =>
        (await printedLabels(executeQuery)).filter((label) => label.startsWith('script label'))
      expect(await scripted()).toHaveLength(20)

      // WHEN: the script is asked for 60 labels, catching every call refused past the ceiling
      await request.post('/api/automations/script-labels/webhook', { data: { count: 60 } })

      // THEN: the run failed though the script returned normally, naming the variable
      const run = await getLatestRunByName(executeQuery, 'script-labels')
      expect(run.status).toBe('failed')
      expect(run.error).toContain('SOVRIUM_AUTOMATION_MAX_RUN_STEPS')

      // AND: the code step itself, the run's last, carries the failure
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.actionName).toBe('printFromScript')
      expect(step?.status).toBe('failed')

      // AND: only the 39 calls under the ceiling ran (the step itself is the 40th execution)
      expect(await scripted()).toHaveLength(20 + 39)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-008: a step whose output passes SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES fails, naming the step, the bound and the variable, keeps none of that output, and the steps after it never run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a dispatch office rendering delivery notes, on a host letting one
      // step keep at most 64 KiB of output
      await startServerWithSchema(noteDeskApp, { env: SMALL_STEP_OUTPUT })

      // WHEN: a note of 1,000 characters is rendered
      await request.post('/api/automations/render-note/webhook', { data: { size: 1000 } })

      // THEN: it is well under the bound: the run completed and the note was filed
      // (the control: the bound refuses only an output that passes it)
      const small = await getLatestRunByName(executeQuery, 'render-note')
      expect(small.status).toBe('completed')
      expect(await storedOutputLength(executeQuery, small.id, 'renderNote')).toBeGreaterThan(1000)
      expect(await printedLabels(executeQuery)).toEqual(['note filed'])

      // WHEN: a note of 100,000 characters is rendered
      await request.post('/api/automations/render-note/webhook', { data: { size: 100_000 } })

      // THEN: the run failed at the render, naming it, the bound and the variable
      const large = await getLatestRunByName(executeQuery, 'render-note')
      expect(large.status).toBe('failed')
      expect(large.error).toContain("'renderNote'")
      expect(large.error).toContain('65536')
      expect(large.error).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')

      // AND: the rendered note was kept nowhere: the step stored no output of it
      expect(await storedOutputLength(executeQuery, large.id, 'renderNote')).toBeLessThan(65_536)

      // AND: the note was never filed a second time
      expect(await printedLabels(executeQuery)).toEqual(['note filed'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-009: a loop whose accumulated output passes SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES fails at the iteration that passes it, before any further iteration runs, so its results cannot grow past the bound in memory or in its stored row',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a batch filing then rendering one note per pass, on a host letting
      // one step keep at most 64 KiB of output
      await startServerWithSchema(noteDeskApp, { env: SMALL_STEP_OUTPUT })
      const batchNotes = async () =>
        (await printedLabels(executeQuery)).filter((label) => label.startsWith('batch note'))

      // WHEN: a batch of two notes of 20,000 characters is rendered
      await request.post('/api/automations/render-batch/webhook', {
        data: { copies: 2, size: 20_000 },
      })

      // THEN: its 40,000 characters of results fit: the batch completed and was logged
      // (the control: the loop is refused only once its results pass the bound)
      expect((await getLatestRunByName(executeQuery, 'render-batch')).status).toBe('completed')
      expect(await batchNotes()).toHaveLength(2)
      expect(await printedLabels(executeQuery)).toContain('batch filed')

      // WHEN: a batch of ten such notes is rendered
      await request.post('/api/automations/render-batch/webhook', {
        data: { copies: 10, size: 20_000 },
      })

      // THEN: the loop failed, naming itself, the bound and the variable
      const run = await getLatestRunByName(executeQuery, 'render-batch')
      expect(run.status).toBe('failed')
      expect(run.error).toContain("'renderNotes'")
      expect(run.error).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')

      // AND: it stopped at the fourth pass, the first whose results pass 64 KiB:
      // no pass after it ran, and the batch was not logged a second time
      expect(await batchNotes()).toHaveLength(2 + 4)
      expect((await printedLabels(executeQuery)).filter((l) => l === 'batch filed')).toHaveLength(1)

      // AND: the loop's stored row holds none of the results past the bound
      expect(await storedOutputLength(executeQuery, run.id, 'renderNotes')).toBeLessThan(65_536)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-LOOP-REPEAT-010: a loop keeps the nested detail of its first 100 iterations or until that detail reaches SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES, whichever comes first, its output saying how many through iterationsRecorded, while every iteration still runs and the run completes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an archive whose every pass renders a note then files it, so each
      // pass's result is the small filing record while its detail holds the note,
      // on a host letting one step keep at most 64 KiB of output
      await startServerWithSchema(noteArchiveApp, { env: SMALL_STEP_OUTPUT })
      const archived = async () =>
        (await printedLabels(executeQuery)).filter((label) => label.startsWith('archived note'))

      // WHEN: two notes of 20,000 characters are archived
      await request.post('/api/automations/archive-notes/webhook', {
        data: { copies: 2, size: 20_000 },
      })

      // THEN: their 40,000 characters of detail fit: both passes are recorded and
      // the output says nothing more (the control: the detail is cut only past the bound)
      const small = await getLatestRunByName(executeQuery, 'archive-notes')
      expect(small.status).toBe('completed')
      expect(await recordedIterations(executeQuery, small.id, 'archiveNotes')).toEqual([0, 1])
      const smallLoop = (await findRunSteps(executeQuery, small.id)).find(
        (step) => step.actionName === 'archiveNotes'
      )
      expect(smallLoop?.output).not.toHaveProperty('iterationsRecorded')

      // WHEN: ten such notes are archived, 200,000 characters of detail in all,
      // while the loop's results stay ten small filing records
      await request.post('/api/automations/archive-notes/webhook', {
        data: { copies: 10, size: 20_000 },
      })

      // THEN: the loop is not failed for it: every pass ran, the run completed
      // and the step after the loop ran
      const run = await getLatestRunByName(executeQuery, 'archive-notes')
      expect(run.status).toBe('completed')
      expect(await archived()).toHaveLength(2 + 10)
      expect(
        (await printedLabels(executeQuery)).filter((l) => l === 'archive closed')
      ).toHaveLength(2)
      const loop = (await findRunSteps(executeQuery, run.id)).find(
        (step) => step.actionName === 'archiveNotes'
      )
      expect(loop?.output).toMatchObject({ count: 10 })

      // AND: its stored detail holds only the first passes that fit under 64 KiB,
      // three of 20,000 characters at most, in order from position 0
      const recorded = await recordedIterations(executeQuery, run.id, 'archiveNotes')
      expect(recorded.length).toBeGreaterThan(0)
      expect(recorded.length).toBeLessThanOrEqual(3)
      expect(recorded).toEqual(Array.from({ length: recorded.length }, (_, i) => i))
      expect(await storedNestedLength(executeQuery, run.id, 'archiveNotes')).toBeLessThanOrEqual(
        65_536
      )

      // AND: the output says how many were kept, the same marker the 100-pass cut uses
      expect(loop?.output).toMatchObject({ iterationsRecorded: recorded.length })

      // WHEN: a loop/each walks ten notes of 20,000 characters
      await request.post('/api/automations/archive-listed-notes/webhook', {
        data: { sizes: Array.from({ length: 10 }, () => 20_000) },
      })

      // THEN: the same cut holds for loop/each: every item ran and the run
      // completed, while its stored detail keeps only the first items that fit
      const listed = await getLatestRunByName(executeQuery, 'archive-listed-notes')
      expect(listed.status).toBe('completed')
      expect(
        (await printedLabels(executeQuery)).filter((l) => l.startsWith('listed note'))
      ).toHaveLength(10)
      const listedRecorded = await recordedIterations(executeQuery, listed.id, 'archiveListed')
      expect(listedRecorded.length).toBeGreaterThan(0)
      expect(listedRecorded.length).toBeLessThanOrEqual(3)
      expect(
        await storedNestedLength(executeQuery, listed.id, 'archiveListed')
      ).toBeLessThanOrEqual(65_536)
      const listedLoop = (await findRunSteps(executeQuery, listed.id)).find(
        (step) => step.actionName === 'archiveListed'
      )
      expect(listedLoop?.output).toMatchObject({
        iterations: 10,
        iterationsRecorded: listedRecorded.length,
      })
    }
  )
})
