# Action Types: Data Transformation Actions

> **Feature Area**: Automations - Data Transformation Actions
> **Schema**: `src/domain/models/app/automations/actions/data/index.ts`

---

## US-AUTOMATIONS-ACTIONS-DATA: Data Transformation Actions

**As a** developer,
**I want to** configure data transformation actions (set, aggregate, sort, limit, deduplicate, merge, split, compare, lookup, parse and build XML),
**so that** automations can reshape, summarise, reorder, slice, combine, expand, diff, map, read and write XML data between steps without writing code.

### Configuration

```yaml
automations:
  - name: enrich-orders
    trigger:
      type: webhook
      method: POST
    actions:
      # Set — compute a value for downstream steps (steps.<name>.value)
      - name: setGreeting
        type: data
        operator: set
        props:
          value: 'Hello, {{trigger.data.name}}!'
      # Set with named fields — read back as {{<name>.result.<field>}}
      - name: lead
        type: data
        operator: set
        props:
          fields:
            tier: '{{trigger.data.plan}}'
            score: 42
            address:
              city: '{{trigger.data.city}}'
      # Aggregate — sum/avg/min/max/count over a numeric field
      - name: totalRevenue
        type: data
        operator: aggregate
        props:
          input: '{{trigger.data.orders}}'
          function: sum
          field: total
      - name: avgByCategory
        type: data
        operator: aggregate
        props:
          input: '{{trigger.data.products}}'
          function: avg
          field: price
          groupBy: category
      - name: countItems
        type: data
        operator: aggregate
        props:
          input: '{{trigger.data.items}}'
          function: count
      # Sort — reorder records by a field
      - name: sortByDate
        type: data
        operator: sort
        props:
          input: '{{trigger.data.records}}'
          field: createdAt
          direction: desc
      # Limit — keep the first N items
      - name: topFive
        type: data
        operator: limit
        props:
          input: '{{steps.sortByDate.result}}'
          count: 5
      # Deduplicate — drop later records sharing a key
      - name: uniqueEmails
        type: data
        operator: deduplicate
        props:
          input: '{{trigger.data.contacts}}'
          key: email
      # Merge — concatenate, or join on a shared key
      - name: combinedLists
        type: data
        operator: merge
        props:
          left: '{{trigger.data.listA}}'
          right: '{{trigger.data.listB}}'
      - name: joinUserOrders
        type: data
        operator: merge
        props:
          left: '{{trigger.data.users}}'
          right: '{{trigger.data.orders}}'
          joinKey: userId
      # Split — chunk an array into groups of N
      - name: batches
        type: data
        operator: split
        props:
          input: '{{trigger.data.items}}'
          size: 100
      # Compare — diff two arrays by key (added/removed/unchanged)
      - name: detectChanges
        type: data
        operator: compare
        props:
          left: '{{trigger.data.previous}}'
          right: '{{trigger.data.current}}'
          key: sku
      # Lookup — find the first record matching a key-value pair
      - name: findUser
        type: data
        operator: lookup
        props:
          input: '{{trigger.data.users}}'
          key: email
          value: '{{trigger.data.targetEmail}}'
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                 | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DATA-SET-001         | Data set action exposes a template-resolved value as steps.<name>.value                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-DATA-SET-002         | Data set with named fields exposes each field to later steps as <name>.result.<field>, a lone reference and a literal keeping their type                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-DATA-SET-003         | Validate refuses a data set step holding both value and fields, or neither, naming the rule                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-DATA-SET-004         | Validate refuses a field name that is not identifier-safe or is the reserved name result, and an empty fields map, naming each                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-DATA-SET-005         | A field holding an object or a list is read one level down, as <name>.result.<field>.<key> or .<index>                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-DATA-SET-006         | Inside a loop each iteration computes its own fields, and a later step of the same iteration reads that iteration's values                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DATA-AGGREGATE-001   | Data aggregate action computes sum/avg/min/max over a numeric field                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-DATA-AGGREGATE-002   | Aggregate with groupBy returns per-group results                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-DATA-AGGREGATE-003   | Count function works without a field; other functions require field                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-DATA-SORT-001        | Data sort action reorders records by a field and direction                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DATA-LIMIT-001       | Data limit action truncates an array to the first N items                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-DATA-DEDUPLICATE-001 | Data deduplicate action removes records with duplicate key values                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-DATA-MERGE-001       | Data merge action concatenates two arrays                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-DATA-MERGE-002       | Data merge action joins two arrays on a shared joinKey                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-DATA-SPLIT-001       | Data split action divides an array into chunks of the specified size                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-DATA-COMPARE-001     | Data compare action returns added, removed, and unchanged buckets                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-DATA-LOOKUP-001      | Data lookup action finds the first record matching a key-value pair                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-DATA-XML-001         | Data parseXml reads a document into data: elements as keys, attributes prefixed @, repeated elements and listed paths as lists, and text kept as text                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DATA-XML-002         | Data parseXml refuses a document holding a DOCTYPE, an expanding entity or one reading a file alike, failing the step by name and expanding or reading nothing                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-DATA-XML-003         | Data parseXml refuses a document larger than maxBytes, one nested deeper than 100 levels, and malformed XML, failing the step by name and the limit it hit                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DATA-XML-004         | Data buildXml writes data as a compact document under its root, keys prefixed @ as attributes, #text as text and lists as repeated elements, which parseXml reads back                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-DATA-XML-005         | Data buildXml escapes every text and attribute value, so a value cannot close an element or add one, and a key that is not an XML name fails the step, naming it                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-DATA-XML-006         | Data parseXml reads a CDATA opener written inside a comment or a processing instruction as part of it, keeping the elements around it, while a real CDATA section still reads as text                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DATA-XML-007         | Data parseXml refuses a document holding more than 100000 elements and attributes together, failing the step by name and the bound, while one under it is read                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-DATA-XML-008         | A control character XML forbids, raw or as a character reference, fails data parseXml naming the step and its code point, and fails data buildXml naming the key, while tab and line feed are kept                                                        | ✅     |
| APP-AUTOMATION-ACTION-DATA-CSV-001         | Data parseCsv reads a header row and quoted fields holding commas, line feeds and doubled quotes, across CRLF lines and a byte-order mark, into one object per row, every value kept as text                                                              | ✅     |
| APP-AUTOMATION-ACTION-DATA-CSV-002         | Data parseCsv with `header: false` answers each row as a list, reads a semicolon export, and pads a short row with empty text                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-DATA-CSV-003         | Data parseCsv refuses a quote never closed, a row longer than its header, an empty or repeated header and a header named `__proto__`, naming the row or column and quoting no value                                                                       | ✅     |
| APP-AUTOMATION-ACTION-DATA-CSV-004         | Data parseCsv refuses text past `maxBytes`, more rows than `maxRows` and a control character by its code point, and validate refuses a `maxRows` above 100000                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-DATA-CSV-005         | Rows read by parseCsv feed a loop that creates one record per row, and under a low SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES a parse whose rows pass it fails the step naming the variable                                                                 | ✅     |
| APP-AUTOMATION-ACTION-DATA-SPLITOUT-001    | Data splitOut turns each order into one item per line item, under the name `as` gives, carrying the order's fields by default, only those `keep` lists, or none                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DATA-SPLITOUT-002    | Data splitOut yields nothing for an absent or empty list, reads a single value as one element, and fails naming the bound when more than `maxItems` items would come out                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-DATA-LINEITEMS-001   | Data lineItems zips comma-separated text and lists into one object per position, as long as the longest, a missing position read as empty text                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-DATA-LINEITEMS-002   | Validate refuses a lineItems field named `result`, `__proto__` or starting with a digit, and a zip of more than 10000 positions fails the step naming the bound                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DATA-AGGREGATE-004   | Data aggregate with `function: collect` answers the list of a field's values, per group under `groupBy`                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-DATA-CSV-006         | Data parseCsv stops at the row that would take its output past SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES, a short row counted at the header's width, and fails naming that row and the variable                                                            | ✅     |
| APP-AUTOMATION-ACTION-DATA-SPLITOUT-003    | Data splitOut sizes its output before building any item and fails naming the input item at which it would pass SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES, and the variable                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-DATA-MERGE-003       | Data merge joins on a key each list names its own way through rightKey, keeping every left record by default, only the pairs with keep matches, and also the unpaired right records with keep all                                                         | ✅     |
| APP-AUTOMATION-ACTION-DATA-MERGE-004       | Data merge with multiple all makes one record per matching pair, and a record lacking the join field, or holding null or empty text there, matches nothing                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DATA-MERGE-005       | Data merge by position merges the record at each position of one list with the one at the same position of the other, as long as the left list by default, the shorter with keep matches and the longer with keep all                                     | ✅     |
| APP-AUTOMATION-ACTION-DATA-MERGE-006       | Data merge after a branch reads the list of a step its branch did not run as an empty list, so keep all answers the records of the branch that ran and no text item                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-DATA-MERGE-007       | Data merge stops at the left record whose pairs would take its output past SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES and fails naming it and the variable, and validate refuses by position beside a joinKey, and keep, rightKey or multiple without a key | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/data/set.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/aggregate.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/sort.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/limit.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/deduplicate.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/merge.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/split.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/compare.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/lookup.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/parse-xml.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/build-xml.ts`
- **Schema**: `src/domain/models/app/automations/actions/data/parse-csv.ts`, `split-out.ts`, `line-items.ts` (DEC-1400)
- **Runtime handlers**: `src/application/use-cases/automations/action-handlers/data.ts`
- **XML library**: `fast-xml-parser` 5.12.0 (ADR-061); it parses with `processEntities: false`, a DOCTYPE and the byte bound are checked before parsing, and the depth while parsing

