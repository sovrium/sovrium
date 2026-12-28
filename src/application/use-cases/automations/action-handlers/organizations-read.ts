/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The customer organisations a run serving them all worked in, noted as its
 * steps go. The run belongs to none of them, so its index says which ones it
 * holds something of (`run-named-people-service.ts`), and erasing one finds it.
 * Nothing is noted by the run of one organisation, whose row goes with it, nor
 * in an app serving none.
 */

import { MutableRef } from 'effect'
import { ORGANIZATION_RECORD_KEY } from '@/domain/models/app/auth/organizations-service'
import {
  everyOrganizationSince,
  ORGANIZATION_REF,
} from '@/domain/models/app/automations/run-named-people-service'
import { recordsOf, type ReadRecord } from '@/domain/models/app/automations/step-read-service'
import type { RecordRef } from '@/domain/models/app/automations/run-record-refs-service'

/** The organisations one run has read so far. */
export interface OrganizationsRead {
  /** A step worked in the organisation of this id. */
  readonly note: (id: string) => void
  /** A step read what may be anyone's, and does not say whose. */
  readonly noteEveryone: () => void
  /**
   * A step read across them all. Each record it lists says whose it is; an
   * answer that lists none, a total for one, is a read of everybody.
   */
  readonly noteThoseOf: (output: unknown) => void
  /** Each of them, as the run's index names it. */
  readonly refs: () => readonly RecordRef[]
}

/** What a run starts with: the one whose event handed it what it starts from, and when it began. */
interface StartingFrom {
  readonly handed?: string | undefined
  readonly since?: number
}

export const createOrganizationsRead = ({
  handed,
  since = Date.now(),
}: StartingFrom = {}): OrganizationsRead => {
  const seen = MutableRef.make<ReadonlySet<string>>(new Set(handed === undefined ? [] : [handed]))
  const add = (ids: readonly string[]) =>
    MutableRef.update(seen, (known) =>
      ids.every((id) => known.has(id)) ? known : new Set([...known, ...ids])
    )
  const everyone = everyOrganizationSince(since)
  const idOf = (record: ReadRecord): string => {
    const id = record[ORGANIZATION_RECORD_KEY]
    return typeof id === 'string' && id !== '' ? id : everyone
  }
  return {
    note: (id) => void add([id]),
    noteEveryone: () => void add([everyone]),
    noteThoseOf: (output) => void add(recordsOf(output)?.map(idOf) ?? [everyone]),
    refs: () => [...MutableRef.get(seen)].map((record) => ({ table: ORGANIZATION_REF, record })),
  }
}
