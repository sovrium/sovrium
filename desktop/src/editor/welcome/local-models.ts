/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The local models the guided install proposes, by the computer's memory
 * ([internal ref] point 2, [internal ref]): none under 16 GB, where the step offers the
 * person's own account; Ministral 3 3B is never proposed, and is listed only
 * so a choice already kept keeps its name. A row is here only because its licence is Apache-2.0,
 * MIT or BSD. The download size and time are not written here: they are read
 * from the model registry when the guided install lands, never guessed.
 * Sovrium's own runtime proposes from the same rows, with the sizes its
 * catalogue lists (`ownProposalsFor`).
 */

import type { OwnRuntimeStatus } from '../model'

/** What the person is told a model does on this computer. */
export type ModelFit = 'works' | 'may-struggle'

export interface LocalModel {
  /** Ollama's tag: what is pulled and sent to the builder, never shown. */
  readonly tag: string
  /** The model's name, as the person reads it. */
  readonly name: string
  readonly licence: 'Apache-2.0' | 'MIT' | 'BSD'
}

const MINISTRAL_3B: LocalModel = {
  tag: 'ministral-3:3b',
  name: 'Ministral 3 3B',
  licence: 'Apache-2.0',
}
const MINISTRAL_8B: LocalModel = {
  tag: 'ministral-3:8b',
  name: 'Ministral 3 8B',
  licence: 'Apache-2.0',
}
const MINISTRAL_14B: LocalModel = {
  tag: 'ministral-3:14b',
  name: 'Ministral 3 14B',
  licence: 'Apache-2.0',
}
const QWEN_9B: LocalModel = { tag: 'qwen3.5:9b', name: 'Qwen 3.5 9B', licence: 'Apache-2.0' }

/** Every proposed model, for whatever needs the whole list. */
export const LOCAL_MODELS: readonly LocalModel[] = [
  MINISTRAL_3B,
  MINISTRAL_8B,
  MINISTRAL_14B,
  QWEN_9B,
]

/** One proposal: the model, and what it does here. */
export interface ModelProposal {
  readonly model: LocalModel
  readonly fit: ModelFit
  /**
   * Sovrium's own runtime only: what choosing it downloads, the runtime
   * included when it is not installed yet, or that the model is already here.
   */
  readonly download?: { readonly bytes: number; readonly installed: boolean }
}

/** The smallest memory a local model is proposed for. */
export const MIN_MEMORY_GB = 16

/**
 * The proposals for a computer, the default first; empty under 16 GB, where the
 * step offers the person's own account instead.
 */
export const proposalsFor = (memoryGb: number): readonly ModelProposal[] => {
  if (memoryGb < MIN_MEMORY_GB) return []
  const alternative: ModelProposal = { model: QWEN_9B, fit: 'may-struggle' }
  if (memoryGb < 24) return [{ model: MINISTRAL_8B, fit: 'works' }, alternative]
  return [{ model: MINISTRAL_14B, fit: 'works' }, alternative]
}

/**
 * The proposals of Sovrium's own runtime for a computer, the default
 * first: Ministral 3 only, each with what it downloads; Ministral 3 8B alone
 * under 24 GB. A model the runtime's catalogue does not list is dropped, and a
 * model the catalogue lists that is not proposed here is never shown; empty
 * under 16 GB, as Ollama's.
 */
export const ownProposalsFor = (
  memoryGb: number,
  catalogue: OwnRuntimeStatus
): readonly ModelProposal[] => {
  const tier: readonly (readonly [LocalModel, ModelFit])[] =
    memoryGb < MIN_MEMORY_GB
      ? []
      : memoryGb < 24
        ? [[MINISTRAL_8B, 'works']]
        : [
            [MINISTRAL_14B, 'works'],
            [MINISTRAL_8B, 'works'],
          ]
  const runtime = catalogue.runtimeInstalled ? 0 : catalogue.runtimeSizeBytes
  return tier.flatMap(([model, fit]) => {
    const listed = catalogue.models.find((entry) => entry.id === model.tag)
    if (listed === undefined) return []
    const bytes = (listed.installed ? 0 : listed.sizeBytes) + runtime
    return [{ model, fit, download: { bytes, installed: listed.installed } }]
  })
}

/**
 * The own runtime's proposals when its door applies here: it is offered, and
 * it proposes a model or the computer is too small for any. Undefined means
 * the step is Ollama's, exactly as without the own runtime.
 */
export const ownProposalsHere = (
  memoryGb: number,
  offer: OwnRuntimeStatus | undefined
): readonly ModelProposal[] | undefined => {
  if (offer === undefined) return undefined
  const proposals = ownProposalsFor(memoryGb, offer)
  return proposals.length > 0 || memoryGb < MIN_MEMORY_GB ? proposals : undefined
}

/** The name a person reads for a model tag, or undefined for a tag not proposed here. */
export const modelName = (tag: string): string | undefined =>
  LOCAL_MODELS.find((model) => model.tag === tag)?.name