### Reading and writing XML (`XML-001` … `-008`)

Make and n8n read an XML payload into data and write XML from data: a supplier's order, an invoice for an accounting package, a public-sector feed. `data/parseXml` takes `xml`, usually a template, and outputs `{ result }`, the document as data:

- an element is a key, and an element repeated under the same parent a list;
- an attribute is a key prefixed `@` (`@id`), and the text of an element that also carries attributes is `#text`;
- `arrayPaths` names the dot paths always read as lists (`order.item`), so an order with one line reads like one with ten;
- text stays text: `01234` is the string `01234`, never the number 1234; the XML declaration is not part of the data.

The document is untrusted input, so three things are refused, each failing the step by name and keeping nothing of the document in its output. A document holding a **DOCTYPE** is refused whatever it declares: no entity is ever expanded or fetched, which closes the billion-laughs expansion and the external entity that reads a file of the host or calls an internal address. A document larger than `maxBytes` (default 1 MiB, at most 10 MiB) is refused before it is read, and one nested deeper than 100 levels while it is read. Malformed XML fails the step too. A document holding more than 100,000 elements and attributes together is refused before it is read, however small its text, since a wide document of tiny elements costs memory its size does not show. A control character XML forbids (anything below U+0020 but tab, line feed and carriage return), raw or written as a reference such as `&#8;`, is refused naming its code point rather than stripped, which would change a value silently. A CDATA opener written inside a comment or a processing instruction is part of that comment or instruction, so the elements around it are read (Amendment A1 of DEC-1371).

