/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AuthTriggerSchema } from './auth'
import { AutomationCallTriggerSchema } from './automation-call'
import { AutomationFailureTriggerSchema } from './automation-failure'
import { CommentTriggerSchema } from './comment'
import { ConfigAppliedTriggerSchema } from './config-applied'
import { CronTriggerSchema } from './cron'
import { EmailTriggerSchema } from './email'
import { FolderTriggerSchema } from './folder'
import { FormTriggerSchema } from './form'
import { ManualTriggerSchema } from './manual'
import { RecordTriggerSchema } from './record'
import { SignatureTriggerSchema } from './signature'
import { TriggerSchema } from './trigger'
import { WebhookTriggerSchema } from './webhook'

describe('TriggerSchema', () => {
  test('should union exactly the declared trigger kinds, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = TriggerSchema.ast

    // WHEN / THEN: each arm is the trigger schema it was composed from — a
    // dropped or reordered kind changes what starts an automation and what
    // the published JSON Schema advertises
    expect(arms).toHaveLength(13)
    expect(arms[0]).toBe(WebhookTriggerSchema.ast)
    expect(arms[1]).toBe(CronTriggerSchema.ast)
    expect(arms[2]).toBe(RecordTriggerSchema.ast)
    expect(arms[3]).toBe(AuthTriggerSchema.ast)
    expect(arms[4]).toBe(FormTriggerSchema.ast)
    expect(arms[5]).toBe(ManualTriggerSchema.ast)
    expect(arms[6]).toBe(AutomationCallTriggerSchema.ast)
    expect(arms[7]).toBe(AutomationFailureTriggerSchema.ast)
    expect(arms[8]).toBe(CommentTriggerSchema.ast)
    expect(arms[9]).toBe(SignatureTriggerSchema.ast)
    expect(arms[10]).toBe(ConfigAppliedTriggerSchema.ast)
    expect(arms[11]).toBe(EmailTriggerSchema.ast)
    expect(arms[12]).toBe(FolderTriggerSchema.ast)
  })

  test('should keep the `Trigger` identifier the published schema keys on', () => {
    // GIVEN: Effect keys JSON Schema `$defs` by `identifier`
    // WHEN / THEN: the union publishes under its own name
    expect(TriggerSchema.ast.annotations?.['identifier']).toBe('Trigger')
  })
})
