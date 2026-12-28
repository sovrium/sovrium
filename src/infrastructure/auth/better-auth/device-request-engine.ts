/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { createAuthInstance } from './auth'
import type { LoopbackDeviceCode } from './plugins/device-loopback'
import type { DeviceRequestEngine } from '@/application/ports/contracts/device-request-engine'
import type { AuthContext } from '@better-auth/core'

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>
type Adapter = AuthContext['adapter']

/**
 * `record` once it is `userId`'s, or none when it is somebody else's. Taken in
 * one conditional write, so two people opening one code at the same moment end
 * with one of them holding it.
 */
const heldBy = async (
  adapter: Adapter,
  record: LoopbackDeviceCode,
  userId: string
): Promise<LoopbackDeviceCode | undefined> => {
  if (record.userId) return record.userId === userId ? record : undefined
  const taken = await adapter.incrementOne<LoopbackDeviceCode>({
    model: 'deviceCode',
    where: [
      { field: 'id', value: record.id },
      { field: 'status', value: 'pending' },
      { field: 'userId', operator: 'eq', value: null },
    ],
    increment: {},
    set: { userId },
  })
  if (taken) return taken
  // Taken meanwhile, perhaps by herself in another tab: the row says who holds it.
  const now = await adapter.findOne<LoopbackDeviceCode>({
    model: 'deviceCode',
    where: [{ field: 'id', value: record.id }],
  })
  return now?.userId === userId ? now : undefined
}

/**
 * {@link DeviceRequestEngine} over the rows of the device plugin. The plugin is
 * loaded when a page is asked for: the composition root builds this for every
 * app, and must not load the library for one without accounts.
 */
export const createDeviceRequestEngine = (auth: AuthInstance): DeviceRequestEngine => ({
  open: async ({ userCode, userId, mayTake }) => {
    const [{ findDeviceRequest }, { requestedLimitsOf }, own] = await Promise.all([
      import('./plugins/device-loopback'),
      import('./plugins/device-approval'),
      auth.$context,
    ])
    // eslint-disable-next-line sovrium/no-double-assertion -- same runtime object, only the options' type parameter differs
    const context = own as unknown as AuthContext
    const found = await findDeviceRequest({ context }, userCode)
    if (found === null || new Date(found.expiresAt) < new Date()) return undefined
    if (!mayTake && found.userId !== userId) return undefined
    const record = await heldBy(context.adapter, found, userId)
    if (record === undefined) return undefined
    return {
      userCode: record.userCode,
      answered: record.status !== 'pending',
      returns: typeof record.redirectUri === 'string',
      deviceName: record.deviceName ?? undefined,
      keyName: record.keyName ?? undefined,
      limits: requestedLimitsOf(record),
      requestedAt: record.requestedAt ? new Date(record.requestedAt) : undefined,
    }
  },
})