`data/buildXml` takes `value` (an object, or a template rendering to one, whose strings are templates), `root` and `declaration` (default `true`), and outputs `{ result }`, the XML text, compact and in the order the data gives, with the same conventions read in reverse. Every text and attribute value is escaped, so a value from a form or a webhook can never close an element or add one, and a key that is not an XML name fails the step, naming it; a value or key holding a forbidden control character fails it too, naming the key. Decision: DEC-1371.

```yaml
automations:
  - name: invoice-supplier-order
    trigger:
      type: webhook
      method: POST
    actions:
      - name: readOrder
        type: data
        operator: parseXml
        props:
          xml: '{{trigger.data.body.xml}}'
          arrayPaths: [order.item]
      - name: writeInvoice
        type: data
        operator: buildXml
        props:
          root: invoice
          value:
            '@issued': '{{trigger.data.body.date}}'
            customer: '{{readOrder.result.order.customer.name}}'
            line: '{{readOrder.result.order.item}}'
```

### Lists: CSV text, splitting out and line items (`CSV-001` … `LINEITEMS-002`)

Zapier's Formatter turns CSV text and comma lists into line items, and n8n's Split Out and Aggregate turn one item holding a list into many and many back into a list. Four operators do the same here (DEC-1400):

| Operator    | Props                                                                             | Output                       |
| ----------- | --------------------------------------------------------------------------------- | ---------------------------- |
| `parseCsv`  | `csv`, `header?` (true), `delimiter?` (`,` `;` tab `\|`), `maxBytes?`, `maxRows?` | `{ result, count, columns }` |
| `splitOut`  | `input`, `field`, `as?`, `keep?` (`all`, `none` or names), `maxItems?`            | `{ result, count }`          |
| `lineItems` | `fields` (name → list or text), `separator?` (`,`)                                | `{ result, count }`          |
| `aggregate` | `function: collect`, `field`, `groupBy?`                                          | the list of `field`'s values |

- **CSV is read as RFC 4180** (quoted fields may hold the delimiter, line feeds and doubled quotes; CRLF or LF lines; a leading byte-order mark dropped) and **every value stays text**, a leading zero included.
- **CSV is untrusted, so it is refused rather than guessed**: past `maxBytes` (default 1 MiB, at most 10 MiB), more rows than `maxRows` (default 10000, at most 100000, counted while reading), more than 1000 columns, a quote never closed, a row longer than its header (a shorter one is padded with empty text), an empty or repeated header name, a header named after a built-in object property (`__proto__`, `constructor`, `prototype`), or a control character other than tab, line feed and carriage return. Each refusal names the step, the row or column by number and the bound or the code point, and never quotes a value.
- **`splitOut`** reads `field` as a dot path inside each item; an absent field or an empty list yields nothing, and a single value reads as one element. At most `maxItems` (default 10000, at most 100000) items come out.
- **`lineItems`** zips by position, as long as the longest list; a field name follows `set`'s rule (a letter or underscore first; `result` reserved). At most 10000 positions.
- Each step's output is held to `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`, so a CSV under its own bounds still fails if what it becomes passes that one.
- **`parseCsv` and `splitOut` measure that bound while they build** (DEC-1421 point 1): `parseCsv` stops before the row that would pass it, a short row counted at the header's full width, and names that row; `splitOut` sizes its whole output before building any item and names the input item at which it would pass. Both name the bound and the variable. An author narrows with `maxRows` and `maxItems`; the bound itself is the operator's.
- **Unit contracts** (`csv-service.test.ts`, `list-service.test.ts`), which an E2E cannot measure: at the default bounds, 1 MiB of one-character rows under a 1000-column header, and one item carrying a large field into 10000 elements, are each refused within one second, having built no more than the bound's worth of output.

