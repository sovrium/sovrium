/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The start's check of every busy-times source's address: the variable each
 * one names must hold an https, http or webcal address, with no user name or
 * password, whose host the outbound guard accepts for a busy-times read
 * (`listedPrivateHostsOnly`: a private or loopback host only when
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists it). A serving boot (a start,
 * the desktop app's server, and each reload) refuses, before any table is
 * migrated, naming the form, the question, the source and the VARIABLE, never
 * its value. Nothing else runs it: `validate`, `types`, `docs`, `schema`, a
 * migration and a static build apply the config-read refusals only, and need
 * no calendar variable set.
 *
 * A host NAME that resolves to a private address cannot be judged here: the
 * guard judges it at each read, which then fails and is logged.
 */

import { Effect } from 'effect'
import { ConfigRejectedError } from '@/domain/errors/config-rejected'
import { SchemaInitializationError } from '@/domain/errors/schema-initialization-error'
import { buildEnvLookup } from '@/domain/models/app/env-reference-service'
import {
  busyAddressRefusal,
  busyEmptyRefusal,
  busyHostReason,
  busyReadAddress,
  busyVariableOf,
  type BusySourceLabel,
} from '@/domain/models/app/forms/form-appointment-busy-service'
import { validateOutboundUrl } from '@/infrastructure/egress/validate-outbound-url'
import type { App } from '@/domain/models/app'

/** Why one source's address refuses the start, if it does. */
const addressRefusal = (
  label: BusySourceLabel,
  url: string,
  lookup: Readonly<Record<string, string>>
): string | undefined => {
  const key = busyVariableOf(url)
  // A url that is not one `$env.NAME` was refused when the config was read.
  if (key === undefined) return undefined
  const value = lookup[key] ?? ''
  if (value.trim() === '') return busyEmptyRefusal(label, key)
  const address = busyReadAddress(value)
  if (!address.ok) return busyAddressRefusal(label, key, address.reason)
  const judged = validateOutboundUrl(address.url, { listedPrivateHostsOnly: true })
  return judged.ok ? undefined : busyAddressRefusal(label, key, busyHostReason(judged.issue.reason))
}

/** The first refusal of the app's busy-times addresses, in the order the forms declare them. */
export const busyTimesStartRefusal = (
  app: Readonly<App>,
  processEnv: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const lookup = buildEnvLookup(app.env, processEnv)
  return (app.forms ?? [])
    .flatMap((form) =>
      form.fields.flatMap((field) =>
        field.kind === 'appointment' && field.busyTimes !== undefined
          ? field.busyTimes.sources.map((source) =>
              addressRefusal(
                { form: form.name, question: field.name, source: source.name },
                source.url,
                lookup
              )
            )
          : []
      )
    )
    .find((refusal) => refusal !== undefined)
}

/**
 * The serving boot's gate: the first refusal of the app's busy-times
 * addresses, as the boot's schema refusal; nothing for a render-and-exit
 * process (`ephemeral`), which reads no calendar.
 */
export const refuseBusyTimesAddressesAtBoot = (
  app: Readonly<App>,
  options: { readonly ephemeral?: boolean } = {},
  processEnv: Readonly<Record<string, string | undefined>> = process.env
): Effect.Effect<void, SchemaInitializationError> => {
  const refusal = options.ephemeral === true ? undefined : busyTimesStartRefusal(app, processEnv)
  return refusal === undefined
    ? Effect.void
    : Effect.fail(
        new SchemaInitializationError({ message: refusal, cause: new ConfigRejectedError(refusal) })
      )
}
