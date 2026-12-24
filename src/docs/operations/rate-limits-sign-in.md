# Rate Limits on Sign-In and Codes

> How many sign-in, sign-up, reset and one-time-code requests one address may make, the shared mail budget, and the lock after ten wrong codes.

Use when the person asks: "someone is trying passwords on my app", "I can't sign in, it says too many attempts", "my reset email never arrives after several tries", "an account is locked out of codes".

## Operation

No operation ships for this: the numbers are fixed, except the window, `RATE_LIMIT_WINDOW_SECONDS` (**Environment Variables: Rate Limits and Export Sizes**).

## Config

```bash
RATE_LIMIT_WINDOW_SECONDS=60   # the window every limit below counts in
```

## The limits, per address per 60 seconds

- `POST /api/auth/sign-in/email` and `POST /api/auth/sign-up/email`: 20 attempts each.
- `POST /api/auth/request-password-reset`: 10 attempts.
- `POST /api/auth/two-factor/verify-totp`, `/verify-otp` and `/verify-backup-code`: 30 attempts each.
- `POST /api/auth/oauth2/register`: 20 requests.
- `POST /api/auth/sign-in/magic-link`: 5 requests.
- `POST /api/auth/email-otp/send-verification-otp`, `/email-otp/request-password-reset`, `/forget-password/email-otp`, `/send-verification-email` and `/change-email`: 3 requests each.
- `POST /api/auth/admin/invite-user`: 10 requests. An invitation counts against both this and the admin limit.
- `POST /api/auth/device/code`: 20 requests.
- `GET /api/auth/passkey/generate-authenticate-options`: 30 requests.

## Constraints on mail and codes

- Every route that mails an address the caller names is limited per route, and a request past the limit sends nothing.
- On top of that, sign-in and recovery mails (magic link, one-time code, reset link or code, verification resend) share **five per address per window**, whichever route or client asked.
- Ten wrong one-time codes for one address in fifteen minutes lock that address: the next attempt is refused, even with the right code, with `429` and `code: "TOO_MANY_CODE_ATTEMPTS"`. A right code clears the count.
- Anyone who knows the address can trigger the lock, so keep a password or passkey for the accounts that matter.
- Device codes and passkey options create a row without a session, so they are limited per address. Unused rows are deleted daily at 03:30 in `SOVRIUM_TIMEZONE`.
- OAuth clients and registration: **Rate Limits on OAuth Clients**.

## Prove it live

A twenty-first `POST /api/auth/sign-in/email` from one address within a minute answers `429` with `Retry-After`.
