/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `set_brand`: the name people read for the app. Only `displayName` is
 * written; `name`, the identifier behind the address, the tool prefix and the
 * analytics key, is never touched. The name was already judged by the display
 * name's own rule when the arguments were decoded.
 */

import {
  alreadySo,
  cannotPlace,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import { rootDisplayName, setRootDisplayName } from './edit-operation-yaml-service'
import type { SetBrandArguments } from '@/domain/models/api/config/edit-operation-arguments'

export const planSetBrand = (input: PlanInput, args: SetBrandArguments): EditPlan => {
  if (rootDisplayName(input.text) === args.name)
    return alreadySo(`The app is already called ${args.name}.`)
  const content = setRootDisplayName(input.text, args.name)
  if (content === undefined) return cannotPlace("The app's name")
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'label', name: args.name }],
    summary: `The app is now called ${args.name}. Its address and its data are unchanged.`,
  }
}
