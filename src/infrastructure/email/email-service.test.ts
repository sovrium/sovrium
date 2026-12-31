/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe, beforeEach, afterEach } from 'bun:test'
import { Effect, Exit } from 'effect'
import {
  Email,
  EmailLive,
  EmailError,
  EmailConnectionError,
  sendEmail,
  sendEmailWithOptions,
  sendThroughSmtp,
} from './email-service'
import type { SendMailOptions } from './nodemailer'

describe('Email Context Tag', () => {
  test('is a valid Effect Context Tag', () => {
    expect(Email.key).toBe('Email')
  })

  test('a service of the port shape serves a program', async () => {
    const mockEmail = {
      send: () => Effect.succeed('mock-message-id'),
      sendWithDefaultFrom: () => Effect.succeed('mock-message-id'),
      verifyConnection: Effect.succeed(true),
    }

    const messageId = await Effect.runPromise(
      Effect.gen(function* () {
        const email = yield* Email
        return yield* email.sendWithDefaultFrom({
          to: 'a@example.com',
          subject: 'Hi',
          text: 'Hello',
        })
      }).pipe(Effect.provideService(Email, mockEmail))
    )
    expect(messageId).toBe('mock-message-id')
  })
})

describe('EmailError', () => {
  test('creates error with message', () => {
    const error = new EmailError({ message: 'Test error' })
    expect(error.message).toBe('Test error')
    expect(error._tag).toBe('EmailError')
  })

  test('creates error with message and cause', () => {
    const originalError = new Error('Original error')
    const emailError = new EmailError({ message: 'Test error', cause: originalError })
    expect(emailError.message).toBe('Test error')
    expect(emailError.cause).toBe(originalError)
    expect(emailError._tag).toBe('EmailError')
  })

  test('is instance of Error', () => {
    const error = new EmailError({ message: 'Test error' })
    expect(error).toBeInstanceOf(Error)
  })
})

describe('EmailConnectionError', () => {
  test('creates error with message', () => {
    const error = new EmailConnectionError({ message: 'Connection failed' })
    expect(error.message).toBe('Connection failed')
    expect(error._tag).toBe('EmailConnectionError')
  })

  test('creates error with message and cause', () => {
    const originalError = new Error('SMTP timeout')
    const connectionError = new EmailConnectionError({
      message: 'Connection failed',
      cause: originalError,
    })
    expect(connectionError.message).toBe('Connection failed')
    expect(connectionError.cause).toBe(originalError)
    expect(connectionError._tag).toBe('EmailConnectionError')
  })

  test('is instance of Error', () => {
    const error = new EmailConnectionError({ message: 'Connection failed' })
    expect(error).toBeInstanceOf(Error)
  })
})

describe('EmailLive Layer', () => {
  test('provides an Email service exposing exactly the port methods', async () => {
    const methods = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* Email
        return Object.keys(service).sort()
      }).pipe(Effect.provide(EmailLive))
    )
    expect(methods).toEqual(['send', 'sendWithDefaultFrom', 'verifyConnection'])
  })

  test('Email service has send method', async () => {
    const program = Effect.gen(function* () {
      const email = yield* Email
      expect(email.send).toBeDefined()
      expect(typeof email.send).toBe('function')
    })

    await Effect.runPromise(program.pipe(Effect.provide(EmailLive)))
  })

  test('Email service has sendWithDefaultFrom method', async () => {
    const program = Effect.gen(function* () {
      const email = yield* Email
      expect(email.sendWithDefaultFrom).toBeDefined()
      expect(typeof email.sendWithDefaultFrom).toBe('function')
    })

    await Effect.runPromise(program.pipe(Effect.provide(EmailLive)))
  })

  test('Email service exposes verifyConnection as an Effect', async () => {
    const program = Effect.gen(function* () {
      const email = yield* Email
      expect(email.verifyConnection).toBeDefined()
      // `verifyConnection` takes no arguments, so the port exposes the Effect
      // itself rather than a thunk returning one.
      expect(Effect.isEffect(email.verifyConnection)).toBe(true)
    })

    await Effect.runPromise(program.pipe(Effect.provide(EmailLive)))
  })
})