```yaml
- name: readStock
  type: data
  operator: parseCsv
  props: { csv: '{{trigger.data.body.export}}', delimiter: ';' }
- name: eachLine
  type: data
  operator: splitOut
  props: { input: '{{trigger.data.body.orders}}', field: lines, as: line, keep: [reference] }
```

### Joining two lists (`MERGE-003` … `-007`)

n8n's Merge node joins the items of two branches by a matching field, by position, or keeps everything, and says what several matches make. `data/merge` concatenates two lists, or joins them on one shared field, keeping every left record with its first match; these props, all optional, choose the rest of that shape (DEC-1445):

| Prop       | Values                             | Meaning                                                                                                                                            |
| ---------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `joinKey`  | a field name                       | the left records' field to join on                                                                                                                 |
| `rightKey` | a field name, `joinKey`            | the right records' field, when the two lists name it differently                                                                                   |
| `by`       | `key`, `position`                  | `position` pairs the records at the same place in each list, and takes no `joinKey`                                                                |
| `keep`     | `left` (default), `matches`, `all` | every left record enriched when paired; only the pairs; the pairs, the lone left records, then the right records nothing paired with, as they came |
| `multiple` | `first` (default), `all`           | with a key, the first matching right record, or one record per matching pair in the right list's order                                             |

- **A missing key matches nothing.** A record lacking the join field, or holding `null` or empty text there, pairs with no record; it stays alone under `keep: left` or `all`. Values are compared as they are (the number `7` is not the text `7`).
- **Joins are linear.** The right list is indexed once by its key; no join compares every pair. **Unit contract** (`list-service.test.ts`): 50,000 left and 50,000 right records with distinct keys join in under one second, and the index holds one entry per distinct key.
- **The output is measured while it is built** against `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`, as `parseCsv` and `splitOut` are (DEC-1421 point 1): `multiple: all` can make many records from one, so the step stops at the left record whose pairs would pass the bound and fails naming it (`item 2`) and the variable, keeping nothing.
- **A merge after a branch** reads the list of a step its branch did not run as an empty list, so `keep: all` over two branches answers the records of the branch that ran (`MERGE-006`).
- **Merging a pair**: the right record's fields are written over the left's. By position, a record that is not an object (a number, a text) fails the step naming its list (`left` or `right`) and position.
- `validate` refuses `by: position` beside `joinKey`, `by: key` without one, and `keep`, `rightKey` or `multiple` with nothing to join on, naming the prop.

```yaml
- name: ordersByCustomer
  type: data
  operator: merge
  props:
    left: '{{customers.result}}'
    right: '{{orders.result}}'
    joinKey: id
    rightKey: customerId
    keep: all
    multiple: all
```

### Implementation Notes — named fields (DEC-749)

- `props` takes exactly one of `value` (one template string, output `{ value }`) and `fields` (a map of name → value, output = the resolved map itself).
- A field value is resolved like any other own prop: a lone `{{path}}` keeps the type of what it names, interpolated text makes a string, a number / boolean / null is kept, and a list or object is walked with its strings resolved.
- Names: `^[A-Za-z_][A-Za-z0-9_]{0,63}$`, and `result` is reserved because the run exposes every step output under a `.result` alias and passes an output that already holds `result` through unaliased. Uniqueness is structural: a map holds a name once (a duplicated YAML key is last-wins at parse time, before the schema sees it).
- The rule is a check on `props`, not a key schema on the record, because an Effect `Schema.Record` silently drops an entry whose key fails its key schema.
- **Inspiration**: n8n Edit Fields (Set) — `assignments.assignments[]` of `{ name, value, type }` with types string, number, boolean, array and object, and the older `values.{string,number,boolean}[]`; Make Set variable (`util:SetVariable2`, `{ name, value, scope }`) and Set multiple variables (`util:SetVariables`, `variables[]`); Zapier has no named-variable step (Formatter transforms one value, Storage persists across runs, which Sovrium's `state` actions cover).
- **E2E Specs**: `specs/automations/actions/data.spec.ts`
