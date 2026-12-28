# Drawing Your Own Organization Page

> A page of yours reads from the routes of an organisation what it has to say: where to go after a choice, how many invitations wait, why an act was refused.

Use when the person asks: "I want my own menu to change organisation", "tell the owner why the invitation was refused", "show how many invitations are waiting", "let each person see her own API keys".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true
  organizations: { creation: staff }
pages:
  - name: home
    path: / # where a choice leads when the page left does not open
    components: [{ type: text, element: h1, content: Welcome }]
  - name: jobs
    path: /jobs
    access: authenticated
    components: [{ type: text, element: h1, content: Jobs }]
```

Four parts exist ready-made: the menu to change organisation (**Organization Switcher**), its people (**Organization People**), its name, data and closing (**Organization Settings**) and its keys (**Organization API Keys**).

## What an answer holds

- `POST /api/organizations/active` with `{ "organization": "<id>", "page": "/rates" }`, the path she is on: `opens` is where to send her next. It is the same page when it opens for her there and its declared path names no record (`/jobs`, never `/jobs/:id`); else `auth.landingPath`, or `/`. Without `page`, no `opens`.
- `GET /api/organizations/<id>/members`: for an owner, `waitingInvitations` is how many nobody has answered, those past their date left out. A member's answer has no such key.
- `GET /api/organizations/<id>/invitations?limit=&offset=`: the first to run out first, with the `total`. `limit` is 1 to 100; without it, every one.
- `POST /api/organizations/<id>/invitations`: `mailed` is `false` when the message did not leave, because the app has no email or its mail server refused. The invitation is made all the same; invite the address again to send another.
- `GET /api/organizations/<id>/api-keys?holder=me`: her own keys there, for any of its people. Each key has its `holder` (an address) and `holderName`, `null` when her account has no name.

## What a refusal says

Read `reason`, never the sentence:

- Inviting, `400`: `domain`, an address outside `auth.allowedEmailDomains`. One that is not whole has no `reason`.
- Inviting, `409`: `already-member` or `full`.
- Inviting, `429`: `address` (this address was sent several) or `inviter` (this owner sent many). `Retry-After` holds the seconds to wait.
- Leaving, removing or changing the last owner, `409`: `last-owner`.
- Choosing an organisation, `404`: `closed`, to somebody who belonged to it when it closed, until it is erased. Without a `reason`, it is any other she may not work in.
- Deleting her account while she alone owns open organisations, `409`: `last-owner`, with the `id` and `name` of each in `organizations`.

What a page sends after she chose another organisation in another tab saves nothing and answers `409` with `"error": "organization_changed"`:

- A form shows a band above its fields: go back to the first and keep what she typed, or start again in the second. Any other change shows a sentence she closes.
- `organization` is the one she works in now (`null`: none), `drawnIn` the page's (`null` once she left it or it closed), each with `id` and `name`. `band` holds the band's words.
- A script of the page that sent it with `fetch` reads an empty `message`: the page has said it.
- A form sent without the page's script is refused too. A request from a program or a key is not, nor is a page's count of a visit or a click.

## Constraints

- A `page` of another site answers `400`, and she stays where she was. Send a path that starts with `/`.
- `holder` takes `me` alone; another value answers `400`. Without it, a member gets `404`.
- An API key and a connected client get `404` from all of these routes.

## Prove it live

Signed in as a member of two organisations, send her choice with `"page": "/jobs"`: the answer holds `"opens": "/jobs"`. Send it with the path of a record: `opens` is `/`.
