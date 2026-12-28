# Pages Behind a Capability

> Register a page only when the app declares a capability, such as sign-in or API keys, with `requires`.

Use when the person asks: "only show the API keys page if API keys are on", "hide the team page when there are no groups", "reuse these pages in an app without sign-in".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }], apiKeys: true }
pages:
  - name: api-keys
    path: /api-keys
    requires: [auth.apiKeys] # the page exists only while auth.apiKeys is declared
    components: [{ type: text, element: h1, content: API keys }]
```

## Constraints

- A page whose `requires` the app does not meet is not registered: its path answers `404` and it leaves the sitemap, the command palette and the sidebar.
- A sidebar group left empty by it draws no heading.
- Accepted capabilities: `auth`, `auth.apiKeys`, `auth.twoFactor`, `auth.groups`, `auth.organizations`, `auth.passkeys`, `auth.magicLink`, `auth.oauth`, `auth.sso`, `auth.signUp`, `auth.passwordReset`, `auth.scopeTables`, `tables`, `forms`, `links`, `automations`, `agents`, `buckets`, `connections`, `analytics`, `analytics.full`, `decisions`, `signatures`, `pages`, `components`, `assets.templates`, `design.brand`, `design.voice`, `data`.
- Refused at startup: any other capability name.
- `analytics.full` needs `analytics` with `profile: full`.
- `assets.templates` needs at least one template asset (html, svg, partial, text, docx, xlsx, pptx).
- `design.brand` needs a logo, colour roles, imagery, principles or a zone map.
- `data` needs at least one table, form or bucket. An empty list counts as absent.

## Prove it live

With `apiKeys: true`, `/api-keys` answers `200`; remove it and `/api-keys` answers `404` and leaves `/sitemap.xml`.
