# Admin Passkeys with Customer Organizations

> With passkeys required of administrators, a password session reads and changes only what its own organisation opens.

Use when the person asks: "why does my admin see one customer only", "why can my admin no longer open an organisation", "the console asks me to sign in with my passkey".

## Operation

No operation ships for this yet: edit the config below. Setting it up: **Passkeys for Administrators**.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  passkeys: { requireForAdmin: true }
  organizations: { creation: sign-up }
```

## Constraints with customer organisations

- Changing a role in an organisation the admin does not own needs the passkey session too. Opening an organisation for somebody else, or one only staff may open, needs the passkey session too. So does giving a new organisation's record a value only staff set: from a password session it answers `404`, as a name the table does not declare does, and nothing is opened. What she does in one she owns does not.
- An administrator signed in by password reads only the organisation she works in, and none when she belongs to none: on the app's pages, through its API and in a request the console sends. Signed in with her passkey, she reads every organisation.
- By password and in no organisation, she is sent to `/open-organization`, which tells her to sign out and sign in with her passkey. Where she may open an organisation, the form stays and says so beside it.
- Her API key and her calendar address prove no passkey: each reads the organisation it names and no other. An AI client connected through OAuth is judged by the session it was allowed from.
- An automation she starts from a password session reads what that session reads, and so does each retry of it, whoever starts the retry. The same holds for an agent's call waiting for an approval. A run started before `requireForAdmin` was set, or whose history keeps no trigger data, reads no organisation when it is retried. An automation that must read every organisation declares `organizations: all`.

## Prove it live

Signed in by password, an admin who belongs to no organisation is sent to `/open-organization`, which tells her to sign in with her passkey; signed in with it, she reads the records of every customer.
