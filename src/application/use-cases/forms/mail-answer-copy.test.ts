/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, spyOn, test } from 'bun:test'
import { Deferred, Effect, Layer, Ref } from 'effect'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { EmailSendError, EmailSender } from '@/application/ports/services/email-sender'
import { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import { ANSWER_COPIES_PER_HOUR, mailAnswerCopy } from './mail-answer-copy'
import type { OutgoingEmail } from '@/application/ports/services/email-sender'
import type { HeldBackWarnings, SendCounts } from '@/application/ports/services/hourly-send-counts'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const ADDRESS = 'ines.moreau@tasting.example'

const app = { name: 'tasting-club', tables: [] } as unknown as App
const form = {
  name: 'tasting-feedback',
  title: 'How was the tasting?',
  submitTo: { table: 'tasting_feedback' },
  fields: [],
  answerCopy: true,
} as unknown as Form

const request = {
  app,
  form,
  answers: { guest_name: 'Inès Moreau' },
  lang: undefined,
  questions: [{ name: 'guest_name', label: 'Your name' }],
  to: ADDRESS,
}

/** A promise runner the copy never asks for. */
const refuseToRun = (): Promise<never> => Promise.reject(new Error('not used'))

/** The services a copy needs: a mail transport, the hourly counts, and a tracked background. */
const servicesWith = (
  send: (message: Readonly<OutgoingEmail>) => Effect.Effect<string, EmailSendError>
) =>
  Layer.mergeAll(
    Layer.succeed(EmailSender, EmailSender.of({ send })),
    Layer.effect(
      HourlySendCounts,
      Effect.gen(function* () {
        return HourlySendCounts.of({
          approvalEmails: yield* Ref.make<SendCounts>(new Map()),
          textMessages: yield* Ref.make<SendCounts>(new Map()),
          approvalWarnings: yield* Ref.make<HeldBackWarnings>(new Map()),
          answerCopies: yield* Ref.make<SendCounts>(new Map()),
          accessRequests: yield* Ref.make<SendCounts>(new Map()),
          inviteLinkAsks: yield* Ref.make<SendCounts>(new Map()),
        })
      })
    ),
    Layer.succeed(
      AutomationFiberBridge,
      AutomationFiberBridge.of({
        promiseRunner: () => refuseToRun,
        trackBackground: (_kind, program) => program,
      })
    )
  )

/** Everything printed while `run` runs, to the console or the standard streams. */
const printedDuring = async (run: () => Promise<void>): Promise<string> => {
  const printed: string[] = []
  const keep = (...args: readonly unknown[]) => void printed.push(args.map(String).join(' '))
  const spies = [
    spyOn(console, 'log').mockImplementation(keep),
    spyOn(console, 'warn').mockImplementation(keep),
    spyOn(console, 'error').mockImplementation(keep),
    spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      keep(chunk)
      return true
    }),
    spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      keep(chunk)
      return true
    }),
  ]
  try {
    await run()
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
  return printed.join('\n')
}

describe('mailAnswerCopy', () => {
  test('answers once the send is handed over, without waiting for the transport', async () => {
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const handed = yield* Deferred.make<Readonly<OutgoingEmail>>()
        const result = yield* mailAnswerCopy(request).pipe(
          Effect.provide(
            servicesWith((message) =>
              Effect.andThen(Deferred.succeed(handed, message), Effect.never)
            )
          ),
          Effect.timeout('1 second')
        )
        const message = yield* Deferred.await(handed).pipe(Effect.timeout('1 second'))
        return { result, message }
      })
    )
    expect(outcome.result).toBe('sent')
    expect(outcome.message.to).toBe(ADDRESS)
    expect(outcome.message.subject).toBe('Your answers to How was the tasting?')
    expect(outcome.message.text).toContain('Inès Moreau')
  })

  test('past the hourly allowance nothing is handed over', async () => {
    const sent: string[] = []
    const outcomes = await Effect.runPromise(
      Effect.forEach(
        Array.from({ length: ANSWER_COPIES_PER_HOUR + 1 }),
        () => mailAnswerCopy(request),
        { concurrency: 1 }
      ).pipe(
        Effect.provide(
          servicesWith((message) =>
            Effect.sync(() => {
              sent.push(message.to)
              return 'id'
            })
          )
        )
      )
    )
    expect(outcomes.filter((outcome) => outcome === 'sent')).toHaveLength(ANSWER_COPIES_PER_HOUR)
    expect(outcomes.at(-1)).toBe('unsent')
  })

  test('a failed send is logged by the form and its cause, never the address', async () => {
    const output = await printedDuring(async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const failed = yield* Deferred.make<void>()
          const result = yield* mailAnswerCopy(request).pipe(
            Effect.provide(
              servicesWith(() =>
                Effect.andThen(
                  Effect.sleep('10 millis'),
                  Effect.andThen(
                    Deferred.succeed(failed, undefined),
                    Effect.fail(
                      new EmailSendError({
                        cause: new Error(`550 <${ADDRESS}>: mailbox unavailable`),
                        message: `550 <${ADDRESS}>: mailbox unavailable`,
                      })
                    )
                  )
                )
              )
            )
          )
          expect(result).toBe('sent')
          yield* Deferred.await(failed)
          yield* Effect.sleep('50 millis')
        })
      )
    })
    expect(output).toContain('answer copy: not sent for form "tasting-feedback"')
    expect(output).toContain('EmailSendError')
    expect(output).not.toContain(ADDRESS)
  })
})
