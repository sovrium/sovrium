/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { WHAT_EACH_RUN_CARRIES } from '@/domain/models/app/automations/sent-place-words-service'
import { frenchOf, type LossWords } from '@/domain/models/app/edit-operation-loss-words-service'
import { openedLoss, runLoss, sentLoss } from './mcp-config-write-hold-losses'

const both = (loss: LossWords): readonly [string, string] => [loss.what, frenchOf(loss)]

describe('what holds a write back, in English and in French', () => {
  const TO = [{ name: 'compta@cabinet-morel.example' }]

  test('a send names what leaves and where it goes', () => {
    const send = { way: 'email', label: 'Factures', table: 'invoices', fixed: false } as const
    expect(both(sentLoss(send, TO))).toEqual([
      'Factures sent to compta@cabinet-morel.example',
      'Factures, à compta@cabinet-morel.example',
    ])
    expect(both(sentLoss({ ...send, fixed: true }, TO))).toEqual([
      'the same message sent to compta@cabinet-morel.example',
      'le même message, à compta@cabinet-morel.example',
    ])
    expect(
      both(sentLoss({ ...send, way: 'web', fixed: true }, [{ name: 'hooks.example' }]))
    ).toEqual(['the same request sent to hooks.example', 'la même requête, à hooks.example'])
    expect(
      both(
        sentLoss({ ...send, label: WHAT_EACH_RUN_CARRIES.name, table: undefined }, [
          { name: 'the AI agent helper', french: 'l’agent IA helper' },
        ])
      )
    ).toEqual([
      'what each run carries sent to the AI agent helper',
      'ce que porte chaque passage, à l’agent IA helper',
    ])
  })

  test('a run names what it deletes, changes in bulk or shuts out', () => {
    expect(both(runLoss({ does: 'delete', label: 'Factures' }))).toEqual([
      'Factures deleted each time it runs',
      'suppression (Factures) à chaque fois qu’elle tourne',
    ])
    expect(both(runLoss({ does: 'change', label: 'Factures' }))).toEqual([
      'Factures changed in bulk each time it runs',
      'modification en masse (Factures) à chaque fois qu’elle tourne',
    ])
    expect(
      both(runLoss({ does: 'ban', label: 'ban an account', french: 'exclusion d’un compte' }))
    ).toEqual([
      'ban an account each time it runs',
      'exclusion d’un compte à chaque fois qu’elle tourne',
    ])
  })

  test('an opening names the records, the detail, or what anyone could do', () => {
    const opened = { table: 'clients', label: 'clients', action: 'see' } as const
    expect(both(openedLoss(opened))).toEqual(['clients', 'clients'])
    expect(both(openedLoss({ ...opened, field: { name: 'pay', label: 'Salary' } }))).toEqual([
      'Salary of clients',
      'Salary (clients)',
    ])
    expect(both(openedLoss({ ...opened, action: 'delete' }))).toEqual([
      'clients, which anyone could delete',
      'clients, que n’importe qui pourrait supprimer',
    ])
  })
})
