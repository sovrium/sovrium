# Presence

> Show who is online, when each person was last seen, and who is typing, to the roles you name and never to anonymous visitors.

`auth.presence` shows whether a person is online anywhere in the app. Only the roles in `visibleTo` see it. Page presence (`presence: true` on a page) is narrower: it shows who is on that one page.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  presence:
    visibleTo: [admin, member]
    lastSeen: true # keep the time each person last left
    typing: true # show who is writing in a conversation
```

A person is online while one of her pages is open. Readers in `visibleTo` see her status in the user picker of a `user` field (`GET /api/users/directory`), and it updates live as people come and go.

With `typing: true`, a page following one record (a conversation) shows who is writing in it, until that person sends or pauses for a few seconds.

:::details Who never sees presence

- A reader whose role is not in `visibleTo` gets no online status, no last seen and no typing signal.
- An anonymous visitor never gets any of it.
- Last seen is personal data: it is in the person's account export and is deleted with her account.

:::

## Configuration

<!-- sovrium:options AuthPresenceSchema -->
