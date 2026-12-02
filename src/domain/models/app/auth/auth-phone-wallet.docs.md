# Phone & Wallet Sign-in

> Sign people in with a code texted to their phone, or with a signature from their Ethereum or Solana wallet, without an email address.

`phone` texts a one-time code through your SMS gateway. `wallet` checks a signature from an Ethereum or Solana wallet. Neither needs an email address.

```yaml
auth:
  strategies:
    - type: emailAndPassword
    - type: phone
      allowSignUp: true
```

## Phone sign-in

Point Sovrium at your gateway and the calling codes you may text:

```bash
SMS_GATEWAY_URL=https://sms.internal.example/send
SMS_ALLOWED_COUNTRY_CODES=33,32
```

The client asks for a code, then gives it:

```text
POST /api/auth/phone-number/send-otp   { "phoneNumber": "+33612345678" }
POST /api/auth/phone-number/verify     { "phoneNumber": "+33612345678", "code": "123456" }
```

A right code signs in the account holding that number. With sign-up open, an unknown number gets a new account named "Member". A code lasts 5 minutes and three tries.

To add a number to their account, a signed-in person verifies with `updatePhoneNumber`. Their email address is told, without the number.

```text
POST /api/auth/phone-number/verify     { "phoneNumber": "+33612345678", "code": "123456", "updatePhoneNumber": true }
```

:::details When a phone code is refused

- A national number is refused with `400 PHONE_NUMBER_INVALID`. Write `+` (or `00`), the calling code and 8 to 15 digits.
- A number outside `SMS_ALLOWED_COUNTRY_CODES` answers `400 PHONE_NUMBER_NOT_ALLOWED` and is not texted.
- A wrong, used or expired code answers `400 PHONE_CODE_INVALID`.
- Asking always answers `{ "status": true }`. With sign-up closed, an unknown number gets no text.
- One number may ask once a minute and three times an hour from one place, one place ten times an hour, and one number receives at most three codes in ten minutes. Past that: `429 TOO_MANY_CODES` with `Retry-After`.
- A gateway failure answers `503 SMS_UNAVAILABLE` while sign-up by phone is open. When it is closed, the failure is silent: ask again after a minute.
- Adding or replacing a number from a session older than a day (or `session.freshAge`) answers `403 SESSION_NOT_FRESH`. A number another account holds answers `409 PHONE_NUMBER_UNAVAILABLE`.
- An open phone sign-up beside `allowedEmailDomains` stops the server at start.

:::

:::details Phone costs and risks

- The instance sends at most 200 sign-in texts an hour unless `SOVRIUM_AUTH_SMS_PER_HOUR` says otherwise (`unlimited` removes the cap). At the cap, phone sign-in pauses until the hour turns; second-step codes still go out. The console's security events and the server log show it.
- `SMS_ALLOWED_COUNTRY_CODES` is your first defence against texts to expensive destinations.
- Carriers reassign numbers. Whoever holds a number later can sign in to the account that confirmed it. Give important accounts an address and an authenticator, and replace an old number before giving it up.
- A phone account has no address and no password, so no mail and no password reset. Session limits, role network rules, bans and two-step verification apply as for any sign-in.

:::

## Wallet sign-in

A person signs a short message the app prepares, and the server checks the signature. It needs `BASE_URL`.

```yaml
auth:
  strategies:
    - type: emailAndPassword
    - type: wallet
      chains: [ethereum, solana]
      ethereumChainIds: [1, 8453]
      allowSignUp: true
```

Get a nonce, have the wallet sign a message holding it, and send both:

```text
POST /api/auth/wallet/nonce      { "chain": "ethereum" }
POST /api/auth/sign-in/wallet    { "chain": "ethereum", "message": "<EIP-4361 message>", "signature": "0x…" }
```

Ethereum signs an EIP-4361 message with `personal_sign`; Solana signs a Sign-In With Solana message with Ed25519, in base58.

A wallet account is named after its address and gets no mail until its owner confirms an email address.

:::details When a wallet sign-in is refused

- Without `BASE_URL`, wallet sign-in is off and the start log says so. It answers only in `sovrium dev` at `localhost`, not `127.0.0.1`.
- The message must name this app's host and an address of this app, carry an unused nonce from the app, be at most five minutes old and, for Ethereum, name a chain id in `ethereumChainIds`.
- A contract wallet is not accepted: its signature can only be checked on chain.
- A failed check, and an unknown address while sign-up is closed, get the same answer.
- Each route takes 20 requests per client address in the rate-limit window.
- A Solana message may name its cluster (`mainnet`, `devnet`, `testnet`, `localnet`) on a `Chain ID` line.

:::

## Configuration

<!-- sovrium:options PhoneStrategySchema -->

<!-- sovrium:options WalletStrategySchema -->
