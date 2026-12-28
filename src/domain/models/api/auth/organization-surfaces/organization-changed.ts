/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { errorResponseSchema } from '../../error'

/**
 * The 409 of a write sent from a page drawn in another customer organisation
 * than the one its reader works in now. Nothing ran. The two organisations are
 * what a program reads; `band` is what the page shows above a form, its words
 * filled in and in the language the page was shown in, so that no page carries
 * them before it needs them; `message` is the sentence of a change that is not
 * a form.
 */

const named = (description: string) =>
  Schema.NullOr(
    Schema.Struct({
      id: Schema.String.annotate({ description: 'Id of the organisation' }),
      name: Schema.String.annotate({ description: 'Its display name' }),
    })
  ).annotate({ description })

const label = (description: string) =>
  optionalField(Schema.String.annotate({ description }).check(Schema.isMinLength(1)))

const bandSchema = Schema.Struct({
  title: Schema.String.annotate({
    description: 'Where she works now, or that she works in no organisation',
  }),
  body: Schema.String.annotate({
    description: 'That nothing was saved and what she typed is still there',
  }),
  back: label('The button that goes back to `drawnIn`; left out when that is null'),
  again: label('The button that starts again in `organization`; left out when that is null'),
  choose: optionalField(
    Schema.Struct({
      label: Schema.String.annotate({ description: 'The words of the link' }),
      address: Schema.String.annotate({
        description:
          'The page where she chooses, with the way back to this one in `callbackURL` when it is known',
      }),
    }).annotate({ description: 'The link to choose one; only when `organization` is null' })
  ),
}).annotate({ description: 'What the page shows above a form, ready to be drawn' })

export const organizationChangedResponseSchema = Schema.Struct({
  ...errorResponseSchema.fields,
  error: Schema.Literal('organization_changed').annotate({
    description: 'The word a page reads to show the way back',
  }),
  organization: named('The one she works in now; null when she works in none'),
  drawnIn: named(
    'The one the page was drawn in, when she still belongs to it and it is open; else null, and there is no way back'
  ),
  band: bandSchema,
}).annotate({ identifier: 'OrganizationChanged' })
