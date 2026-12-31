# Nodemailer v10

## Overview

**Package**: `nodemailer`
**Version**: nodemailer `^10.6.8` (runtime; ships its own TypeScript declarations — `@types/nodemailer` was removed with the v10 bump)

Nodemailer is the SMTP email sending library for the Sovrium project. It provides a Promise-based API for sending emails with support for HTML templates, attachments, and various SMTP transports.

> **v10 upgrade note (major bump from v9, 2026-09-29):** v10's only declared breaking change is a Node.js >= 20 runtime floor; the library was rewritten in TypeScript and now publishes dual ESM/CommonJS builds with **bundled** declarations that keep the old `@types/nodemailer` layout (`nodemailer/lib/mailer`, `nodemailer/lib/smtp-transport` still resolve). Sovrium's call sites (`createTransport({ host, port, secure, auth, *Timeout })`, `sendMail`, `verify`) needed no change, and `@types/nodemailer` was dropped because the bundled types supersede it. The bump was driven by GHSA-6vj9-mwq6-2f5v (process-global DNS cache reused the TLS `servername` across transports; fixed in 10.0.2). 10.0.12 also makes every pending send settle on a connection error and honours `requireTLS` — behaviour fixes, not API changes.
>
> **v9 upgrade note (major bump from v8):** HTTPS requests made while **fetching remote content** (attachment `href`/`path` URLs, OAuth2 token endpoints, proxy `CONNECT`) validate the server's TLS certificate by default. Sovrium never fetches remote attachment content, uses OAuth2, or proxies, so it had no effect on our call sites.

## Installation

```bash
bun add nodemailer
```

## Configuration

### Environment Variables

| Variable       | Required        | Default                  | Purpose                             |
| -------------- | --------------- | ------------------------ | ----------------------------------- |
| SMTP_HOST      | To enable email | (unset = email disabled) | SMTP server hostname                |
| SMTP_PORT      | No              | 587                      | SMTP server port (587=TLS, 465=SSL) |
| SMTP_SECURE    | No              | false                    | Use SSL (auto-detected from port)   |
| SMTP_USER      | No              | ''                       | SMTP authentication username        |
| SMTP_PASS      | No              | ''                       | SMTP authentication password        |
| SMTP_FROM      | No              | noreply@sovrium.com      | Default sender email                |
| SMTP_FROM_NAME | No              | Sovrium                  | Default sender name                 |

### Configuration Files

| File                                        | Purpose                      | Key Settings                        |
| ------------------------------------------- | ---------------------------- | ----------------------------------- |
| `src/infrastructure/email/email-config.ts`  | Environment variable parsing | Type-safe config with defaults      |
| `src/infrastructure/email/nodemailer.ts`    | Transporter creation         | Pre-configured nodemailer instance  |
| `src/infrastructure/email/email-service.ts` | Effect service layer         | Effect-based API wrapper            |
| `src/infrastructure/email/templates.ts`     | Email templates              | HTML/text templates for Better Auth |
| `src/infrastructure/email/index.ts`         | Module exports               | Public API exports                  |

### Email Disabled vs Configured

**Email disabled (no SMTP_HOST set)**:

- No transport is created and no SMTP connection is attempted
- Send sites log the intended message and return a synthetic id
  (`noop:email-disabled`) instead of sending
- Better Auth and automation flows resolve cleanly (no ECONNREFUSED)
- The startup summary surfaces an "Email sending disabled" warning ONLY when the
  app config declares an email-sending capability (emailAndPassword/magicLink
  auth, an email notification channel, or an email automation action)

**Email configured (SMTP_HOST set)**:

- Uses the real SMTP server
- Requires authentication (SMTP_USER, SMTP_PASS)
- Emails sent to actual recipients
- Errors logged via Effect logging

## Usage

### 1. Direct Usage (async/await)

For non-Effect code like Better Auth callbacks:

```typescript
import { sendEmail } from '@/infrastructure/email'

await sendEmail({
  to: 'user@example.com',
  subject: 'Welcome',
  html: '<h1>Welcome!</h1>',
  text: 'Welcome!',
})
```

### 2. Effect Service Usage

For application layer workflows:

```typescript
import { Email, EmailLive } from '@/infrastructure/email'
import { Effect } from 'effect'

const program = Effect.gen(function* () {
  const email = yield* Email

  // Send with default "from" address
  yield* email.sendWithDefaultFrom({
    to: 'user@example.com',
    subject: 'Welcome',
    html: '<h1>Welcome!</h1>',
  })

  // Send with custom "from" address
  yield* email.send({
    from: '"Custom Name" <custom@example.com>',
    to: 'user@example.com',
    subject: 'Hello',
    text: 'Hello World',
  })

  // Verify SMTP connection
  const isConnected = yield* email.verifyConnection()
})

// Run with EmailLive layer
const result = await Effect.runPromise(program.pipe(Effect.provide(EmailLive)))
```