describe('EmailLive service methods return Effects', () => {
  test('send returns Effect', async () => {
    const program = Effect.gen(function* () {
      const email = yield* Email
      const result = email.send({
        to: 'test@example.com',
        subject: 'Test',
        text: 'Test message',
      })

      // Verify it returns an Effect (has pipe method)
      expect(result).toHaveProperty('pipe')
      expect(typeof result.pipe).toBe('function')
    })

    await Effect.runPromise(program.pipe(Effect.provide(EmailLive)))
  })

  test('sendWithDefaultFrom returns Effect', async () => {
    const program = Effect.gen(function* () {
      const email = yield* Email
      const result = email.sendWithDefaultFrom({
        to: 'test@example.com',
        subject: 'Test',
        text: 'Test message',
      })

      // Verify it returns an Effect (has pipe method)
      expect(result).toHaveProperty('pipe')
      expect(typeof result.pipe).toBe('function')
    })

    await Effect.runPromise(program.pipe(Effect.provide(EmailLive)))
  })

  test('verifyConnection returns Effect', async () => {
    const program = Effect.gen(function* () {
      const email = yield* Email
      const result = email.verifyConnection

      // Verify it returns an Effect (has pipe method)
      expect(result).toHaveProperty('pipe')
      expect(typeof result.pipe).toBe('function')
    })

    await Effect.runPromise(program.pipe(Effect.provide(EmailLive)))
  })
})

describe('Email disabled (SMTP not configured) no-op path', () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.SMTP_HOST
  })

  afterEach(() => {
    process.env = originalEnv
  })

  test('EmailLive.send logs and returns synthetic id without throwing', async () => {
    const program = Effect.gen(function* () {
      const email = yield* Email
      return yield* email.send({
        to: 'disabled@example.com',
        subject: 'Should not send',
        text: 'No transport available',
      })
    })

    const id = await Effect.runPromise(program.pipe(Effect.provide(EmailLive)))
    expect(id).toBe('noop:email-disabled')
  })

  test('sendEmail helper returns synthetic id without throwing', async () => {
    const id = await sendEmail({
      to: 'disabled@example.com',
      subject: 'Should not send',
      text: 'No transport available',
    })
    expect(id).toBe('noop:email-disabled')
  })

  test('sendEmailWithOptions helper returns synthetic id without throwing', async () => {
    const id = await sendEmailWithOptions({
      from: '"Test" <test@example.com>',
      to: 'disabled@example.com',
      subject: 'Should not send',
      text: 'No transport available',
    })
    expect(id).toBe('noop:email-disabled')
  })
})

describe('SMTP send budget', () => {
  const message: SendMailOptions = {
    from: 'sender@example.com',
    to: 'recipient@example.com',
    subject: 'Budget',
    text: 'Body',
  }

  test('a send that outlives its budget is stopped: its signal is aborted and it fails with the timeout', async () => {
    // The relay never answers: the send's promise never settles. The timeout
    // must end the exchange itself: abandoning only the promise would leave it
    // running, and the message could still be delivered after the caller saw it
    // fail.
    const seen: { signal?: AbortSignal } = {}
    const transporter = {
      sendMail: (options: SendMailOptions) => {
        seen.signal = options.signal ?? undefined
        return new Promise<never>(() => {})
      },
    } as unknown as Parameters<typeof sendThroughSmtp>[0]

    const exit = await Effect.runPromiseExit(sendThroughSmtp(transporter, message, 20))

    expect(seen.signal).toBeInstanceOf(AbortSignal)
    expect(seen.signal?.aborted).toBe(true)
    expect(Exit.isFailure(exit)).toBe(true)
    const failure = Exit.isFailure(exit) ? exit.cause.reasons[0] : undefined
    const error = failure?._tag === 'Fail' ? failure.error : undefined
    expect((error as { readonly _tag?: string } | undefined)?._tag).toBe('SmtpSendTimeoutError')
  })

  test('a send that settles in time keeps its signal live and answers the message id', async () => {
    const seen: { signal?: AbortSignal } = {}
    const transporter = {
      sendMail: (options: SendMailOptions) => {
        seen.signal = options.signal ?? undefined
        return Promise.resolve({ messageId: '<sent@example.com>' })
      },
    } as unknown as Parameters<typeof sendThroughSmtp>[0]

    const id = await Effect.runPromise(sendThroughSmtp(transporter, message, 1000))

    expect(id).toBe('<sent@example.com>')
    expect(seen.signal?.aborted).toBe(false)
  })
})
