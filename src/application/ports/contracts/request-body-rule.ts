/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a request's body is held, decided ahead of every route from the request
 * and the route it reached (`presentation/api/middleware/request-body-limit.ts`),
 * and applied by the one reader of arriving bodies
 * (`infrastructure/server/request-body-arrival.ts`). `Request` is the HTTP
 * framework's request context.
 */
export type RequestBodyRule =
  /**
   * The body is a file, or carries files: its route bounds it as it stores it.
   * Only a body of at most `awaitedBytes` is awaited before the request's turn.
   */
  | { readonly kind: 'file'; readonly awaitedBytes: number }
  /**
   * Any other body: past `maxBytes` it is refused, and so is one whose JSON
   * objects leave out too many whole numbers
   * (`domain/kernel/format/json-left-out-numbers.ts`), counted over the bytes
   * as JSON (`json`) and over the values of a URL-encoded post (`urlEncoded`).
   */
  | {
      readonly kind: 'held'
      readonly maxBytes: number
      readonly json: boolean
      readonly urlEncoded: boolean
    }

/** What a server holds its requests' bodies to, and what it answers a refused one. */
export interface RequestBodyRules<Request> {
  readonly ruleOf: (c: Request) => RequestBodyRule
  readonly refuse: (c: Request) => Response
}
