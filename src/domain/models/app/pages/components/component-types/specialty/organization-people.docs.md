# Organization People

> The `organization-people` component: who belongs to a customer organisation, where its owner invites, changes roles and removes, and a member may leave.

Use when the person asks: "let my customers manage their own team", "a page where the owner invites her colleagues", "show who has access to this customer's space", "how does somebody leave an organisation?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: { creation: staff } # {} is enough
pages:
  - name: people
    path: /people
    access: { require: ['organization:member'], redirectTo: /login } # owners too
    components: [{ type: organization-people }]
```

The component has no option of its own. It takes `props` (such as `className`), `classes` and `visibility`, as every component does.

## What each reader sees

- **An owner**: the people, an Invite button, a menu on each person, and a tab with the invitations still waiting.
- **A member**: the people and a Leave button. Nothing on her page tells that somebody is invited.
- **A visitor, a guest, or somebody who works in no organisation**: nothing is drawn. An administrator who joined none is in this case.
- **A program that opens the page with an API key**: nothing is drawn, whoever holds the key.

Owners come first, then names in order, 50 at a time with a button to load more.

## What an owner does

- **Invite**: an address and a role. The link sent opens `/join-organization`.
- **Send again or cancel an invitation**: sending again ends the link of the earlier email. Cancelling sends no email.
- **Make an owner, make a member, remove**: from the person's menu. Each asks first.
- **Leave**: the only owner is asked to name another one first, then presses Leave again. Whoever left lands on `/choose-organization`.

## Constraints

- Refused: the component in an app without `auth.organizations`. Add `organizations: {}` under `auth`.
- Invitations need email: see **Environment Variables: Email**. When none is set up, or the mail server refuses the message, the invitation is made all the same and the page says that its email was not sent. The log says why; with no email set up it holds the link too, on a local address only. Set email up, then press Resend.
- The dialog keeps the address and says why when it is refused: not a whole address, already in the organisation, the organisation is full, or too many invitations in a short time. An address outside `auth.allowedEmailDomains` is refused in a sentence that names its domain.
- An owner who was made a member meanwhile changes nothing: a message says so and she sees a member's page.
- `dataSource: { auth: members }` is another list: every account of the app, for its administrators.
- Its words follow the page's language, in English and French. Rename them in `languages.translations` under `sovrium.organizations.people`, `.invite`, `.invitations`, `.failed` and `.role`, such as `sovrium.organizations.people.title`.

## Prove it live

Signed in as an owner, open `/people` and invite `lea@example.com`: the Invitations tab counts one more. Signed in as a member, the same page has neither the Invite button nor that tab.

## Related use cases

- **Organization Members**: the routes, how long a link lasts, and the most people one may have.
- **Organization Switcher**: change from one organisation to another.
- **GDPR & Privacy**: what the only owner reads when she deletes her account.
