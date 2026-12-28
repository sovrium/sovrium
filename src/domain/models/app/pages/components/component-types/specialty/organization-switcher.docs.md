# Organization Switcher

> The `organization-switcher` component: the customer organisation the reader works in, by name and role, and a menu to work in another of hers.

Use when the person asks: "show which customer I am working for", "let Léa change from one customer to the other", "put the company name at the top of the menu", "add a button to open another organisation".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: { creation: members } # who may open one; staff by default
pages:
  - name: home
    path: / # where a choice leads when the page left does not open
    components: [{ type: text, element: h1, content: Welcome }]
  - name: jobs
    path: /jobs
    access: authenticated
    components:
      - type: sidebar
        header: [{ type: organization-switcher }] # above the links
        groups:
          - label: Work
            items: [{ label: Jobs, href: /jobs }]
```

The component has no option of its own. It takes `props` (such as `className`), `classes` and `visibility`, as every component does.

## What each reader sees

- **She belongs to several organisations**: a button with the name of the one she works in and her role there. It opens a menu of hers, with her role in each and a check on the current one.
- **She belongs to one and may open another**: the same button and menu, with that one organisation.
- **She belongs to one and may not open another**: its name with the app's name under it. Nothing to press.
- **She belongs to one or more and works in none** (she left the one she worked in, was removed, or it closed): a button reading "Choose where to work".
- **She belongs to none, is a guest or is not signed in**: nothing is drawn. An administrator who joined none is in this case.
- **A program with an API key**: nothing is drawn, whoever holds it.

The menu's last line, "Open an organisation", is there only for a reader who may open one. It leads to `/open-organization`, a page Sovrium serves unless the app declares its own there.

- `creation: members`: every signed-in person has the line.
- `creation: staff` or `sign-up`: only an administrator has it.
- A reader who belongs to as many organisations as `AUTH_ORGANIZATIONS_PER_PERSON` allows does not have it.

## Constraints

- Refused: the component in an app without `auth.organizations`. Add `organizations: {}` under `auth`.
- It may be placed several times, such as in the sidebar and in the header of a phone. All name the same organisation, and any of them changes it.
- Choosing another organisation loads one page: the one she was on, without its query, when it opens for her role there.
- From the page of a record (`/jobs/:id`), or a page her role there does not open, she lands on `auth.landingPath`, or `/`.
- One that closed, or that she was removed from, since the page opened is refused when she chooses it. She stays where she was, a message says which, and the menu no longer lists it.
- A choice that gets no answer, or fails, leaves her where she works, and a message asks her to try again.
- The list is read again each time the menu opens. A new name shows then, at the next page load, or at once on a page that also places **Organization Settings**.
- Its words follow the page's language, in English and French. Rename them in `languages.translations` under `sovrium.organizations.switcher.menu`, `.open`, `.choose`, `.gone`, `.goneChoose`, `.removed`, `.removedChoose` and `.failed`, and the roles under `sovrium.organizations.role.owner` and `.member`. Keep `{organization}` and `{current}` in a message that has them.

## Prove it live

Signed in as a member of two organisations, open `/jobs`: the button names one of them. Choose the other: `/jobs` opens again and the button names that one. `sovrium validate` on the same config without `organizations` names the page and the key to add.

## Related use cases

- **Opening an Organization**: who may open one, and the record that describes it.
- **Organization Members**: how an owner invites the others.
- **Drawing Your Own Organization Page**: the routes, for a menu of your own.
