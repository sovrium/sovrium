/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one door every request's body passes, ahead of every route: a body that
 * is no file is held to its size and to the whole numbers its JSON objects may
 * leave out, before anything parses it (`../request-body-arrival.ts`). A route
 * declares only what sets it apart (it takes a file); a route that declares
 * nothing is held.
 *
 * The admission line asks the door once it has ranked a request, before it
 * gives it a turn (`./request-admission.ts`): a refused body takes no place. A
 * request the line lets through at once (the exempt probes, a request the
 * server sends itself) passes the door as the next link of the guard chain. A
 * request is judged once.
 */

import { bodyArrival, type BodyArrival } from '../request-body-arrival'
import type { RequestBodyRules } from '@/application/ports/contracts/request-body-rule'
import type { Context, MiddlewareHandler } from 'hono'

/** The door of one server: how a request's body arrived, judged once per request. */
export interface RequestBodyDoor {
  readonly arrival: (c: Context, gone: AbortSignal) => Promise<BodyArrival>
  readonly refuse: (c: Context) => Response
  readonly link: MiddlewareHandler
}

/**
 * The door holding bodies to `rules`; `streamsItsBody` tells the requests whose
 * route stores its body as it arrives (none when absent).
 */
export const requestBodyDoor = (
  rules: RequestBodyRules<Context>,
  streamsItsBody: (c: Context) => boolean = () => false
): RequestBodyDoor => {
  const judged = new WeakSet<Request>()
  const arrival = async (c: Context, gone: AbortSignal): Promise<BodyArrival> => {
    const request = c.req.raw
    if (request.body === null || judged.has(request)) return 'arrived'
    judged.add(request)
    return bodyArrival(request, rules.ruleOf(c), gone, streamsItsBody(c))
  }
  return {
    arrival,
    refuse: rules.refuse,
    link: async (c, next) =>
      (await arrival(c, c.req.raw.signal)) === 'refused' ? rules.refuse(c) : next(),
  }
}
