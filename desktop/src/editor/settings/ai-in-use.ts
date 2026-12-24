/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI in use, as Settings names it: in plain words, never the model's
 * technical tag. Read from the `ready` frame's provider, as the builder says it,
 * or from the choice the native side keeps, on a Welcome window.
 *
 * Where the AI runs comes from the kind alone, never from the model's name: an
 * `openai-compatible` provider is the person's account, even when its model is
 * named like a local one. Sovrium's own runtime, which reaches the builder as an
 * `openai-compatible` frame, is named on this computer only because the editor
 * passes it here as the choice the native side keeps (`sovrium-local`).
 *
 * Where no AI on this computer is offered (Windows, [internal ref]), a local choice
 * kept there is never said to run here: the row says it is not available yet,
 * and the kept choice itself is left as it is. The person's own server is such
 * a choice when the shell says it is on this computer (`onThisComputer`).
 */

import { providerDisplayName } from '@/domain/models/process-env/ai/ai-providers'
import { modelName } from '../welcome/local-models'
import type { EditorCopy } from '../copy'
import type { AiKind } from '../model'

/** The AI as `ready` names it, or as the native side keeps it (`ai_choice_read`). */
type NamedAi = { readonly kind: AiKind; readonly model: string } | null

export const aiInUse = (
  provider: NamedAi,
  copy: EditorCopy,
  localAi = true,
  onThisComputer = false
): string => {
  if (provider === null) return copy.settings.ai.none
  const name = modelName(provider.model)
  const local = provider.kind === 'ollama' || provider.kind === 'sovrium-local'
  if (!localAi && (local || onThisComputer)) return copy.localModel.notHere
  if (local)
    return name === undefined ? copy.settings.ai.localUnknown : copy.settings.ai.local(name)
  return copy.settings.ai.ownKey(providerDisplayName(provider.kind))
}
