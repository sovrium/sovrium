# Phone Sign-In

> **Feature Area**: Authentication: Strategy Configuration
> **Schema**: `src/domain/models/app/auth/strategies/strategy.ts` (`PhoneStrategySchema`), `src/domain/models/app/auth/two-factor.ts` (`phone`)
> **API Routes**: `POST /api/auth/phone-number/send-otp`, `POST /api/auth/phone-number/verify`, `POST /api/auth/two-factor/send-otp`, `POST /api/auth/two-factor/verify-otp`
> **E2E Specs**: `specs/authentication/phone-sign-in.spec.ts`
> **Decision**: DEC-1473, amended by DEC-1487

---

## US-AUTH-PHONE-SIGN-IN: Sign in by a code texted to a phone, and use a texted code as a second factor

**As a** developer of an app whose people carry a phone more surely than a mailbox,
**I want to** let them sign in with a one-time code texted to their number, and receive their second-step code by text,
**so that** they can get in without an address, through the SMS gateway the operator already runs.

### Configuration

```yaml
auth:
  strategies:
    - type: phone
      allowSignUp: true # default: auth.allowSignUp
  twoFactor:
    phone: true # a texted code as a second factor
```

```bash
SMS_GATEWAY_URL=https://sms.example.net/v1/messages
SMS_ALLOWED_COUNTRY_CODES=33,32
SOVRIUM_AUTH_SMS_PER_HOUR=500 # default 200; unlimited removes the cap
```

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                                                                               | Status |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-PHONE-001        | The server refuses to start naming `SMS_GATEWAY_URL` or `SMS_ALLOWED_COUNTRY_CODES` when a phone strategy or a texted second factor has no gateway or no calling codes, and refuses a phone strategy open to sign-up beside `allowedEmailDomains`, naming both keys                     | ✅     |
| API-AUTH-PHONE-002        | Asking a code for a new number texts that number one message holding a six-digit code and the app's name; confirming it makes an account with that number confirmed, no address and the default role, and opens its session                                                             | ✅     |
| API-AUTH-PHONE-003        | A number that already belongs to an account signs in to that same account with a new code                                                                                                                                                                                               | ✅     |
| API-AUTH-PHONE-004        | A wrong code, a used code, a number with no pending code, and the right code after three wrong tries all get the same 400 `PHONE_CODE_INVALID` answer, and none makes an account or a session                                                                                           | ✅     |
| API-AUTH-PHONE-005        | A code lives 5 minutes, on every app, and a code past them gets the same 400 answer as a wrong code                                                                                                                                                                                     | ✅     |
| API-AUTH-PHONE-006        | With sign-up closed, asking a code for a number that has no account gets the same answer as for a known number and texts nothing, while the known number receives its code                                                                                                              | ✅     |
| API-AUTH-PHONE-007        | A number not written in international form is refused with `PHONE_NUMBER_INVALID`, and one outside the allowed calling codes with `PHONE_NUMBER_NOT_ALLOWED`, both 400 with nothing texted                                                                                              | ✅     |
| API-AUTH-PHONE-008        | A second code asked for the same number from the same client address while the first is pending, within a minute, is refused with 429 `TOO_MANY_CODES`, and the gateway received one message                                                                                            | ✅     |
| API-AUTH-PHONE-009        | The password routes by phone number (sign-in, reset request, reset) answer 404                                                                                                                                                                                                          | ✅     |
| API-AUTH-PHONE-010        | A signed-in member confirms a number on her account and the audit log records it as her act without the number; a number already confirmed on another account is refused with 409 `PHONE_NUMBER_UNAVAILABLE` after the right code                                                       | ✅     |
| API-AUTH-PHONE-011        | With a texted second factor, a member with a confirmed number turns it on; her next password sign-in asks for the second step, a code is texted to her number, and giving it opens her session                                                                                          | ✅     |
| API-AUTH-PHONE-012        | Under `SOVRIUM_AUTH_SMS_PER_HOUR`, the sign-in code past the hourly ceiling is refused with 429 and nothing more reaches the gateway                                                                                                                                                    | ✅     |
| API-AUTH-PHONE-013        | Neither the number nor the code appears in the audit log, and a gateway that fails answers 503 `SMS_UNAVAILABLE` without the number or the gateway's token in the answer                                                                                                                | ✅     |
| API-AUTH-PHONE-014        | An app with neither a phone strategy nor a texted second factor answers 404 to the phone routes                                                                                                                                                                                         | ✅     |
| API-AUTH-PHONE-015        | Confirming a number on an account from a session signed in longer ago than the fresh-session window is refused with 403 `SESSION_NOT_FRESH` without spending the code; from a fresh session the same code confirms it, and the account's address receives a notice that holds no number | ✅     |
| API-AUTH-PHONE-016        | A fourth code for one number within ten minutes is refused with 429 `TOO_MANY_CODES` whatever the client address asking, codes ended by wrong tries still count, and a code can be asked again once the oldest is ten minutes old                                                       | ✅     |
| API-AUTH-PHONE-017        | `SOVRIUM_AUTH_SMS_PER_HOUR=unlimited` starts with no cap on sign-in texts, and a value of `0` refuses to start naming the variable                                                                                                                                                      | ✅     |
| API-AUTH-PHONE-018        | An automation on sign-up and sign-in whose HTTP step sends the account's address sends none for an account made by phone, and its runs hold no address                                                                                                                                  | ✅     |
| API-AUTH-PHONE-019        | With the texted second factor on, turning on an authenticator answers a new set of backup codes; a code of the earlier set no longer finishes a sign-in, and one of the new set does                                                                                                    | ✅     |
| API-AUTH-PHONE-REGRESSION | A person signs up and back in by texted code through the operator's gateway, and the phone routes stay closed where the app does not open them                                                                                                                                          | ✅     |

