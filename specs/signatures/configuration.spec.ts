/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for declaring signing flows (`signatures`)
 *
 * Source: docs/user-stories/as-developer/signatures/configuration.md
 * User Story: US-SIGNATURES-CONFIGURATION
 *
 * What `sovrium validate` accepts and refuses in a signing flow: the evidence
 * retention it requires, the duration grammar with its year unit, and every
 * name a flow resolves against the rest of the app (table, fields, signing
 * page, connection, the steps and triggers that name a flow, the forms bound
 * to one). No server boots here: every criterion is a decode.
 */

test.use({ serverMode: 'inprocess' })

/** An HR app whose contracts table carries every field a two-signer flow needs. */
const hrApp = (signatures: readonly object[], extra: Record<string, unknown> = {}) => ({
  name: 'hr-contracts',
  tables: [
    {
      id: 1,
      name: 'contracts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'employee_name', type: 'single-line-text' },
        { id: 3, name: 'employee_email', type: 'email' },
        { id: 4, name: 'employee_phone', type: 'phone-number' },
        { id: 5, name: 'manager_email', type: 'email' },
        { id: 13, name: 'manager_phone', type: 'phone-number' },
        { id: 6, name: 'draft_pdf', type: 'single-attachment' },
        { id: 7, name: 'employee_signature', type: 'signature' },
        { id: 8, name: 'manager_signature', type: 'signature' },
        { id: 9, name: 'signed_pdf', type: 'single-attachment' },
        { id: 10, name: 'proof_pdf', type: 'single-attachment' },
        { id: 11, name: 'signing_status', type: 'single-line-text' },
        {
          id: 12,
          name: 'stage',
          type: 'single-select',
          options: ['sent', 'in-progress', 'sealing', 'completed', 'declined', 'cancelled'],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'contract_signing',
      path: '/sign/:token',
      components: [{ type: 'text', element: 'h1', content: 'Sign your contract' }],
    },
    {
      name: 'contracts_list',
      path: '/contracts',
      components: [{ type: 'text', element: 'h1', content: 'Contracts' }],
    },
  ],
  connections: [
    {
      name: 'twilio-main',
      type: 'basic',
      props: { username: '$env.TWILIO_ACCOUNT_SID', password: '$env.TWILIO_AUTH_TOKEN' },
    },
  ],
  env: [
    { key: 'TWILIO_ACCOUNT_SID', required: false },
    { key: 'TWILIO_AUTH_TOKEN', required: false },
  ],
  signatures,
  ...extra,
})

/** An employment contract signed by the employee, then her manager. */
const employmentContract = {
  name: 'employment_contract',
  table: 'contracts',
  document: { field: 'draft_pdf' },
  statement: 'I have read and accept $record.title.',
  order: 'sequential',
  expires: '30d',
  reminders: { every: '3d', max: 4 },
  surface: { page: 'contract_signing', fields: ['title'] },
  signers: [
    {
      name: 'employee',
      email: '$record.employee_email',
      phone: '$record.employee_phone',
      displayName: '$record.employee_name',
      field: 'employee_signature',
      placement: { pdfField: 'employee_sig' },
    },
    {
      name: 'manager',
      email: '$record.manager_email',
      phone: '$record.manager_phone',
      field: 'manager_signature',
      placement: { page: 'last', at: { x: 320, y: 640 }, width: 180 },
    },
  ],
  output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf', status: 'signing_status' },
  evidence: { keep: '6y', basis: 'legal-obligation' },
}

/** The contract flow with some keys replaced. */
const contractWith = (patch: Record<string, unknown>) => ({ ...employmentContract, ...patch })

/** `sovrium validate` refuses the app, naming why. */
const expectValidateRefusal = async (app: object, reason: RegExp) => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
    expect(exitCode).not.toBe(0)
    expect(`${stdout}\n${stderr}`).toMatch(reason)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** `sovrium validate` accepts the app. */
const expectValidateAccepts = async (app: object) => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
    expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** An onboarding form whose signature field carries `bind`. */
const onboardingForm = (bind: Record<string, string>) => ({
  forms: [
    {
      id: 1,
      name: 'onboarding',
      title: 'Onboarding',
      submitTo: { table: 'contracts', storeSubmission: true },
      fields: [
        {
          kind: 'signature',
          name: 'agreement',
          label: 'Sign the onboarding charter',
          statement: 'I have read the onboarding charter.',
          bind,
        },
      ],
    },
  ],
})
/** The HR app with a `charter_signature` column no flow owns. */
const withCharterColumn = (extra: Record<string, unknown>) => {
  const app = hrApp([employmentContract], extra)
  const contracts = app.tables[0]!
  return {
    ...app,
    tables: [
      {
        ...contracts,
        fields: [...contracts.fields, { id: 14, name: 'charter_signature', type: 'signature' }],
      },
    ],
  }
}

test.describe('US-SIGNATURES-CONFIGURATION: Declare a signing flow', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-CONFIG-001: a two-signer flow whose every name resolves is a valid configuration',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: an HR app declaring a sequential two-signer contract flow with verification
      const app = hrApp([
        contractWith({ verify: { email: true, sms: { connection: 'twilio-main' } } }),
      ])

      // WHEN: the configuration is validated
      // THEN: it is accepted
      await expectValidateAccepts(app)
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-002: a flow without evidence retention is refused, naming evidence',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: the contract flow with no evidence block
      const { evidence: _evidence, ...withoutEvidence } = employmentContract

      // WHEN: the configuration is validated
      // THEN: it is refused at the evidence key, since retention has no default
      await expectValidateRefusal(hrApp([withoutEvidence]), /evidence/)

      // WHEN: the basis is not one of the four listed reasons
      // THEN: it is refused too
      await expectValidateRefusal(
        hrApp([contractWith({ evidence: { keep: '6y', basis: 'consent' } })]),
        /basis/
      )
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-003: retention is written in years, and a duration in an unknown unit is refused',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: evidence kept for ten years, a link valid one week
      const tenYears = contractWith({
        expires: '7d',
        evidence: { keep: '10y', basis: 'legal-claims' },
      })

      // WHEN: the configuration is validated
      // THEN: the year unit is accepted
      await expectValidateAccepts(hrApp([tenYears]))

      // WHEN: retention is written in weeks, a unit the grammar does not have
      // THEN: it is refused, listing the units that exist
      await expectValidateRefusal(
        hrApp([contractWith({ evidence: { keep: '300w', basis: 'contract' } })]),
        /ms, s, m, h, d or y/
      )

      // WHEN: retention is shorter than the link stays valid
      // THEN: it is refused, naming both durations
      await expectValidateRefusal(
        hrApp([contractWith({ expires: '30d', evidence: { keep: '7d', basis: 'contract' } })]),
        /evidence\.keep \(7d\) must be longer than expires \(30d\)/
      )
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-004: the document must be a single attachment and each signer field a signature field',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: a flow reading its document from a text field
      // WHEN: the configuration is validated
      // THEN: it is refused, naming the field and its type
      await expectValidateRefusal(
        hrApp([contractWith({ document: { field: 'title' } })]),
        /document\.field "title" must be a single-attachment field/
      )

      // GIVEN: a signer storing her signature in an email field
      const signers = [{ ...employmentContract.signers[0], field: 'employee_email' }]

      // WHEN: the configuration is validated
      // THEN: it is refused, naming the signer
      await expectValidateRefusal(
        hrApp([contractWith({ signers })]),
        /signer employee field "employee_email" must be a signature field/
      )
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-005: a select status field must list every request status, and no field serves two purposes',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: a status written into a select that lacks the expired option
      const output = { ...employmentContract.output, status: 'stage' }

      // WHEN: the configuration is validated
      // THEN: it is refused, naming the missing option
      await expectValidateRefusal(
        hrApp([contractWith({ output })]),
        /output\.status "stage" lacks the option\(s\) expired/
      )

      // GIVEN: the proof file written over the signed document
      const clash = { ...employmentContract.output, proofFile: 'signed_pdf' }

      // WHEN: the configuration is validated
      // THEN: it is refused, naming the field used twice
      await expectValidateRefusal(
        hrApp([contractWith({ output: clash })]),
        /field "signed_pdf" is used for two purposes/
      )
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-006: the signing page must be a declared page whose path carries :token',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: a flow whose surface names no declared page
      // WHEN: the configuration is validated
      // THEN: it is refused, naming the page
      await expectValidateRefusal(
        hrApp([contractWith({ surface: { page: 'signing_room' } })]),
        /surface\.page "signing_room" is not a declared page/
      )

      // GIVEN: a flow whose surface is a page without a :token segment
      // WHEN: the configuration is validated
      // THEN: it is refused, saying what the path lacks
      await expectValidateRefusal(
        hrApp([contractWith({ surface: { page: 'contracts_list' } })]),
        /page "contracts_list" must have a :token segment/
      )
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-007: text-message verification names a declared connection and needs a phone for every signer',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: verification through a connection the app does not declare
      // WHEN: the configuration is validated
      // THEN: it is refused, naming the connection
      await expectValidateRefusal(
        hrApp([contractWith({ verify: { sms: { connection: 'vonage' } } })]),
        /verify\.sms\.connection "vonage" is not a declared connection/
      )

      // GIVEN: text-message verification where the manager has no phone
      const [employee] = employmentContract.signers
      const managerWithoutPhoneSigner = {
        name: 'manager',
        email: '$record.manager_email',
        field: 'manager_signature',
      }
      const managerWithoutPhone = contractWith({
        verify: { email: true, sms: { connection: 'twilio-main' } },
        signers: [employee, managerWithoutPhoneSigner],
      })

      // WHEN: the configuration is validated
      // THEN: it is refused, naming the signer
      await expectValidateRefusal(
        hrApp([managerWithoutPhone]),
        /signer "manager" has no phone, and verify\.sms needs one/
      )

      // GIVEN: a verify block with no channel
      // WHEN: the configuration is validated
      // THEN: it is refused
      await expectValidateRefusal(
        hrApp([contractWith({ verify: { email: false } })]),
        /verify declares no channel/
      )
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-008: a $record reference in the statement or a contact value must name a field of the table',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: a statement quoting a salary the contracts table does not have
      // WHEN: the configuration is validated
      // THEN: it is refused, naming the reference
      await expectValidateRefusal(
        hrApp([contractWith({ statement: 'I accept a salary of $record.salary.' })]),
        /\$record\.salary is not a field of table "contracts"/
      )

      // GIVEN: two flows storing a signature in the same field
      const renewal = { ...employmentContract, name: 'contract_renewal' }

      // WHEN: the configuration is validated
      // THEN: it is refused, since both flows would write it
      await expectValidateRefusal(
        hrApp([employmentContract, renewal]),
        /contracts\.employee_signature is already a signer field of another flow/
      )
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-009: a signature step or trigger must name a declared flow, nested steps included',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: an automation sending the contract flow, and one waiting on its completion
      const automations = [
        {
          name: 'send-contract',
          trigger: { type: 'record', table: 'contracts', events: ['create'] },
          actions: [
            {
              name: 'send',
              type: 'signature',
              operator: 'send',
              props: { flow: 'employment_contract' },
            },
          ],
        },
        {
          name: 'contract-signed',
          trigger: { type: 'signature', flow: 'employment_contract', event: 'completed' },
          actions: [
            {
              name: 'withdraw_others',
              type: 'signature',
              operator: 'cancel',
              props: { flow: 'employment_contract', reason: 'Signed elsewhere' },
            },
          ],
        },
      ]

      // WHEN: the configuration is validated
      // THEN: it is accepted
      await expectValidateAccepts(hrApp([employmentContract], { automations }))

      // GIVEN: a send step, inside a branch, naming a flow nobody declared
      const nested = [
        {
          name: 'send-nda',
          trigger: { type: 'record', table: 'contracts', events: ['create'] },
          actions: [
            {
              name: 'route',
              type: 'path',
              operator: 'branch',
              props: {
                paths: [
                  {
                    name: 'new_hire',
                    condition: {
                      logic: 'and',
                      conditions: [{ field: '{{trigger.record.title}}', operator: 'isNotEmpty' }],
                    },
                    actions: [
                      { name: 'send', type: 'signature', operator: 'send', props: { flow: 'nda' } },
                    ],
                  },
                  {
                    name: 'untitled',
                    actions: [
                      {
                        name: 'note',
                        type: 'state',
                        operator: 'set',
                        props: { key: 'untitled-contract', value: 'skipped' },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ]

      // WHEN: the configuration is validated
      // THEN: it is refused, naming the automation and the flow
      await expectValidateRefusal(
        hrApp([employmentContract], { automations: nested }),
        /automation "send-nda": its signature\/send step names signing flow "nda"/
      )

      // GIVEN: a trigger on a flow nobody declared
      const orphanTrigger = [
        {
          name: 'nda-signed',
          trigger: { type: 'signature', flow: 'nda', event: 'signed' },
          actions: [
            {
              name: 'log',
              type: 'state',
              operator: 'set',
              props: { key: 'last-nda', value: 'signed' },
            },
          ],
        },
      ]

      // WHEN: the configuration is validated
      // THEN: it is refused
      await expectValidateRefusal(
        hrApp([employmentContract], { automations: orphanTrigger }),
        /its signature trigger names signing flow "nda"/
      )
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-010: a form signature field binds to a free signature column or to a declared signer',
    { tag: ['@spec', '@domain:signatures'] },
    async () => {
      // GIVEN: an onboarding form whose signature field binds a column no flow owns, or a signer
      // WHEN: the configuration is validated
      // THEN: a free column and a declared signer are both accepted
      await expectValidateAccepts(
        withCharterColumn(onboardingForm({ column: 'charter_signature' }))
      )
      await expectValidateAccepts(
        withCharterColumn(onboardingForm({ flow: 'employment_contract', signer: 'employee' }))
      )

      // WHEN: the field binds a column the contract flow owns
      // THEN: it is refused, pointing at the flow
      await expectValidateRefusal(
        withCharterColumn(onboardingForm({ column: 'employee_signature' })),
        /is signed through flow "employment_contract"; bind the flow instead/
      )

      // WHEN: the field binds a signer the flow does not have
      // THEN: it is refused, naming the signer
      await expectValidateRefusal(
        withCharterColumn(onboardingForm({ flow: 'employment_contract', signer: 'ceo' })),
        /bind\.signer "ceo" is not a signer of flow "employment_contract"/
      )
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-011: the server refuses to start when a verifying flow has no code secret, or a seal key lacks its chain',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a contract flow verifying signers by email
      const app = hrApp([contractWith({ verify: { email: true } })])

      // WHEN: the server starts with no SIGNATURE_OTP_SECRET
      // THEN: it refuses, naming the variable and the flow
      await expect(
        startServerWithSchema(app as unknown as AppEncoded, {
          mode: 'spawn',
          env: { SIGNATURE_OTP_SECRET: '' },
        })
      ).rejects.toThrow(/SIGNATURE_OTP_SECRET.*employment_contract/s)

      // WHEN: the server starts with a seal key but no certificate chain
      // THEN: it refuses, naming both variables
      await expect(
        startServerWithSchema(hrApp([employmentContract]) as unknown as AppEncoded, {
          mode: 'spawn',
          env: {
            SIGNATURE_SEAL_KEY:
              '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMG\n-----END PRIVATE KEY-----',
          },
        })
      ).rejects.toThrow(/SIGNATURE_SEAL_KEY and SIGNATURE_SEAL_CERT_CHAIN/)

      // WHEN: the same verifying flow starts with a secret
      // THEN: it starts
      await startServerWithSchema(app as unknown as AppEncoded, {
        mode: 'spawn',
        env: { SIGNATURE_OTP_SECRET: 'a-signing-code-secret-of-forty-characters' },
      })
    }
  )

  test(
    'APP-SIGNATURES-CONFIG-012: the missing code secret refusal names a command whose output the server accepts',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a contract flow verifying signers by email, and no SIGNATURE_OTP_SECRET
      const app = hrApp([contractWith({ verify: { email: true } })]) as unknown as AppEncoded

      // WHEN: the server starts
      // THEN: it refuses, and names the exact command that prints the secret
      const refusal = await startServerWithSchema(app, {
        mode: 'spawn',
        env: { SIGNATURE_OTP_SECRET: '' },
      }).then(
        () => '',
        (error: unknown) => String(error)
      )
      expect(refusal).toMatch(/SIGNATURE_OTP_SECRET/)
      expect(refusal).toContain('sovrium secret generate signatures')

      // WHEN: the operator runs that command, as the refusal words it
      const generated = await captureCliCommand('secret', ['generate', 'signatures'])
      expect(generated.exitCode).toBe(0)
      const line = generated.stdout.match(/^SIGNATURE_OTP_SECRET=(\S+)$/m)
      expect(line, 'the command prints a SIGNATURE_OTP_SECRET line').not.toBeNull()

      // THEN: the server starts with the value it printed
      await startServerWithSchema(app, {
        mode: 'spawn',
        env: { SIGNATURE_OTP_SECRET: line![1]! },
      })
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-CONFIG-REGRESSION: an HR team declares its contract signing flow',
    { tag: ['@regression', '@domain:signatures'] },
    async ({ startServerWithSchema }) => {
      await test.step('APP-SIGNATURES-CONFIG-001: a complete two-signer flow validates', async () => {
        await expectValidateAccepts(
          hrApp([contractWith({ verify: { email: true, sms: { connection: 'twilio-main' } } })])
        )
      })

      await test.step('APP-SIGNATURES-CONFIG-002: evidence retention is required', async () => {
        const { evidence: _evidence, ...withoutEvidence } = employmentContract
        await expectValidateRefusal(hrApp([withoutEvidence]), /evidence/)
      })

      await test.step('APP-SIGNATURES-CONFIG-003: years are a unit, weeks are not', async () => {
        await expectValidateAccepts(
          hrApp([contractWith({ expires: '7d', evidence: { keep: '10y', basis: 'legal-claims' } })])
        )
        await expectValidateRefusal(
          hrApp([contractWith({ evidence: { keep: '300w', basis: 'contract' } })]),
          /ms, s, m, h, d or y/
        )
      })

      await test.step('APP-SIGNATURES-CONFIG-004: document and signer field types', async () => {
        await expectValidateRefusal(
          hrApp([contractWith({ document: { field: 'title' } })]),
          /must be a single-attachment field/
        )
      })

      await test.step('APP-SIGNATURES-CONFIG-005: a select status lists every status', async () => {
        await expectValidateRefusal(
          hrApp([contractWith({ output: { ...employmentContract.output, status: 'stage' } })]),
          /lacks the option\(s\) expired/
        )
      })

      await test.step('APP-SIGNATURES-CONFIG-006: the signing page carries :token', async () => {
        await expectValidateRefusal(
          hrApp([contractWith({ surface: { page: 'contracts_list' } })]),
          /must have a :token segment/
        )
      })

      await test.step('APP-SIGNATURES-CONFIG-007: text-message verification resolves', async () => {
        await expectValidateRefusal(
          hrApp([contractWith({ verify: { sms: { connection: 'vonage' } } })]),
          /is not a declared connection/
        )
      })

      await test.step('APP-SIGNATURES-CONFIG-008: $record references resolve', async () => {
        await expectValidateRefusal(
          hrApp([contractWith({ statement: 'I accept a salary of $record.salary.' })]),
          /\$record\.salary is not a field/
        )
      })

      await test.step('APP-SIGNATURES-CONFIG-009: steps and triggers name a declared flow', async () => {
        await expectValidateRefusal(
          hrApp([employmentContract], {
            automations: [
              {
                name: 'nda-signed',
                trigger: { type: 'signature', flow: 'nda', event: 'signed' },
                actions: [
                  {
                    name: 'log',
                    type: 'state',
                    operator: 'set',
                    props: { key: 'last-nda', value: 'signed' },
                  },
                ],
              },
            ],
          }),
          /signing flow "nda"/
        )
      })

      await test.step('APP-SIGNATURES-CONFIG-010: a form binds a declared signer only', async () => {
        await expectValidateRefusal(
          hrApp([employmentContract], {
            forms: [
              {
                id: 1,
                name: 'onboarding',
                title: 'Onboarding',
                submitTo: { table: 'contracts', storeSubmission: true },
                fields: [
                  {
                    kind: 'signature',
                    name: 'agreement',
                    bind: { flow: 'employment_contract', signer: 'ceo' },
                  },
                ],
              },
            ],
          }),
          /bind\.signer "ceo"/
        )
      })

      const verifyingApp = hrApp([
        contractWith({ verify: { email: true } }),
      ]) as unknown as AppEncoded

      await test.step('APP-SIGNATURES-CONFIG-011: a verifying flow needs a code secret to start', async () => {
        // The refusal is a spawned server's; the next step reuses its message
        await expect(
          startServerWithSchema(verifyingApp, {
            mode: 'spawn',
            env: { SIGNATURE_OTP_SECRET: '' },
          })
        ).rejects.toThrow(/SIGNATURE_OTP_SECRET.*employment_contract/s)
      })

      await test.step('APP-SIGNATURES-CONFIG-012: the refusal names a command whose output boots the server', async () => {
        await expect(
          startServerWithSchema(verifyingApp, {
            mode: 'spawn',
            env: { SIGNATURE_OTP_SECRET: '' },
          })
        ).rejects.toThrow(/sovrium secret generate signatures/)
        const generated = await captureCliCommand('secret', ['generate', 'signatures'])
        const line = generated.stdout.match(/^SIGNATURE_OTP_SECRET=(\S+)$/m)
        expect(line).not.toBeNull()
        await startServerWithSchema(verifyingApp, {
          mode: 'spawn',
          env: { SIGNATURE_OTP_SECRET: line![1]! },
        })
      })
    }
  )
})
