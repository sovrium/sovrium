# Upgrade from 0.51: requests that give an access

> What a program, a script or a page of yours must send after Sovrium 0.51, where it calls a route that gives an access, a link or a role: only the names that route knows.

Use when the person asks: "after the update our script gets a 400 when it makes a key", "sign-in from our own page stopped working", "what does 'This request does not take the name' mean?", "which names may I send?".

## Operation

No operation ships for this yet: correct the name in your program, or remove it. The answer says which name and, where one is close, the name to write:

```json
{ "message": "This request does not take the name 'expires_in'. Did you mean 'expiresIn'?" }
```

## What changes

**A request that gives an access is refused when it holds a name its route does not know.** It answers `400` naming it, and nothing is made, changed or sent. A caller the route already refuses gets the same answer as before. The screens of Sovrium, `sovrium login` and the file `sovrium client` writes need no change.

## Check first: sign-in, sign-up, passwords

- Password sign-in: `email`, `password`, `rememberMe`, `callbackURL`. `remember` is refused: write `rememberMe`.
- Password sign-up: the same, with `name`, `image` and the fields your app gives its accounts. Remove a company name or a consent box from this request, and store it through a form.
- Password change: `currentPassword`, `newPassword`, `revokeOtherSessions`. `revokeOtherSession` is refused.
- A form of yours that posts to one of these routes declares only these fields.

## Check next: keys, connections and accounts

- API key: a limit goes inside `scope`, never beside it. `readOnly` is `"scope": { "access": "read" }`, `expires_in` is `expiresIn`, `organizationId` is `scope.organization`. Renaming a key takes no `scope`.
- A program's sign-in (device code): limits go in `key_scope`. `scope` is refused. Sovrium now draws the page that approves it; a page your app declares at `/device` replaces it.
- An Allow from a consent page of your own: `accept`, `access`, `organization`.
- OAuth client an administrator records: `scope`, one text. `scopes` is refused.
- Account an administrator creates: `role`, not `rol` or `roles`. On an update, it goes in `data`.
- Grant change: `record_ids` and `role`, both under `fields`. `recordIds` is refused.

## Check last: links, shares and mails

- Invite link: `expiresIn`, `maxUses`, `allowedEmailDomains`. `expires_in`, `maxUse` and `allowedDomains` are refused.
- Record share: `expiresAt`. `expireAt`, `expires_at` and `fields` are refused.
- Credential request: `expiresIn`. `expireIn` is refused.
- Signed file link: `expiresIn`, `maxSize`, `contentType`, inside each entry of a batch. `expires`, `maxsize` and `mimeType` are refused.
- Short link: `validUntil` for the end, `maxClicks`, `enabled`. `expiresAt`, `max_clicks` and `disabled` are refused.
- View sent by email: `view`. `viewId` is refused.

## What already exists

It keeps the access it has. Look through your keys, links, shares, grants and roles, and correct the ones that differ from what you meant: `GET /api/auth/api-key/list` shows the `scope` of your own keys, and a record's Share dialog shows who holds it.

## Prove it live

Run each of your programs once against the new version: none answers a `400` holding "does not take the name".