### 3. Using Email Templates

```typescript
import { sendEmail, passwordResetEmail } from '@/infrastructure/email'

// Generate template (returns { subject, html, text })
const template = passwordResetEmail({
  userName: 'John',
  resetUrl: 'https://app.sovrium.com/reset?token=abc123',
  expiresIn: '1 hour',
})

// Send email with template
await sendEmail({
  to: 'john@example.com',
  ...template, // Spreads subject, html, text
})
```

## Integration with Better Auth

Nodemailer is integrated with Better Auth for password reset and email verification flows.

### Password Reset Flow

```typescript
// src/infrastructure/auth/better-auth/auth.ts
import { betterAuth } from 'better-auth'
import { sendEmail, passwordResetEmail } from '@/infrastructure/email'

export const auth = betterAuth({
  emailAndPassword: {
    enabled: true,
    sendResetPassword: async ({ user, url, token }) => {
      const template = passwordResetEmail({
        userName: user.name,
        resetUrl: url,
        expiresIn: '1 hour',
      })

      await sendEmail({
        to: user.email,
        ...template,
      })
    },
  },
})
```

### Email Verification Flow

```typescript
export const auth = betterAuth({
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    sendVerificationEmail: async ({ user, url, token }) => {
      const template = emailVerificationEmail({
        userName: user.name,
        verifyUrl: url,
        expiresIn: '24 hours',
      })

      await sendEmail({
        to: user.email,
        ...template,
      })
    },
  },
})
```

## Local SMTP Testing

To exercise email locally, point `SMTP_HOST`/`SMTP_PORT` at a local SMTP catcher
of your choice. Email is disabled until `SMTP_HOST` is set, so configuring these
env vars is what turns the transport on.

```bash
# Configure environment to target a local SMTP catcher
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_SECURE=false

# Send test email
await sendEmail({
  to: 'test@example.com',
  subject: 'Test',
  html: '<h1>Hello</h1>',
})
```

> The E2E test harness uses a dedicated local SMTP catcher configured via test
> fixtures — that is a TEST-ONLY dependency, not a runtime requirement.

## Available Email Templates

Two templates are provided in `src/infrastructure/email/templates.ts`:

### 1. Password Reset Email

```typescript
passwordResetEmail({
  userName: 'John', // Optional
  resetUrl: 'https://...', // Required
  expiresIn: '1 hour', // Optional (default: '1 hour')
})
```

### 2. Email Verification

```typescript
emailVerificationEmail({
  userName: 'John', // Optional
  verifyUrl: 'https://...', // Required
  expiresIn: '24 hours', // Optional (default: '24 hours')
})
```

## Error Handling

### Effect-based Errors

```typescript
import { Email, EmailLive, EmailError } from '@/infrastructure/email'
import { Effect } from 'effect'

const program = Effect.gen(function* () {
  const email = yield* Email

  yield* email.sendWithDefaultFrom({
    to: 'invalid-email',
    subject: 'Test',
    text: 'Test',
  })
}).pipe(
  Effect.catchTag('EmailError', (error) => {
    console.error('Failed to send email:', error.message)
    return Effect.succeed(null)
  })
)
```

### Async/await Errors

```typescript
import { sendEmail } from '@/infrastructure/email'

try {
  await sendEmail({
    to: 'user@example.com',
    subject: 'Test',
    text: 'Test',
  })
} catch (error) {
  console.error('Email send failed:', error)
}
```

## Best Practices

1. **Use a local SMTP catcher for development** - Point `SMTP_HOST` at a local catcher to enable and inspect email
2. **Always provide text alternatives** - Include both `html` and `text` fields
3. **Use email templates** - Consistent styling via `templates.ts` functions
4. **Verify connections at startup** - Call `verifyConnection()` during app initialization
5. **Use Effect service in application layer** - Effect-based error handling and composition
6. **Use async/await in presentation layer** - Better Auth callbacks require Promise-based API
7. **Configure SMTP via environment** - Never hardcode SMTP credentials in code
8. **Test emails locally** - Use a local SMTP catcher to verify rendering before production deployment
9. **Include expiry information** - Always communicate link expiration to users
10. **Sanitize user input** - Email content from user input should be escaped

## Architecture Integration

### Layer-Based Architecture

| Layer              | Usage          | Pattern                                    |
| ------------------ | -------------- | ------------------------------------------ |
| **Domain**         | Not used       | Business logic is email-agnostic           |
| **Application**    | Effect service | Use `Email` service with `EmailLive` layer |
| **Infrastructure** | Implementation | Nodemailer transporter, templates          |
| **Presentation**   | Direct usage   | Better Auth callbacks use `sendEmail()`    |

### Effect Integration

Nodemailer is wrapped in an Effect service for:

- Type-safe error handling (`EmailError`, `EmailConnectionError`)
- Dependency injection via `Email` tag
- Composable workflows with other Effect services
- Automatic error logging

