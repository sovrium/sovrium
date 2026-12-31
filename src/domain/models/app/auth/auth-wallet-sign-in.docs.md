# Wallet Sign-in

> Sign people in with a signature from their Ethereum or Solana wallet, checked by the server, without an email address.

Use when the person asks: "connect with MetaMask", "sign in with a crypto wallet", "log in with Solana".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies:
    - { type: emailAndPassword }
    - { type: wallet, chains: [ethereum, solana], ethereumChainIds: [1, 8453], allowSignUp: true }
```

A person signs a short message the app prepares, and the server checks the signature. Get a nonce, have the wallet sign a message holding it, and send both:

```text
POST /api/auth/wallet/nonce      { "chain": "ethereum" }
POST /api/auth/sign-in/wallet    { "chain": "ethereum", "message": "<EIP-4361 message>", "signature": "0x…" }
```

Ethereum signs an EIP-4361 message with `personal_sign`; Solana signs a Sign-In With Solana message with Ed25519, in base58. A wallet account is named after its address and gets no mail until its owner confirms an email address.

## Constraints

- It needs `BASE_URL`. Without it wallet sign-in is off and the start log says so; it answers only in `sovrium dev` at `localhost`, not `127.0.0.1`.
- The message must name this app's host and an address of this app, carry an unused nonce from the app, be at most five minutes old and, for Ethereum, name a chain id in `ethereumChainIds`.
- A contract wallet is not accepted: its signature can only be checked on chain.
- A failed check, and an unknown address while sign-up is closed, get the same answer.
- Each route takes 20 requests per client address in the rate-limit window.
- A Solana message may name its cluster (`mainnet`, `devnet`, `testnet`, `localnet`) on a `Chain ID` line.

## Prove it live

`POST /api/auth/wallet/nonce` with `{ "chain": "ethereum" }` answers a nonce; a message signed over it and sent to `/api/auth/sign-in/wallet` opens a session named after the address.

## Configuration

<!-- sovrium:options WalletStrategySchema -->
