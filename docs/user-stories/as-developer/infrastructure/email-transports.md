# Email Transports

> **Feature Area**: Infrastructure - Operator-controlled runtime configuration
> **Schema**: `src/domain/models/process-env/email.ts` (`EmailEnvSchema`, `EMAIL_PROVIDERS`)
> **API Routes**: none of their own — every route that sends email (`POST /api/auth/request-password-reset`, the sign-up verification and magic-link flows, automation runs) leaves through the selected transport
> **E2E Specs**: `specs/infrastructure/email-transports.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-276
> **Status**: Implemented

---

## Overview

An instance sends email over SMTP, switched on by `SMTP_HOST`, or through a transactional email service's HTTP API. Many operators already pay for a transactional email service whose HTTP API is easier to reach than its SMTP relay — outbound port 587 is blocked on several hosting platforms, and an API key is simpler to rotate than an SMTP password. Three HTTP transports sit beside SMTP, chosen by one environment variable:

```bash
EMAIL_PROVIDER=brevo   # smtp (default) | brevo | resend | ses
```

| Transport | Endpoint (public API reference)                                                               | Credentials                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `smtp`    | the SMTP server in `SMTP_HOST`                                                                | `SMTP_USER`, `SMTP_PASS`                                                                                          |
| `brevo`   | `POST https://api.brevo.com/v3/smtp/email`                                                    | `BREVO_API_KEY`, sent in the `api-key` header                                                                     |
| `resend`  | `POST https://api.resend.com/emails`                                                          | `RESEND_API_KEY`, sent as a bearer token                                                                          |
| `ses`     | `POST https://email.<region>.amazonaws.com/v2/email/outbound-emails` (SES API v2 `SendEmail`) | `EMAIL_SES_REGION`, `EMAIL_SES_ACCESS_KEY_ID`, `EMAIL_SES_SECRET_ACCESS_KEY`, signed with AWS Signature Version 4 |

- **SMTP stays the default.** With `EMAIL_PROVIDER` unset, `SMTP_HOST` set means send over SMTP, unset means log and carry on. A `BREVO_API_KEY` left in the environment for the Brevo library connection never switches the transport by itself.
- **The sender is shared.** `SMTP_FROM` and `SMTP_FROM_NAME` name the sender for every transport, so switching transport never changes who mail comes from.
- **Nothing in the app config changes.** The `email` automation action, the auth emails and their templates are identical on every transport; the transport is operator configuration, in the environment, never in the app schema — the same app deployed by two operators may send through two providers.
- **`EMAIL_API_URL` overrides the endpoint** of the selected HTTP transport: a regional address, or a relay in front of the provider. It is ignored for SMTP.
- **A misconfiguration refuses to start.** An unknown `EMAIL_PROVIDER`, or a selected transport missing its credentials, stops the server at boot with the variable named — rather than booting and losing every email at the first send.
- **A refused message is a failure, never silence.** When the provider answers with an error, the email step fails and the run records the provider and the status; the key never appears in the error.
- **Every request has a timeout**, like every other outbound call of the engine.

## US-INFRASTRUCTURE-EMAIL-TRANSPORTS: Send Email Through SMTP, Brevo, Resend or Amazon SES

**As a** self-hosting operator of a Sovrium app,
**I want to** send its email through the transactional email API I already use, by setting one environment variable and the provider's key,
**so that** password resets, verification emails and automation emails reach people without opening an SMTP port or changing my app's config.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                        | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-EMAIL-TRANSPORTS-001        | With `EMAIL_PROVIDER=brevo`, an automation email is sent to Brevo's transactional endpoint with the key in the `api-key` header                                  | ✅     |
| APP-EMAIL-TRANSPORTS-002        | With `EMAIL_PROVIDER=resend`, an automation email is sent to Resend's `/emails` endpoint with the key as a bearer token                                          | ✅     |
| APP-EMAIL-TRANSPORTS-003        | With `EMAIL_PROVIDER=ses`, an automation email is sent to the SES v2 `SendEmail` endpoint, signed with a valid Signature Version 4                               | ✅     |
| APP-EMAIL-TRANSPORTS-004        | With `EMAIL_PROVIDER` unset, email keeps going out over SMTP, even when a provider API key is set                                                                | ✅     |
| APP-EMAIL-TRANSPORTS-005        | Authentication emails, such as a password reset, leave through the selected transport with their template                                                        | ✅     |
| APP-EMAIL-TRANSPORTS-006        | An unknown `EMAIL_PROVIDER`, or a selected transport missing its credentials, refuses to start and names the variable                                            | ✅     |
| APP-EMAIL-TRANSPORTS-007        | When the provider refuses a message, the email step fails and the run records the provider and its status, never the key                                         | ✅     |
| APP-EMAIL-TRANSPORTS-008        | A remote SMTP relay that offers no STARTTLS on a connection that is not already TLS never receives the account or the message: the send stops after the greeting | ✅     |
| APP-EMAIL-TRANSPORTS-009        | With `SMTP_ALLOW_PLAINTEXT` set to `1` or `true`, the same relay receives the account and the message in clear text                                              | ✅     |
| APP-EMAIL-TRANSPORTS-010        | `SMTP_ALLOW_PLAINTEXT` holding anything but `1`, `true` or nothing refuses to start, naming the variable and the value                                           | ✅     |
| APP-EMAIL-TRANSPORTS-REGRESSION | An operator moves outgoing email from SMTP to Brevo, Resend and SES, and a misconfiguration refuses to boot                                                      | ✅     |

### How the specs avoid every real provider

The specs set `EMAIL_API_URL` to the E2E mock server, which records each request and answers as the provider documents. No credential exists anywhere: Brevo and Resend keys are made-up strings, and the SES pair is AWS's own documented example. The SES spec recomputes the Signature Version 4 from the recorded request and the test secret, so a signer that hashes the wrong bytes fails in the suite rather than with a `403` in production.

### Implementation References

- `src/domain/models/process-env/email.ts` — the declared variables (`EMAIL_PROVIDER` and the credentials of each transport)
- `src/domain/models/process-env/email-transport.ts` — `parseEmailTransport` (the boot gate and the send path's selector) and `isOutgoingEmailConfigured`, the "is email configured" predicate the startup banner and the mail-gated public paths read
- `src/infrastructure/email/` — SMTP (nodemailer) plus one request builder per HTTP transport (`email-api-requests.ts`), the SigV4 signer (`ses-signature-v4.ts`) and the send (`email-api-transport.ts`), all behind the same send function

---

## Coverage Summary

| User Story                         | Title                                                | Spec Count | Status   |
| ---------------------------------- | ---------------------------------------------------- | ---------- | -------- |
| US-INFRASTRUCTURE-EMAIL-TRANSPORTS | Send Email Through SMTP, Brevo, Resend or Amazon SES | 8          | Complete |
| **Total**                          |                                                      | **8**      |          |