```typescript
// Effect service provides typed errors
const program = Effect.gen(function* () {
  const email = yield* Email
  yield* email.sendWithDefaultFrom(options)
})

// Can be composed with other Effect services
const workflow = Effect.gen(function* () {
  const email = yield* Email
  const db = yield* Database

  // Send email + update database in transaction
  yield* Effect.all([email.sendWithDefaultFrom(emailOptions), db.updateEmailSentAt(userId)])
})
```

## Troubleshooting

| Issue                 | Solution                                                           |
| --------------------- | ------------------------------------------------------------------ |
| Connection timeout    | Check SMTP_HOST and firewall settings                              |
| Authentication failed | Verify SMTP_USER and SMTP_PASS credentials                         |
| Port already in use   | Stop other SMTP services or change SMTP_PORT                       |
| Emails not appearing  | Confirm SMTP_HOST is set (unset = email disabled, logged not sent) |
| SSL errors            | Use SMTP_SECURE=false for port 587                                 |
| IPv6 errors           | Use 127.0.0.1 instead of localhost                                 |
| Rate limiting         | Check SMTP provider limits (Gmail: 500/day)                        |
| Emails in spam        | Configure SPF/DKIM/DMARC records                                   |
| Template rendering    | Test against a local SMTP catcher, check HTML escaping             |

## Advanced Configuration

### Custom SMTP Transporter

```typescript
import { createTransporter } from '@/infrastructure/email'

const customConfig = {
  host: 'smtp.custom.example',
  port: 2525,
  secure: false,
  auth: {
    user: 'custom-user',
    pass: 'custom-pass',
  },
  from: {
    email: 'noreply@custom.example',
    name: 'Custom App',
  },
}

const transporter = createTransporter(customConfig)

await transporter.sendMail({
  from: customConfig.from.email,
  to: 'user@example.com',
  subject: 'Test',
  text: 'Test',
})
```

### Email with Attachments

```typescript
import { sendEmailWithOptions } from '@/infrastructure/email'

await sendEmailWithOptions({
  from: '"Company" <noreply@example.com>',
  to: 'user@example.com',
  subject: 'Invoice Attached',
  html: '<h1>Your Invoice</h1>',
  text: 'Your invoice is attached.',
  attachments: [
    {
      filename: 'invoice.pdf',
      path: '/path/to/invoice.pdf',
    },
    {
      filename: 'logo.png',
      content: Buffer.from('...'),
      cid: 'logo',
    },
  ],
})
```

### HTML Email with Embedded Images

```typescript
await sendEmail({
  to: 'user@example.com',
  subject: 'Welcome',
  html: `
    <h1>Welcome!</h1>
    <img src="cid:logo" alt="Logo">
  `,
  attachments: [
    {
      filename: 'logo.png',
      path: '/path/to/logo.png',
      cid: 'logo',
    },
  ],
})
```

## Testing

### Unit Tests (Bun Test)

```typescript
// email-service.test.ts
import { describe, expect, test, mock } from 'bun:test'
import { Effect } from 'effect'
import { Email, EmailLive } from '@/infrastructure/email'

describe('EmailService', () => {
  test('sends email with default from', async () => {
    const program = Effect.gen(function* () {
      const email = yield* Email
      const messageId = yield* email.sendWithDefaultFrom({
        to: 'test@example.com',
        subject: 'Test',
        text: 'Test',
      })
      return messageId
    })

    const result = await Effect.runPromise(program.pipe(Effect.provide(EmailLive)))

    expect(result).toBeString()
  })
})
```

### E2E Tests (Playwright + local SMTP catcher)

The E2E harness sets `SMTP_HOST`/`SMTP_PORT` to a local SMTP catcher via test
fixtures (a TEST-ONLY dependency), then asserts captured messages through the
catcher's API.

```typescript
// specs/api/auth/password-reset.spec.ts
import { test, expect } from '@playwright/test'

test('password reset sends email', async ({ page, request }) => {
  // Trigger password reset
  await page.goto('/forgot-password')
  await page.fill('input[type="email"]', 'user@example.com')
  await page.click('button[type="submit"]')

  // Wait for email
  await page.waitForTimeout(500)

  // Verify via the local SMTP catcher's API (test fixture)
  const response = await request.get('http://localhost:8025/api/v1/messages')
  const data = await response.json()

  expect(data.messages).toHaveLength(1)
  expect(data.messages[0].Subject).toContain('Reset your password')
})
```

## References

- Nodemailer Documentation: https://nodemailer.com/
- SMTP Protocol: https://nodemailer.com/smtp/
- Gmail SMTP: https://nodemailer.com/usage/using-gmail/
- Local SMTP catcher (E2E test harness only): @docs/infrastructure/email/mailpit.md
- Better Auth Email Integration: @docs/infrastructure/framework/better-auth.md
- Effect Service Layer: @docs/infrastructure/framework/effect.md
