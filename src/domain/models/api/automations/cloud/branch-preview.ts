/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { deployRequestSchema } from '../automations'
import { previewResponseSchema } from './preview'

/**
 * The two cloud doors of a preview per git branch (`sovrium preview --branch`).
 *
 * As for the rest of the deploy contract, no route of the engine serves them:
 * the cloud is an ordinary Sovrium app whose config declares the webhooks.
 *
 * - `POST /api/automations/branch-preview/webhook` takes the deploy request
 *   plus {@link branchNameSchema `branch`} (and `seed: true` on request), after
 *   the same upload, and answers {@link branchPreviewResponseSchema}. Each
 *   branch of an app has one preview with its own database; a later request
 *   for the same branch with other content records a new deployment of that
 *   preview. Its refusals are the preview door's. A cloud without branch
 *   previews answers the route itself 404.
 * - `POST /api/automations/branch-preview-delete/webhook` takes
 *   {@link branchPreviewDeleteRequestSchema}, removes that branch's preview and
 *   its data, and answers {@link branchPreviewDeleteResponseSchema}. It refuses
 *   404 `unknown-app` or `unknown-preview`.
 */

/**
 * A git branch name the CLI accepts: 1 to 100 characters of letters, digits,
 * `.`, `_`, `/` and `-`, not starting with `-` or `/`, with no `..`.
 *
 * @public
 */
export const branchNameSchema = Schema.String.annotate({
  description:
    "The git branch the preview is named after: 1 to 100 characters of letters, digits, '.', '_', '/' and '-', not starting with '-' or '/', and holding no '..'",
  examples: ['feature/invoice-pdf'],
}).check(Schema.isPattern(/^(?![-/])(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/))

/**
 * The branch-preview request: the deploy request plus the branch, and `seed`
 * when the developer asked for the branch's database to be seeded.
 *
 * @public
 */
export const branchPreviewRequestSchema = Schema.Struct({
  ...deployRequestSchema.fields,
  branch: branchNameSchema,
  seed: optionalField(
    Schema.Literal(true).annotate({
      description:
        "Seed the branch's database from the bundle's seed/ folder once the preview is live (`sovrium preview --branch <name> --seed`)",
    })
  ),
})

/** @public */
export type BranchPreviewRequest = Schema.Schema.Type<typeof branchPreviewRequestSchema>

/**
 * The branch-preview door's answer: the preview answer plus the branch, 201
 * for a deployment it just recorded, 200 with `replayed: true` for one already
 * recorded under that `Idempotency-Key`.
 *
 * @public
 */
export const branchPreviewResponseSchema = Schema.Struct({
  ...previewResponseSchema.fields,
  branch: branchNameSchema,
})

/** @public */
export type BranchPreviewResponse = Schema.Schema.Type<typeof branchPreviewResponseSchema>

/**
 * The removal of one branch's preview. There is no form that names several
 * branches, nor every preview of an app.
 *
 * @public
 */
export const branchPreviewDeleteRequestSchema = Schema.Struct({
  app: deployRequestSchema.fields.app,
  branch: branchNameSchema,
})

/** @public */
export type BranchPreviewDeleteRequest = Schema.Schema.Type<typeof branchPreviewDeleteRequestSchema>

/**
 * The removal's answer: the branch whose preview, and its data, are gone.
 *
 * @public
 */
export const branchPreviewDeleteResponseSchema = Schema.Struct({
  branch: branchNameSchema,
  deleted: Schema.Literal(true).annotate({
    description: "The branch's preview and its database are removed",
  }),
})

/** @public */
export type BranchPreviewDeleteResponse = Schema.Schema.Type<
  typeof branchPreviewDeleteResponseSchema
>
