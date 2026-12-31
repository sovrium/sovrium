# Choice Questions

> Picture cards, a Something else choice with a text box, star ratings, and options with a limited number of places.

Use when the person asks: "show the dishes as pictures", "add Other with a text box", "rate the meal out of 7 hearts", "only 12 places in each workshop", "show how many places are left".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: feedback
    title: Your evening
    submitTo: { storeSubmission: true }
    fields:
      - kind: standalone
        name: favourite_dish
        inputType: radio
        options: # an image on every option draws picture cards
          - { value: tagine, label: Lamb tagine, image: /menu/tagine.avif }
          - { value: curry, label: Chickpea curry, image: /menu/curry.avif }
      - kind: standalone
        name: come_back_for
        inputType: radio
        options: [{ value: menu, label: The menu }, { value: prices, label: The prices }]
        other: { label: Something else, maxLength: 120 } # the typed text is the answer
      - {
          kind: standalone,
          name: meal_rating,
          inputType: rating,
          rating: { max: 7, style: hearts },
        }
      - kind: standalone
        name: workshop
        inputType: radio
        options: [{ value: bread, label: Sourdough bread, limit: 12, showRemaining: true }]
```

<!-- sovrium:options FormOtherChoiceSchema -->

<!-- sovrium:options FormRatingSchema -->

## Constraints

- Pictures work on `radio` or `multi-select`; image addresses follow the `coverImage` rules. Refused: pictures on some options only, on a `select` list, or on a ranking.
- `other` refused: on a `select` list, a ranking, a matrix, beside option pictures or `optionsSource`; on a question `submitTo.mapping` writes into a choice column.
- `other` picked with an empty box, or longer than `maxLength` (200 unless set), is refused. Without JavaScript it posts as `__other__` and the box as `<name>.other`.
- A rating draws 3 to 10 stars, hearts or thumbs-up (5 by default) and stores the number chosen.
- `limit` caps how many accepted submissions may choose an option; `showRemaining` prints « 3 left »; a full option shows « Sold out ». A deleted submission gives its place back; a refused one takes none.
- Anyone who can open the form can use up a place: on a public form, `availability.maxSubmissions` bounds it.
- Refused: `limit` on a ranking, a matrix, choices from a table, or a write-only column; `showRemaining` without `limit`.

## Prove it live

Submit the form twelve times choosing Sourdough bread: the option then shows « Sold out ».
