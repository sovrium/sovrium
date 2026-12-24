# Form Results Summary

> Publish a summary of chosen questions at `/forms/<name>/results`, to an audience you name, with `results`.

Use when the person asks: "show workshop participants the results of the feedback survey", "publish the poll results", "show the average rating to everyone".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: workshop-feedback
    title: Workshop feedback
    path: /feedback
    submitTo: { storeSubmission: true }
    results:
      audience: all # after the form's own gate
      minAnswers: 5 # no figure before then
      questions: [{ name: favourite_session }, { name: overall }, { name: comments, latest: 2 }]
    fields:
      - {
          kind: standalone,
          name: favourite_session,
          inputType: radio,
          options: [{ value: morning }, { value: afternoon }],
        }
      - { kind: standalone, name: overall, inputType: rating }
      - { kind: standalone, name: comments, inputType: long-text }
```

<!-- sovrium:options FormResultsSchema -->

## Constraints

- A choice shows each choice's count and share; a number, rating or scale its average; a text question the words used in at least two answers, and `latest` the newest answers as written.
- It counts accepted answers as stored now, at most the 10,000 newest. After a respondent in the audience sends the form, the confirmation links to the results.
- Refused at load, naming the form and the question: email, link, phone, address, file, signature, grid, ranking and calculation questions; a write-only column, one the audience may not read, or one masked for it; `latest` on a non-text question.
- On a table read row by row, `latest` is refused, and so is any question unless everyone the audience admits reads every row.
- A question not bound to a column is judged by the column `submitTo.mapping` writes it into.
- A form without `results`, a draft, or a visitor outside the audience gets what an unknown form returns.

## Prove it live

After five answers, open `/forms/workshop-feedback/results`: morning and afternoon show counts and shares, and the average rating.
