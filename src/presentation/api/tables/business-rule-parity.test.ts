/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A table's business rules must give ONE answer, whichever door a write comes
 * through.
 *
 * Every write road converges on the one gate (`authorizeBusinessRules`); what
 * can still drift is how each transport answers its refusal. Each row of the
 * table below is one rule, one stored row and one change; the gate's refusal is
 * then answered by the records API (`toErrorResponse`, through the envelope's
 * own contract, which strips any key it does not declare), by the MCP write
 * tools (`sanitizedToolFailure`) and by an automation step
 * (`writeFailureOutcome` for a create, `failureFromError` for an update or a
 * delete). All three must name the same rule and say the same sentence — the
 * app author's own — and an automation must not retry it.
 *
 * A write the rules admit is admitted on every door alike: there is no
 * transport answer to compare, only the gate's pass.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { Hono } from 'hono'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { failureFromError } from '@/application/use-cases/automations/action-handlers/record/filters'
import { writeFailureOutcome } from '@/application/use-cases/automations/action-handlers/record/write-failure'
import {
  authorizeBusinessRules,
  type RuleWrite,
} from '@/application/use-cases/tables/permissions/business-rule-gate'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { sanitizedToolFailure } from '@/presentation/api/mcp/tool-call-helpers'
import { toErrorResponse } from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { BusinessRule } from '@/domain/models/app/tables/rules'

type Row = Readonly<Record<string, unknown>>

const RULES = [
  {
    name: 'invoice-frozen',
    kind: 'lock',
    when: { field: 'status', operator: 'eq', value: 'validated' },
    fields: ['number', 'amount'],
    message: 'A validated invoice keeps its number and amount.',
    exemptRoles: ['accountant'],
  },
  {
    name: 'invoice-kept',
    kind: 'lock',
    when: { field: 'status', operator: 'eq', value: 'paid' },
    blocks: ['delete'],
    message: 'A paid invoice is kept.',
  },
  {
    name: 'invoice-flow',
    kind: 'transition',
    field: 'status',
    initial: ['draft'],
    allow: [
      { from: 'draft', to: ['validated'] },
      { from: 'validated', to: ['paid'] },
    ],
    message: 'An invoice moves from draft to validated to paid.',
  },
  {
    name: 'needs-customer',
    kind: 'validate',
    require: { field: 'customer', operator: 'in', value: ['Acme', 'Globex'] },
    message: 'An invoice is made out to a known customer.',
  },
] as const satisfies readonly BusinessRule[]

const app = {
  name: 'billing',
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'decimal' },
        { id: 3, name: 'customer', type: 'single-line-text' },
        { id: 4, name: 'status', type: 'single-select', options: ['draft', 'validated', 'paid'] },
      ],
      rules: RULES,
    },
  ],
} as unknown as App

const draft: Row = { number: 'F-1', amount: '10.00', customer: 'Acme', status: 'draft' }
const validated: Row = { ...draft, status: 'validated' }
const paid: Row = { ...draft, status: 'paid' }

interface Case {
  readonly name: string
  readonly write: RuleWrite
  readonly role?: string
  /** The rule that refuses the write, with its field; absent when the write is admitted. */
  readonly refusedBy?: {
    readonly rule: string
    readonly field?: string
    /** Every rule broken, in declaration order, when more than the first. */
    readonly every?: readonly string[]
  }
}

