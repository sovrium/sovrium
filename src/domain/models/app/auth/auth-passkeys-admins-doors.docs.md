# What Asks for an Admin's Passkey

> Every place where an administrator signed in with only her password, or using an API key, is refused or shown less once passkeys are required of her.

Use when the person asks: "why does my admin key get a 404 since we turned passkeys on", "why can I only reject this request", "the assistant no longer creates accounts for me".

## Operation

No operation ships for this yet: edit the config below. Setting it up: **Passkeys for Administrators**.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  passkeys: { requireForAdmin: true }
```

The passkey is asked for what she does, not for an address: opening an account, giving a role or a grant, banning and registering an application ask for it wherever she does them. Members notice nothing.

## Constraints on what is refused

Each of these answers `404` to a password session and to every API key, whichever session created the key:

- the console, `/api/admin/*` and `/api/auth/admin/*`: accounts, roles, invitations;
- the member and invitation lists under `/api/account/lists`, managing groups and reading their members;
- record grants (`user_access`), a table's webhooks and their delivery log, clearing somebody's two-step lock, the people who connected an account, the analytics reports;
- the held calls of an agent whose `permissions.trigger` is `none`, and rebuilding the knowledge;
- making an invite link where `auth.inviteLinks.creators` is not set, and starting a scheduled automation by hand;
- the API reference, the preview of a draft form, connecting an account to Sovrium Cloud;
- an agent that holds a `computer.*` tool: chatting with it, running it or reading it. The list of agents leaves it out;
- a past conversation with an agent that holds a `computer.*` tool, or that used one in it: the list leaves it out, reading it answers `404`, and no other agent is sent what it said. A question such an agent asked answers `404` too.

Registering an application people sign in to (**OAuth Clients**), changing it, changing its secret or deleting it answers `401` to a password session and `404` to an API key. She still reads her own list.

## Constraints on what is narrowed

- automation runs: she keeps the runs she started by hand and those whose approval names her, `all-admins` included, and reads people's addresses masked in them;
- what a run she starts tells her: people by name with no address, a failure as a member is told it;
- a page that draws a form's answers: without the form's questions;
- invite links: she keeps the ones she made;
- access requests: she sees her own and decides none through the API;
- automation approvals: only those that ask her, `all-admins` included, never a vote among other people;
- what she asks an agent: an `auth.*` call, which opens accounts, gives roles or bans, is refused as it is to a member, and nothing is held;
- an agent's `auth.*` call already held, and any call held by an agent with a `computer.*` tool: she only rejects it, whoever asked for it. Approving answers `403` and the call stays pending;
- an agent's other held calls: she decides what any member may, such as a record write from her own chat, and only rejects her own emails, web requests and file calls; none held in somebody else's chat;
- an agent's schedule she starts by hand: it runs, and an `auth.*` call it makes is refused;
- her own data export: without her conversations with an agent that reads the server's files, and it says so (**Exporting a User's Data**);
- a chat that goes on after she approves a call or answers a question: it has the powers of the session she did it from;
- the activity feed, the people directory and a record's history: read as a member reads them, so without who a record was shared with. The list of a record's current shares stays;
- `/api/health`: status, version and `?probe=db` answer everyone; the detail is left out.

## Constraints on what does not change

- The app's own tables, actions and automations, by password and by API key.
- What an automation does. If one opens accounts, gives roles or bans, restrict who may start it: set `requiredRole` on its trigger.

## Prove it live

Signed in by password, an admin gets `404` from `/api/auth/admin/list-users`; signed in with the passkey, she gets the list.
