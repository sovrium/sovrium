/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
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
import { WebhookTriggerSchema } from './webhook'

/**
 * Union of all trigger types
 */
export const TriggerSchema = Schema.Union([
  WebhookTriggerSchema,
  CronTriggerSchema,
  RecordTriggerSchema,
  AuthTriggerSchema,
  FormTriggerSchema,
  ManualTriggerSchema,
  AutomationCallTriggerSchema,
  AutomationFailureTriggerSchema,
  CommentTriggerSchema,
  SignatureTriggerSchema,
  ConfigAppliedTriggerSchema,
  EmailTriggerSchema,
  FolderTriggerSchema,
]).pipe(
  Schema.annotate({
    identifier: 'Trigger',
    title: 'Automation Trigger',
    description:
      'Event that starts an automation: webhook, cron, record change, auth event, form submission, manual trigger, automation call, automation failure, comment creation, a signing request event, a newly applied configuration, a received email, or a file arriving in a granted folder of the computer',
  })
)

/** @public */
export type Trigger = Schema.Schema.Type<typeof TriggerSchema>
/** @public */
export type TriggerEncoded = Schema.Codec.Encoded<typeof TriggerSchema>

// Re-export all trigger type schemas