### Behaviour

- **A code** is six digits, valid for 5 minutes and three tries, used once, on every app. Every reason a code is refused gets the same answer.
- **Asking reveals nothing**: the answer is the same whether the number has an account; with sign-up closed, an unknown number is texted nothing.
- **An account made by phone** has a confirmed number, no address and the default role. It has no password, so there is no password route by number.
- **One road among the others**: session limits, network rules, bans and compulsory enrolment apply; a texted code never stands as the second step of a sign-in that was itself a texted code.
- **Limits** count per number and client address and per client address; one number holds at most three codes made in ten minutes, wherever they are asked from, a delay of minutes and never an hour. The instance sends at most 200 sign-in texts an hour unless the operator sets another cap or none.
- **Adding or replacing a number** needs a fresh session, as an address change does, and the account's address is told.
- **The gateway is the operator's**, reached through the guarded outbound path; the code, the number and the token never reach a log, an event or an answer.

#### Unit-level contracts (covered by unit tests, not E2E)

- The census of the auth library's endpoints loads the phone plugin and classifies each of its endpoints (sending, confirming, and the three password routes refused).
- A code is consumed by compare-and-set before any account or session is made; the code and the number are stored only as hashes in a pending row, deleted when used, when dead, or after 24 hours.
- The limits are reserved before the gateway is called, read the client address only from the engine's resolver, and group IPv6 addresses by their /64.
- Every text goes through the same gateway client as the `notification/sms` step, with its deadline, byte cap and no redirect.
- Unset, `SOVRIUM_AUTH_SMS_PER_HOUR` reads as 200; reaching the cap emits `auth.sms.limit_reached` once per hour and a warning log line; second-step codes are neither counted nor paused.
- The fresh-session check of `updatePhoneNumber` runs before the code is read, with the same window as the address change.
- The per-number count of ten minutes reads every code made in that window that did not sign anyone in, codes ended by wrong tries included.
- The client-address header the phone routes read is removed from every incoming request, whatever its path.
- Confirming a number taken by another account answers 409; any other store failure while confirming answers 500 through the sanitized error.
- Turning the texted factor on answers the account's backup codes.

### Implementation References

- **Schema**: `src/domain/models/app/auth/strategies/strategy.ts` (`PhoneStrategySchema`), `src/domain/models/app/auth/two-factor.ts` (`phone`)
- **SMS gateway**: `src/domain/models/process-env/sms-gateway.ts`
- **Second factor**: `two-factor-auth.md`
- **E2E Spec**: `specs/authentication/phone-sign-in.spec.ts`
