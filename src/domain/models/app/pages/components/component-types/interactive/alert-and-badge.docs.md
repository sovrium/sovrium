# Alerts and Badges

> The `alert` component, a callout the reader must see, and the `badge`: a status word, a live status dot, or a contrast grade.

Use when the person asks: "warn users their trial ends soon", "show a Paid or Unpaid label", "show a pulsing Live dot", "check our text colour passes contrast".

## Operation

No operation ships for this yet: edit the config below.

## Config

Reference: shadcn/ui Alert. Reference: shadcn/ui Badge.

```yaml
pages:
  - name: billing
    path: /billing
    components:
      - type: alert
        alertVariant: warning
        title: Your trial ends in 3 days
        content: Add a payment method to keep your projects.
      - { type: badge, content: 3 unpaid, badgeVariant: warning, href: /invoices }
      - { type: badge, variant: status, status: Live, statusColor: green, pulse: true }
      - type: badge
        variant: contrast # grades two colours at body-text size
        foreground: '--foreground'
        background: '--background'
        threshold: AAA # 7:1; AA (4.5:1) by default
```

<!-- sovrium:options type:alert -->

<!-- sovrium:options type:badge -->

## Constraints on `alert`

- `alertVariant` is `default`, `info`, `warning`, `success` or `destructive`, each with its own icon. The danger tone is `destructive`; there is no `error`.
- `props.dismissible` adds a close button.
- Without `content`, the alert's children are the message.

## Constraints on `badge`

- A badge is a short status word, never a sentence.
- `badgeVariant` paints it: `default`, `secondary`, `destructive`, `outline`, `ghost`, `link`, and the status tones `success`, `warning` and `info`.
- `href` makes it a link, so "3 unpaid" opens those invoices.
- `variant` changes what it draws. `status` is a coloured dot and a label. `contrast` grades two colours, as token names or literals (hex, `rgb()`, `oklch()`, `white`, `black`), at body-text size: `AA` (4.5:1, the default) or `AAA` (7:1).
- A key that belongs to the other `variant` is ignored, with no error.
- A failing contrast pair shows its failure. A colour that does not resolve reads as not measurable.

## Prove it live

Open `/billing`: the warning shows its title and icon, "3 unpaid" links to `/invoices`, and the contrast badge shows its ratio and grade.
