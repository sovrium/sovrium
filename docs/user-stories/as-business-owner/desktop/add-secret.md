# Add a Secret

> **Feature Area**: Desktop - Passwords and keys
> **Role**: Business owner
> **Decision**: DEC-1955, DEC-1856, DEC-1882; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

An app that sends email, takes payments or talks to another tool needs a password or a key. A secret
must never travel through the conversation, where an AI provider would read it and a transcript would
keep it. It is entered on the "Passwords and keys" page, inside Settings, which belongs to each app.
The assistant opens that page itself when a change needs one, and a paste guard catches a key typed
into the chat by mistake. The key of the person's own AI account is not on this page: it belongs to
the Sovrium-wide AI setting (`US-DESKTOP-CHOOSE-PROVIDER`).

---

## US-DESKTOP-ADD-SECRET: Give my app a password or key without putting it in the chat

**As a** business owner,
**I want to** give my app the password or key it needs for another service, in a safe place,
**so that** the app can connect to that service and the secret never ends up in a conversation.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                                     | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —                          | GIVEN a change that needs a secret, WHEN the assistant reaches that point, THEN it opens this app's "Passwords and keys" page in Settings, says which service it is for, and asks for nothing in the chat                                                     | [ ]    |
| —                          | GIVEN a secret entered on that page, WHEN it is saved, THEN the app can use it, and the secret appears in no conversation, no configuration file and no log                                                                                                   | [ ]    |
| APP-DESKTOP-ADD-SECRET-001 | GIVEN a person who pastes something that looks like a key into the chat, WHEN they paste it, THEN it is held on this computer, nothing reaches the AI, and the person is told why; once Passwords and keys exists, they are offered "Open Passwords and keys" | ✅     |
| APP-DESKTOP-ADD-SECRET-002 | GIVEN a person who types something that looks like a key into the chat by hand, WHEN they send it, THEN the same guard as a paste holds it: nothing reaches the AI, and the person is told why                                                                | ✅     |
| APP-DESKTOP-ADD-SECRET-003 | GIVEN an app whose configuration asks for passwords and keys, WHEN the person opens Passwords and keys, THEN each is listed by the service it serves, set or not, and no value is ever shown                                                                  | ✅     |
| APP-DESKTOP-ADD-SECRET-004 | GIVEN a password or key not set yet, WHEN the person enters it and saves, THEN it is kept for this app only, the field is emptied, and the row says it is set                                                                                                 | ✅     |
| APP-DESKTOP-ADD-SECRET-005 | GIVEN a password or key already set, WHEN the person replaces it or removes it, THEN the new value is kept or the value is gone, and the row says which, the value never shown                                                                                | ✅     |
| APP-DESKTOP-ADD-SECRET-006 | GIVEN a key held by the paste guard, WHEN the person chooses Open Passwords and keys, THEN this app's sheet opens with an empty field, and the held key is never carried into it                                                                              | ✅     |
| APP-DESKTOP-ADD-SECRET-007 | GIVEN the real Sovrium application with a store of its own, WHEN the person saves a password for the app, THEN the app's engine starts again with it, and the value is in no file of the app's folder, no log and no conversation                             | [ ]    |
| —                          | GIVEN saved secrets, WHEN the person opens "Passwords and keys" again, THEN each is listed by the service it serves, its value hidden, and can be replaced or removed                                                                                         | [ ]    |
| —                          | GIVEN two apps, WHEN the person opens "Passwords and keys" in one, THEN only that app's passwords and keys are listed, and the AI account's key is not among them                                                                                             | [ ]    |
| —                          | GIVEN a value kept for the app in its own folder, outside Passwords and keys, WHEN the person opens Passwords and keys or removes that value there, THEN the row says the app uses a value, and removing it leaves none in use                                | [ ]    |

### Implementation References

- **Where the value is kept** (DEC-1955 point 4): the shell's `SecretStore` (the operating system's keychain), under the app's id and the variable's name, handed to that app's engine as environment at its spawn; the names come from a read-only answer of the engine. Commands: `app_secrets_list {}` → `[{ name, service, isSet }]`, `app_secret_write { name, value }`, `app_secret_remove { name }`.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/add-secret.spec.ts`): `-003` to `-006`. In the `@desktop-bundle` tier, with a store of the scripted build's own: `-007`.
- **A value kept in the app's folder** (DEC-1958 amendment A3): `sovrium start` also reads the values `sovrium secret set` kept in the project's `.sovrium/secrets.json` when the environment sets none.
- **Related**: `US-DESKTOP-SETTINGS`, `US-DESKTOP-CHOOSE-PROVIDER`.
