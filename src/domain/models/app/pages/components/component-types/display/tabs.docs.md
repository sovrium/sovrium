# Tabs

> The `tabs` component: panels behind triggers, each tab with its own address, and only the open panel read and sent.

Use when the person asks: "split the client page into Summary and People tabs", "link straight to the People tab", "open the board tab on a big screen", "underline the tabs".

## Operation

No operation ships for this yet: edit the config below.

## Config

`panels` declares the tabs; `children` holds their bodies, in the same order. A panel's `body` string needs no child. Reference: shadcn/ui Tabs.

```yaml
pages:
  - name: organisation
    path: /organisation
    query:
      tab: { default: summary, enum: [summary, people] }
    components:
      - type: tabs
        defaultTab: $query.tab # each tab gets its own address
        tabsVariant: line # underlines the triggers
        panels:
          - { id: summary, label: Summary, body: 'Headline figures.' }
          - { id: people, label: People, body: 'Who is on the account.' }
```

<!-- sovrium:options type:tabs depth=3 -->

## Constraints

- With `$query.tab`, `/organisation?tab=people` opens People, Back walks the tabs, and only the open panel is read and sent. Opening another tab asks for that panel alone.
- A literal `defaultTab` ships every panel, so switching never waits.
- Opened while the app is busy, a tab keeps the page as it is with an « Updating paused » mark, and asks for its panel again once the wait the server gave has passed.
- `responsive: { md: { defaultTab: board } }` opens another tab from 768 px up.
- `layout: fill` lets a `table` with `layout: fill` inside a panel scroll on its own. It needs an ancestor with a set height.
- A `body` is shown as text, markup included.
- Refused at startup: `panels` and `children` of different lengths. Once one panel needs a component, every panel needs a child.
- Give a panel an explicit `id` when its `label` is a `$t:` key, so its address does not move with the language.
- Refused: `type: tab-panel`. Move each panel's id, label, description, disabled and body into `panels`, and its children into the parent's `children`, in order.

## Prove it live

Open `/organisation?tab=people`: the People tab is selected. Click Summary: the address becomes `?tab=summary`, and Back returns to People.
