# Phone & Wallet Sign-in

> Sign people in with a code texted to their phone through your SMS gateway, without an email address.

Use when the person asks: "log in with a phone number", "send a code by SMS", "my customers have no email".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies:
    - { type: emailAndPassword }
    - { type: phone, allowSignUp: true }
```

```bash
SMS_GATEWAY_URL=https://sms.internal.example/send
SMS_ALLOWED_COUNTRY_CODES=33,32
```

The client asks for a code, then gives it:

```text
POST /api/auth/phone-number/send-otp   { "phoneNumber": "+33612345678" }
POST /api/auth/phone-number/verify     { "phoneNumber": "+33612345678", "code": "123456" }
```

A right code signs in the account holding that number. With sign-up open, an unknown number gets a new account named "Member". A signed-in person adds a number to her account by verifying with `"updatePhoneNumber": true`; her email address is told, without the number. Signing a message with a wallet is on **Wallet Sign-in**.

## Constraints

- A code lasts 5 minutes and three tries. A wrong, used or expired code answers `400 PHONE_CODE_INVALID`.
- A national number is refused with `400 PHONE_NUMBER_INVALID`. Write `+` (or `00`), the calling code and 8 to 15 digits.
- A number outside `SMS_ALLOWED_COUNTRY_CODES` answers `400 PHONE_NUMBER_NOT_ALLOWED` and is not texted. That list is your first defence against texts to expensive destinations.
- Asking always answers `{ "status": true }`. With sign-up closed, an unknown number gets no text.
- One number may ask once a minute and three times an hour from one place, one place ten times an hour, and one number receives at most three codes in ten minutes. Past that: `429 TOO_MANY_CODES` with `Retry-After`.
- A gateway failure answers `503 SMS_UNAVAILABLE` while sign-up by phone is open. When it is closed, the failure is silent: ask again after a minute.
- Adding or replacing a number from a session older than a day (or `session.freshAge`) answers `403 SESSION_NOT_FRESH`. A number another account holds answers `409 PHONE_NUMBER_UNAVAILABLE`.
- An open phone sign-up beside `allowedEmailDomains` stops the server at start.

## Constraints on cost and risk

- The instance sends at most 200 sign-in texts an hour unless `SOVRIUM_AUTH_SMS_PER_HOUR` says otherwise (`unlimited` removes the cap). At the cap, phone sign-in pauses until the hour turns; second-step codes still go out. The console's security events and the server log show it.
- Carriers reassign numbers. Whoever holds a number later can sign in to the account that confirmed it. Give important accounts an address and an authenticator, and replace an old number before giving it up.
- A phone account has no address and no password, so no mail and no password reset. Session limits, role network rules, bans and two-step verification apply as for any sign-in.

## Prove it live

`POST /api/auth/phone-number/send-otp` with `0612345678` answers `400 PHONE_NUMBER_INVALID`; with `+33612345678` it answers `{ "status": true }` and the gateway receives one text.

## Configuration

<!-- sovrium:options PhoneStrategySchema -->
