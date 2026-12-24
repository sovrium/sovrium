# Per-language Component Variants

> `i18n` gives one component another text, other props, or no place at all in a given language.

Use when the person asks: "show the French photo on the French page", "hide the free shipping banner on the English site", "translate this button's text", "a different image per language".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported: [{ code: en, label: English }, { code: fr, label: Français }]
pages:
  - name: shop
    path: /shop
    components:
      - type: image
        props: { src: /images/shirt-en.jpg, alt: A white linen shirt on a hanger }
        i18n:
          fr: { props: { src: /images/shirt-fr.jpg, alt: Une chemise en lin blanc sur un cintre } }
      - type: container
        i18n: { en: { hidden: true } } # left out of the English page
        children: [{ type: text, content: Livraison offerte en France }]
```

## Constraints

- Variants are keyed by language code. The exact language matches first (`fr-CA`), then its primary subtag (`fr`).
- `content` replaces the text in that language.
- `props` replace the component's props of the same name, each whole: a `className` is replaced, not added to.
- `hidden: true` leaves the component out of that language's page, its search text and its Markdown copy.
- `hidden` is not access control. A reader who may read the records or the config still reads them.
- Versions before props were honoured accepted `i18n.<lang>.props` and ignored them. After upgrading, those props apply, and a per-language `className` replaces the classes. Review every `i18n.<lang>.props` before upgrading.

## Prove it live

`/fr/shop` shows `shirt-fr.jpg` and the free-shipping line; `/en/shop` shows `shirt-en.jpg` and no banner.
