/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { FileNamingTable } from '@/domain/models/app/tables/file-naming-columns-service'

/**
 * What tells a file of hers from a customer's: a record of `tables` naming it
 * in any organisation but `organizations`, those she belongs to now.
 */
export interface FilesLeftBehind {
  readonly organizations: readonly string[]
  readonly tables: readonly FileNamingTable[]
}

/**
 * The caller's rows in the engine's own tables, read for the export: her
 * organisation membership, her groups, the invitations she sent or that were
 * addressed to her address, the OAuth clients she registered, the record
 * changes she made, the comment threads she read, the files she uploaded, the
 * comments she wrote and the access grants she holds. Only the columns the
 * export shows are selected: never a token, a client secret, an inviter, a
 * grantor, another member or a value a change wrote. Timestamps are `Date`s.
 */
export interface AccountEngineRows {
  readonly membership: { readonly role: string; readonly joinedAt: Date } | undefined
  readonly groups: readonly { readonly name: string; readonly joinedAt: Date | null }[]
  /** `email` is the invited address for an invitation she sent, `undefined` for one to her. */
  readonly invitations: readonly {
    readonly sent: boolean
    readonly email: string
    readonly role: string
    readonly status: string
    readonly sentAt: Date
    readonly expiresAt: Date | null
  }[]
  /** `redirectUris` as stored: a JSON array, a list, or comma-separated text. */
  readonly oauthClients: readonly {
    readonly name: string | null
    readonly redirectUris: unknown
    readonly registeredAt: Date
  }[]
  /** The names of the fields each change wrote, read from its stored change; never a value. */
  readonly activity: readonly {
    readonly action: string
    readonly tableName: string
    readonly recordId: string
    readonly changedFields: readonly string[]
    readonly at: Date
  }[]
  readonly commentReads: readonly {
    readonly tableId: string
    readonly recordId: string
    readonly readAt: Date
  }[]
  readonly files: readonly {
    readonly bucket: string | null
    readonly name: string
    readonly type: string
    readonly size: number
    readonly uploadedAt: Date
  }[]
  readonly comments: readonly {
    readonly tableId: string
    readonly recordId: string
    readonly text: string
    readonly writtenAt: Date
    readonly updatedAt: Date
    /** The files she attached to it, in the order attached: never their bytes or key. */
    readonly attachments: readonly {
      readonly name: string
      readonly type: string
      readonly size: number
    }[]
  }[]
  readonly grants: readonly {
    readonly table: string
    readonly recordIds: readonly string[]
    readonly role: string
    readonly grantedAt: Date
  }[]
}