const CASES: readonly Case[] = [
  {
    name: 'a changed locked field',
    write: { op: 'update', existing: validated, change: { amount: '99.00' } },
    refusedBy: { rule: 'invoice-frozen', field: 'amount' },
  },
  {
    name: 'a locked field re-sent unchanged',
    write: { op: 'update', existing: validated, change: { amount: '10.00' } },
  },
  {
    name: 'a locked field changed by an exempt role',
    write: { op: 'update', existing: validated, change: { amount: '99.00' } },
    role: 'accountant',
  },
  {
    name: 'a move the transition does not allow',
    write: { op: 'update', existing: draft, change: { status: 'paid' } },
    refusedBy: { rule: 'invoice-flow', field: 'status' },
  },
  {
    name: 'a move the transition allows',
    write: { op: 'update', existing: draft, change: { status: 'validated' } },
  },
  {
    name: 'a create that breaks a validate rule',
    write: { op: 'create', existing: {}, change: { number: 'F-2', status: 'draft' } },
    refusedBy: { rule: 'needs-customer', field: 'customer' },
  },
  {
    name: 'a create that starts outside the transition',
    write: { op: 'create', existing: {}, change: { customer: 'Acme', status: 'validated' } },
    refusedBy: { rule: 'invoice-flow', field: 'status' },
  },
  {
    name: 'a create that breaks two rules at once',
    write: { op: 'create', existing: {}, change: { number: 'F-3', status: 'paid' } },
    refusedBy: { rule: 'invoice-flow', field: 'status', every: ['invoice-flow', 'needs-customer'] },
  },
  {
    name: 'the delete of a kept record',
    write: { op: 'delete', existing: paid, change: {} },
    refusedBy: { rule: 'invoice-kept' },
  },
  {
    name: 'the delete of a draft',
    write: { op: 'delete', existing: draft, change: {} },
  },
]

/** The gate's verdict on one write: the refusal it fails with, or `undefined` when it admits it. */
const gateRefusal = async (c: Case): Promise<unknown> => {
  const exit = await Effect.runPromiseExit(
    authorizeBusinessRules({
      app,
      tableName: 'invoices',
      userId: 'u1',
      ...(c.role === undefined ? {} : { userRole: c.role }),
      writes: [c.write],
    }).pipe(
      // No rule here reads another record, so the gate never reaches storage.
      Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )
  if (Exit.isSuccess(exit)) return undefined
  const failure = exit.cause.reasons.find((reason) => reason._tag === 'Fail')
  return failure?._tag === 'Fail' ? failure.error : exit.cause
}

/** The records API's answer: the wire envelope, after its own contract. */
const restAnswer = async (failure: unknown) => {
  const server = new Hono().get('/', (c) => toErrorResponse(c, failure))
  const response = await server.request('/')
  const body = (await response.json()) as Readonly<Record<string, unknown>>
  return { status: response.status, body }
}

/** The MCP write tools' answer: the JSON-RPC error they throw. */
const mcpAnswer = (failure: unknown) => {
  try {
    return sanitizedToolFailure(failure)
  } catch (error) {
    return error as { readonly code: number; readonly message: string; readonly data?: unknown }
  }
}

/** The rule ids an answer's `errors` list names, in order. */
const rulesOf = (errors: unknown): readonly unknown[] =>
  (errors as readonly { readonly rule?: unknown }[]).map((entry) => entry.rule)

describe('business rules: one answer per (row, change) on every door', () => {
  for (const c of CASES) {
    test(c.name, async () => {
      const failure = await gateRefusal(c)
      if (c.refusedBy === undefined) {
        expect(failure).toBeUndefined()
        return
      }
      const { rule, field } = c.refusedBy
      const message = RULES.find((candidate) => candidate.name === rule)?.message
      expect(message).toBeDefined()

      const rest = await restAnswer(failure)
      expect(rest.status).toBe(400)
      expect(rest.body).toMatchObject({ code: 'VALIDATION_ERROR', message, rule })
      expect(rest.body['field']).toBe(field)

      const mcp = mcpAnswer(failure)
      expect(mcp.code).toBe(-32_602)
      expect(mcp.message).toBe(message as string)
      expect(mcp.data).toMatchObject({ rule })
      expect((mcp.data as { readonly field?: unknown }).field).toBe(field)
      // Every rule broken, in the same order, on both doors that list them.
      expect(rulesOf((mcp.data as { readonly errors?: unknown }).errors)).toEqual(
        rulesOf(rest.body['errors'])
      )
      expect(rulesOf(rest.body['errors'])).toEqual(c.refusedBy.every ?? [rule])

      const automation =
        c.write.op === 'create'
          ? writeFailureOutcome(failure, c.write.change)
          : failureFromError(failure, c.write.change)
      expect(automation).toMatchObject({ status: 'failure', error: message, retryable: false })
    })
  }
})
