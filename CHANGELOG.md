## [0.53.1](https://github.com/sovrium/sovrium/compare/v0.53.0...v0.53.1) (2026-12-31)

### Bug Fixes

- **build**: build the macOS version again, which kept 0.53.0 from being published

## [0.53.0](https://github.com/sovrium/sovrium/releases/tag/v0.53.0) (2026-12-31)

### BREAKING CHANGES

- **mcp**: correct a wrong change with another change, and go back from History
- **pages**: remove maxEventsPerDay from event calendars
- **tables**: refuse writing a record's own dates
- **pages**: refuse a data component placed in a card
- **tables**: refuse an empty confirm on a bulk action
- **pages**: refuse a design colour the design does not declare
- **auth**: refuse a default role that administers the app

### Features

- **desktop**: go back to before any change from History
- **cli**: remove an app's sample records in one command
- **search**: find a record whatever the accents and capitals of the words typed
- **tables**: say how many rows are done while a file is imported
- **tables**: propose the columns of an imported file from the names the app says they have elsewhere
- **desktop**: pick any of Sovrium's apps on Welcome, and bring your own data into the new one
- **templates**: add social-media, a place to prepare posts you publish by hand
- **forms**: choose several records for a link to several
- **templates**: add a prospecting template that prepares each message and lets you send it
- **templates**: add an invoicing app for a small business
- **automations**: archive the list of files an earlier step returned
- **pages**: give a line typed in one record's grid that record as its parent
- **auth**: keep the records the law asks for when the account that filed them is erased
- **templates**: let an admin clear the last traces of an erased person in the CRM template
- **templates**: keep where an enquiry came from in the CRM template, and erase a person completely
- **templates**: let people delete, bring back and erase in the CRM template
- **templates**: make the CRM template a customer list that says what to do next
- **templates**: a template that takes data from several tools explains each one in its own section
- **tables**: import the same file twice without doubling its records
- **tables**: tie an imported row to the record its cell names
- **cli**: import again from another tool without losing the edits made in the app
- **pages**: create a missing linked record from a record sheet or an edit form
- **cli**: import records into the app's own tables
- **cli**: choose the template a tool's data lands in when starting a project
- **library**: add French e-invoicing with Super PDP
- **desktop**: say in the app's window when an update is ready, and when it fixes a security problem
- **cli**: read the release status from a program with `sovrium update --check --json`
- **admin**: say in the console when a newer Sovrium or a security advisory concerns this instance

### Bug Fixes

- **pages**: drop a dragged card in the column it is held over, on a board that scrolls sideways
- **automations**: open the pictures of a PDF one at a time
- **signatures**: redraw a signature before it enters the signed document
- **automations**: a received email leaves with every run it led to
- **import**: keep every line of a quoted code step a comment
- **automations**: a file reference is judged by the file it is read from
- **connections**: the list of allowed hosts covers SFTP, FTP, SSH and outside databases
- **automations**: a run reads the server's settings from the server's own environment
- **buckets**: purging a record removes the files of its list fields too
- **automations**: a script of a run started by received mail sends nothing outside the app
- **pages**: print nothing for a text that names a field through a link
- **tables**: name a looked-up field in a definition to whom its value is served
- **automations**: answer a page press with its run and the values its page names
- **tables**: count a role held on one record only where a table declares row rules
- **pages**: sign a record only from a signature pad its page shows on that record
- **tables**: read a row rule's moment only at an offset a time zone can have
- **tables**: judge a create or change rule on a date by the day the record keeps
- **pages**: the sitemap lists the record addresses a visitor may read
- **pages**: without sign-in, a page offers only the fields its visitor may write
- **tables**: a field written by signed-in people is written by nobody without sign-in
- **tables**: a role held on one record rules that record
- **pages**: keep a write-only value when a sheet opened from a row is saved
- **pages**: open a sheet on the first click of a row
- **records**: count unread records from one clock on PostgreSQL
- **automations**: answer a script when a call it makes cannot start
- **analytics**: date a page view, click or scan by the app server's clock on PostgreSQL
- **pages**: give a progress bar its accessible name
- **tables**: ask before a change of kind keeps only part of a value
- **tables**: stop before copying a table whose records PostgreSQL hides from the app
- **pages**: a field kept to signed-in readers stays out of what a visitor's list and drawer ask for
- **pages**: in an app with no `auth` block, a page names the fields its visitor may read
- **cli**: make sovrium reload answer for the files saved when it is run
- **tables**: say when a stored field in the place of a lookup, a rollup or a count starts empty
- **tables**: ask before a formula writes over typed values left under its name
- **tables**: compare a link and a record's id by the key of the table they name
- **tables**: compare a plain field with a row rule's value by the type of the field
- **pages**: totals, filters, actions and drawers follow the `read` rule of their field
- **tables**: start a stored field that takes the place of a formula empty, without asking
- **tables**: read the last instant JavaScript names alike in a list and on a record
- **ai**: refuse an automation that sets a value its detail cannot hold
- **ai**: refuse a starting value a detail cannot hold
- **ai**: keep the example of an operation called with nothing
- **tables**: compare a text that looks like a day as the text it is
- **tables**: show a worked-out field under its own name when its table holds a column of that name
- **tables**: keep taking records after a text formula or an autonumber is removed
- **tables**: keep a table's limits in step with its config when it gains or loses its lookups
- **ai**: never repeat a refused value, and say why a detail takes no default
- **automations**: an email to a detail left empty no longer stops the others
- **ai**: remove any detail of an app whose fields declare no id
- **ai**: count the records of a kind of thing renamed while the app is stopped as unknown
- **cli**: name every file an import wrote, and app.yaml only when it changed
- **ai**: tell the assistant what a remembered rule, a scheduled email and a large app hold
- **ai**: say on a card and in an answer exactly what a change does, in French too
- **tables**: ask before a detail people fill in takes the place of a worked-out one
- **ai**: name every choice that left when the choices of a detail change
- **tables**: name each detail that goes once, and count them when their names do not fit
- **config**: keep the values a change drops whenever the database answers
- **cli**: wait for the reload that read a change before saying it is live
- **ai**: show the condition asked for in a refusal, never another one
- **ai**: never set up an email to an address nobody gave
- **ai**: never show the person a call the assistant wrote as text
- **ai**: say so when the assistant stops before the end of a request
- **ai**: read a list sent as text, and give every argument its type
- **tables**: name every detail that goes in the question, whichever change took it out
- **tables**: compare a change with the tables last taken, detail by detail
- **config**: wait once per change for a database that does not answer
- **config**: take out a detail that was the last of its table to have settings
- **ai**: offer an address that opens after a change to the app
- **ai**: send an automation's email to "me", or to the person a record names
- **ai**: take a cron expression as the schedule of an automation
- **tables**: start a field that changes from computed to stored, or the reverse, as a new field
- **tables**: start an app whose table holds a column no field stores, and leave that table as it is
- **tables**: answer a rule alike over a day or a number no one can be shown
- **desktop**: show the values that came back on a page already open
- **tables**: a field that turns from stored to computed, or the reverse, starts with no history of its own, under its name or a new one
- **ai**: offer a new choice wherever the app repeats the choices
- **config**: give what is added a name and a number no saved version of its file had
- **tables**: ask about what a change removes or opens, as the database will take it
- **ai**: give a new page its menu line, its title and the frame of the others
- **pages**: a component on a view is made of the fields that view lists
- **tables**: keep a field's values when it is renamed in the same change as a formula
- **ai**: take a removed page out of the menus, and name the links left to it
- **tables**: the groups of a view are made from the fields the view lists
- **tables**: read a document's text and a long number alike in every rule
- **tables**: start an app on SQLite after a field that defaults to the current moment is added
- **desktop**: say how every going back in History ends
- **config**: ask about the detail a change concerns, whatever the numbers in the file
- **tables**: start empty what is added to an app after something was removed
- **tables**: the history of a record follows a field that is renamed, removed or added
- **tables**: the history of a record lists the details the app has
- **pages**: a component read through a view names the fields its reader may read
- **tables**: match a worked out field however the rule writes its value
- **seed**: number the records a file leaves without a number after the highest
- **tables**: read a formula by the type written for it, or by what the rule holds
- **tables**: read a formula of no known type as the value a row rule names
- **tables**: compare a time of day and a formula read through a link in row rules
- **tables**: start on PostgreSQL when a formula prints a date a function gives
- **tables**: number records of a table that also has a computed field
- **tables**: start on PostgreSQL when two tables read each other without a loop
- **tables**: read a rule on a worked out field the same way in a list and on one record
- **forms**: open a form's own page in the language the reader chose
- **tables**: show the label and the colour of a choice copied from a linked record
- **tables**: tell a rule's refusal in the language the reader is using
- **pages**: say dates, calendars and the names of controls in the page's language
- **tables**: write decimals with the decimal mark of the page's language
- **pages**: write the not-found and error pages in the reader's language
- **pages**: let a link to several records hold several in a record's panel
- **automations**: compare a number as a number in the condition of a record trigger
- **automations**: keep how the condition of a record trigger compares
- **desktop**: open an app from a shared link empty, with its owner making their own account
- **automations**: warn about a value that only looks like a relative date
- **ai**: start an added yes or no at "no", and say which records nobody answered
- **tables**: sort a view by a choice field whose options carry a label
- **tables**: find the records nothing is linked to, or something is
- **ai**: follow a choice written with other capitals in the lists, menus and buttons that name it
- **ai**: read "greater than" and "at least" in a condition, and never answer with another one
- **automations**: find the records due in two days or added this week, as a page does
- **ai**: test a detail the app works out as what it gives, and read "no" as not ticked
- **cli**: keep variables, buckets, words and every other part of an app in a file of its own
- **cli**: tell an AI that writes a config file where each new part belongs
- **cli**: open a bundle as an app in the files every app has
- **ai**: tell apart two kinds of thing shown under the same name
- **cli**: write the first design an import brings in a file of its own
- **cli**: write a page added from a drawing in a file of its own
- **cli**: write each table, page, form and automation an import adds in a file of its own
- **ai**: rename a word everywhere the app shows it
- **ai**: find and change anything by the words the app shows for it
- **cli**: give each thing an AI adds to an app its own file
- **automations**: a run's screenshots in the system bucket are read by whoever reads the run
- **ai**: tell the AI all an app kept in several files holds, in the words it shows
- **tables**: say when a record in the trash holds back a change to a detail
- **tables**: take a removed detail off the pages, forms and automations that name it
- **tables**: start the app after every change an AI edit answers done
- **pages**: answer a press on an account list or a signing page to its reader
- **pages**: fill the names a component template writes inside a list
- **pages**: answer a button's press from the page as its reader is served it
- **import**: name the sheets a file import left out, and say when a table name is taken
- **auth**: say so when no email could be sent, and give the invitation link
- **forms**: offer to save a form for later only when an email can leave
- **pages**: answer a button's press only where the page draws it for that reader
- **pages**: name a board's counts in the language of the page
- **search**: find a name copied from a text that keeps its accents apart
- **desktop**: lead from the chat to the records an import brought in
- **automations**: replay or cancel a run only while its automation still lets her start it
- **pages**: offer a write-only field to whoever may set it when she imports a file
- **desktop**: keep the report of an import on screen until the person opens the app
- **pages**: name only the fields a reader may read on the page of an Import button
- **automations**: hold an automation's own list of starters on page buttons and button fields
- **desktop**: run each app in the computer's own time zone
- **pages**: an edit form waits for a file still being sent before it saves
- **templates**: say on the order that the warehouse is not set up
- **templates**: stop cutting short a post's French title and its AI summary
- **pages**: draw every file a file preview is bound to
- **templates**: stop cutting short the AI summary of a refund and the reorder email
- **pages**: say when a record panel's save loses its connection
- **pages**: keep a record page's totals current when a related record changes
- **pages**: start the automation of a button placed in a component's named slot
- **forms**: accept a hidden link that a reusable component's input fills
- **tables**: show a record page's button in the language of the page
- **tables**: offer an import only the fields a file can fill
- **tables**: import tick boxes as the file marks them and empty cells as no value
- **tables**: read a looked-up date and time as the field it copies
- **tables**: judge a button's condition on a checkbox the same way on every database
- **tables**: delete a record for good though it is linked to several others
- **pages**: save an edit form over a record that already holds several files
- **tables**: judge a rule that reads a formula on the value the write gives
- **forms**: a file sent for a table field opens from the link of its record
- **pages**: a page whose path is written out answers it before one with a parameter
- **pages**: a navigate button on a page bound to one record reads any field of it
- **tables**: a record typed in a grid that reads through a view takes the view's values
- **automations**: an archive keeps every file, even when several share a name
- **account**: an account whose records link to one another is now erased
- **tables**: name the linked record in a CSV export of a link to one record
- **pages**: keep an open dialog or sheet when the page refreshes
- **pages**: judge a button placed straight on a record's page on that record
- **desktop**: say in French that a request could not be finished
- **tables**: announce at the check a number out of its field's bounds
- **pages**: leave out only the row the server has no place for
- **tables**: announce at the check every row an import will refuse
- **pages**: show an option's label in a search list's metadata
- **pages**: translate the body of an alert dialog
- **pages**: offer a sheet's delete and update only to readers who may
- **pages**: ask a button's confirm before any action runs
- **tables**: read the numbers and days of an imported file as the file writes them
- **tables**: keep the accents of a CSV file an older spreadsheet saved
- **tables**: tell names apart by a sign inside a number when importing
- **ai**: stop adding the same figure or chart twice to a page
- **cli**: end a request the desktop builder cannot go on with, and say truthfully why any request failed
- **desktop**: leave the message box empty after a stop that kept a change
- **pages**: count a filter listener placed through a component input
- **pages**: show an option's label in a list's metadata
- **pages**: show translated option labels in a description list
- **pages**: show a translated placeholder on a select
- **pages**: say in the reader's words that an imported value is already taken
- **pages**: name the chosen CSV file when the reader goes back to choose another
- **pages**: import every good row of a CSV, from a dialog that can be used again
- **desktop**: stop asking to resend a request that already changed the app
- **desktop**: keep a request that changed the app out of the message box
- **cli**: never ask to repeat a request that already changed the app
- **pages**: say in plain words what a CSV import does with each row
- **tables**: a rule reading a linked record now holds it until the write lands
- **automations**: a role a table rule exempts now frees the automation that runs as an account holding it
- **cli**: stop blaming a key the person never gave when the AI on their computer refuses
- **cli**: read `--prototype app` as `--prototype=app`
- **cli**: refuse `sovrium init` flags that name a starting point but no value
- **cli**: change an app file whatever YAML layout it is written in
- **cli**: say correctly why an AI stopped in the desktop editor, and what to do next
- **pages**: stop a record picker offering to create a record that exists
- **ai**: ask a Mistral 5 model without a temperature, and leave thinking models more room
- **cli**: read a flag's value after an equals sign as after a space
- **cli**: finish a request after a tapped choice, and say why an AI stopped
- **automations**: continue a browser agent run after an approval on every provider
- **ai**: give AI steps and fields room to answer when the model thinks first
- **desktop**: open every app with its editor when Sovrium reopens
- **desktop**: an app opens only in the window it was opened in
- **desktop**: never signal an engine that has already ended
- **cli**: count a security advisory that gives no version range
- **cli**: refuse what `sovrium update` does not read, before anything runs
- **desktop**: keep a closed window's app from starting again in another window
- **cli**: check for an update, and install nothing, however `--check` is spelled

### Performance Improvements

- **search**: make a long search cost little more than a short one on PostgreSQL

## [0.52.0](https://github.com/sovrium/sovrium/compare/v0.51.0...v0.52.0) (2026-12-27)

### BREAKING CHANGES

- **ai**: an app on Anthropic, OpenAI or Google that names no AI_MODEL calls a newer model by default
- **auth**: with requireForAdmin on, only a session opened with a passkey reaches what only administrators reach; an API key never does
- **auth**: answer 400 to a request that signs in, makes a key or a link, or gives an access when it holds a name its route does not know
- **automations**: refuse an ssh command that reads a variable filled from the run or from $env
- **automations**: refuse {{…}} in the code of a step inside a loop or a branch; pass the run's data in inputData
- **database**: Sovrium needs PostgreSQL 15 or later and refuses to start on an older one

### Features

- **pages**: offer a way on when a form was opened in another organisation
- **auth**: refuse a landing on a page of organisations
- **auth**: draw the page where a person approves a sign-in of the command line
- **admin**: list the people of a customer organisation in the console, name an owner, close it and erase it
- **pages**: list, make and revoke the API keys of an organisation from a page
- **pages**: let an owner rename, download and close her organisation from a page
- **pages**: say why the only owner of an organisation cannot delete her account
- **pages**: draw the people of a customer organisation on a page
- **admin**: download the records of the organisation kept in the list
- **admin**: keep the records of the console to one customer organisation
- **admin**: show whose each record is in the console of an app serving customers
- **pages**: let a person change the organisation she works in
- **auth**: choose or open an organisation when working in none
- **admin**: list the customer organisations in the console and open one
- **tables**: draw the first page of a list of system data with the page
- **auth**: let a program name the key it asks for when it signs in
- **auth**: an administrator signed in by password reads only the organisation she works in, where the app asks for a passkey
- **cli**: say in migrate --check that a PostgreSQL older than 15 is refused
- **cli**: test an automation in one customer organisation
- **automations**: run a stopped run again from the step it was in
- **auth**: keep an organisation's records when the person who filed them is erased
- **automations**: start an automation by the role held inside a customer organization
- **cli**: manage the customer organisations of an app from its host
- **automations**: close and erase a customer organisation with nobody at the keyboard
- **auth**: connect a client to one organisation
- **auth**: let a program's sign-in carry key limits and the organisation it was approved for
- **auth**: hold an API key to the organisation, records and automations it was limited to
- **automations**: name the organization on the record steps of a job
- **tables**: hold a unique value once in each organization
- **tables**: keep the records of each customer organization apart
- **auth**: let the owner of a customer organisation invite, promote and remove its people
- **auth**: open, list, rename and choose customer organisations in an app that declares them

### Bug Fixes

- **ai**: refuse to remove a choice that records still hold in a detail that accepts several choices
- **signatures**: a signed document and its proof are read by the people their request is for
- **ai**: refuse to remove or rename a choice that records still hold, instead of leaving the app unable to start
- **docs**: say that an SQLite app with many past automation runs pauses briefly once after updating to 0.52.0
- **mcp**: show the arguments of an older call to an unknown tool as masked
- **cli**: say which database and role run a PostgreSQL backup before restoring it
- **tables**: keep serving when a config change interrupts an index build
- **account**: answer 500 and keep the account when the app's own database cannot be read for an erasure
- **account**: ask whether an account may go before erasing its outside rows
- **automations**: hold what a script runs in a loop or a branch to the rules of its own calls
- **automations**: judge an argument that begins with - by its origin in every call from code
- **ai**: read the answer of a model that replies with a list of parts
- **automations**: pass a text to a named code action as the text it is
- **account**: an account erased at once takes its rows in an outside database with it
- **ai**: keep an agent's call waiting when the decision on it cannot be saved
- **account**: the AI activity of an account follows it to its new email address
- **admin**: a run whose steps cannot be read shows less of its texts
- **automations**: a run emptied by the erasure of an account is not replayed
- **webhooks**: a delivery about an erased account is not tried again, nor logged
- **account**: an erased account leaves the console search and the approval requests
- **admin**: the console search finds a run by its automation's name and its status
- **automations**: name a record purged just after a run wrote it among those left as they are
- **automations**: undo a run's writes without the people erased since
- **automations**: show no text of a run whose starting data is not kept
- **cli**: give psql and pg_dump the database and TLS mode Sovrium itself opens, and refuse an address they cannot be given
- **cli**: refuse a psql older than version 15 when a PostgreSQL backup is restored
- **buckets**: check every stored file a record or a form answer names on the value it stores
- **automations**: give back the files a run replaced when its writes are undone
- **pages**: keep no drawing of a refused signature, and sign only from a page the signer may open
- **automations**: tell a failed run the way its own page shows it
- **account**: say that nothing was erased when an erasure fails, and record an erasure once
- **cli**: start git, psql and pg_dump from the machine only, on the database Sovrium opens
- **cli**: leave every file a server keeps out of a bundle, wherever its settings put it
- **cli**: keep the right to run of a template's files in a new project
- **ai**: send Anthropic, OpenAI and Google requests their current models accept
- **account**: refuse a write still under way when its author's account is erased
- **agents**: the activity names who decided an agent's call from the account, and nobody once it is erased
- **automations**: a past run shows *** for what a step no configuration names answered
- **automations**: a run shows *** for what started it until it knows which value was the password
- **cli**: keep a restored PostgreSQL dump only when it arrived whole, and say what a stopped restore leaves
- **cli**: judge a bundle asset by the file it leads to and by where a server keeps its files
- **cli**: make the first commit of a new project with no git setting of the person or the machine
- **agents**: a waiting call nobody is known to have asked for reads as rejected and never runs
- **buckets**: remove a file a record lets go of only for a person who may delete it
- **admin**: search the run history's failure text as the list shows it
- **mcp**: keep three stars in the tool-call log for the password an automation's tool was sent or answered
- **agents**: code an agent writes reaches only the actions and tables its tools list
- **automations**: after a wait the steps read the real values, and a replayed step that needs a value the history hides says it is not kept
- **auth**: with requireForAdmin on, what an agent that reads the server's files remembers is recalled only from a passkey session
- **cli**: say at the backup when psql is too old to restore it
- **cli**: name the psql a PostgreSQL restore needs before anything changes
- **buckets**: answer for a bucket somebody may not use as for one that does not exist
- **forms**: hold every file of a form to its size as it arrives
- **tables**: hold a batch write to the number of files a column takes
- **cli**: replay a PostgreSQL dump as SQL only
- **cli**: start the programs init and restore use in a folder of their own
- **cli**: bring back every project file but a server's own, and leave version control folders out
- **ai**: take a file for a chat from the people the chat is for
- **tables**: keep no file of a record create that was refused
- **auth**: with requireForAdmin on, a past conversation with an agent that reads the server's files opens only from a passkey session
- **automations**: show three stars in the run history for the password an account was opened with
- **cli**: leave .sovrium folders and links out of a project made from a template, and refuse a restore that would write uploads over the project
- **agents**: close a call that waits for approval when the account of the person who asked for it is erased
- **agents**: show three stars for the password, the write-only field or the credential of a call an agent holds
- **forms**: take as many files as a field says, and keep none of a refused submission
- **agents**: an account, a role or a ban an agent waits for is approved by an administrator alone
- **cli**: print the code of a sign-in in two halves
- **pages**: keep a button's confirm closed while its request is on its way
- **pages**: fill the record into the request of a button on a page bound to one record
- **auth**: with requireForAdmin on, changing or deleting a registered application asks an administrator for a passkey session
- **tables**: with requireForAdmin on, a record's history names who it was shared with only in an administrator's passkey session
- **agents**: with requireForAdmin on, an agent opens accounts, gives roles, bans or reaches the server's files for an administrator only from a passkey session
- **agents**: record the run of a call held after an earlier approval
- **cli**: leave environment files out of a project made from a remote template, a bundle or a backup
- **server**: read forms, uploads and answers in time with their size
- **tables**: hold the JSON of a record write to the size a request is held to
- **tables**: read a comment as a form post whenever its label says so
- **account**: stop the waiting runs that name an erased person as her account goes
- **agents**: close a held call once the automation run that raised it is gone
- **admin**: say why an account could not be deleted, and what deleting removes
- **auth**: with requireForAdmin on, an administrator who holds a passkey changes her passkeys from a passkey session
- **auth**: with requireForAdmin on, a scheduled automation, an application's registration and the whole activity feed ask for a passkey session
- **auth**: with requireForAdmin on, a password administrator is told of a run what a member is told
- **auth**: with requireForAdmin on, deciding other people's requests asks for a passkey session
- **account**: empty and close what the agents of an erased person's runs hold for approval
- **agents**: answer a held call as its stored request says
- **signatures**: empty the automation run a signer's act started once she is erased
- **account**: empty the automation runs that name a person once her account is erased
- **auth**: ask for the required passkey to make an invite link or decide agent requests, and offer Approve in a chat only to who may approve
- **server**: hold every request body to its size limit on every address
- **automations**: hold every request a browser run makes to its list of allowed hosts
- **desktop**: give the app window's sign-in cookie the same attributes on macOS as on Windows and Linux
- **ai**: keep comparisons and web addresses whole in the desktop chat's replies
- **server**: start apps on the default SQLite database again on Windows, and run code steps there

## [0.51.0](https://github.com/sovrium/sovrium/compare/v0.50.0...v0.51.0) (2026-12-23)

### BREAKING CHANGES

- **server**: stop reading HOSTNAME as the bind address and keep the desktop app's engine on loopback
- **mcp**: answer the schema root as an index and read large config files in parts
- **automations**: a browser agent credential is typed only on the hosts it belongs to
- **automations**: the browser agent never reads the page a credential is typed into
- **languages**: refuse an interface text override under the old name sovrium.forms.notYetOpen
- **tables**: refuse a view or computed-field filter value that is not a relative date
- **links**: refuse a short-link destination that leaves the site as a path
- **pages**: refuse a filled value placed where page HTML reads it as code
- **automations**: refuse action templates that reach each other through $ref
- **tables**: refuse a control condition on a write-only field's own value
- **pages**: refuse a component's single binding whose param its view leaves out
- **tables**: refuse a table or view stored under an engine name on every engine
- **tables**: refuse a unique rule whose index name is already taken

### Features

- **ai**: say where a held change can be allowed, and let component templates describe
- **ai**: ask before a whole-file write changes anything that runs or sends by itself
- **ai**: ask before a whole-file write adds or changes an automation
- **ai**: give the app's description with the builder's instructions
- **ai**: hold every new step that sends a run's data outside the app
- **ai**: clean choice labels and keep the refused call in its example
- **ai**: read conditions as text, the operations' common words, and unique on add_field
- **ai**: offer the readings of an unclear change as choices the person taps
- **ai**: accept a colour word for the app's main colour
- **ai**: change one setting or remove a part through the edit operations
- **ai**: widen the words the edit operations take
- **admin**: read an app's glossary from GET /api/admin/glossary
- **cli**: follow an import with sovrium import --ci, one JSON event per line
- **cli**: say what a reload changed, in the app's words, in status.json
- **cli**: keep the keys an app declares with sovrium secret set, list and remove
- **cli**: list the desktop's edit operations within 4 KB, and keep the whole-file tools with MCP_CONFIG_WRITE=files
- **cli**: bring back a removed detail's values when an acknowledged removal is undone
- **ai**: ask before an automation emails records to an outside address
- **ai**: remember a word or a rule of the business in one call
- **cli**: `sovrium init --language fr` writes a new app's own text in that language
- **desktop**: make and change an app by chatting with an AI in the desktop app
- **desktop**: wire the AI chat editor to the builder
- **cli**: add the desktop app's builder command for one app window
- **mcp**: show a figure or a chart of an app's records through add_summary
- **agents**: give agents computer search and clipboard tools
- **automations**: find, print, copy to the clipboard and read the machine's state
- **cli**: check who can see and change what, as one role or a visitor
- **mcp**: have the app do one thing by itself through add_automation
- **mcp**: each kind of thing added to an app gets its own list page
- **config**: refuse glossary words that stand for nothing in the app
- **config**: find and rename things by the business's own words
- **agents**: let an unattended agent list, read and file in granted folders, behind guards
- **automations**: start a run when a file finishes arriving in a granted folder
- **cli**: scaffold an AGENTS.md brief every AI tool reads, with the skills in both folders
- **templates**: name the tool templates <tool>-alternative
- **automations**: work with files in folders the person chose, and open documents on screen
- **mcp**: serve every app from one sovrium mcp connection
- **cli**: install an optional AI tool with sovrium add
- **automations**: notify and keep awake on the computer Sovrium runs on
- **docs**: find the manual page from a person's own words
- **cli**: change an app through typed edit operations
- **pages**: search several tables from one box, results grouped by table
- **tables**: find a record when the search has one typo per word
- **pages**: every raised toast shows its title and its tone's icon
- **pages**: draw Sovrium's own player for audio and video with controls
- **pages**: a toast takes a title, and a status toast shows its icon
- **pages**: draw the icon of a row action and a bulk action
- **pages**: ask before a destructive bulk action runs
- **pages**: let a slider pick a range with a pair default
- **pages**: say who speaks in each turn of an AI chat
- **pages**: write values on a bar chart's bars with dataLabels
- **pages**: offer a consent choice as two buttons, grant and refuse
- **cli**: remember whether the development panel was closed
- **pages**: let the language menu's button read the language code
- **pages**: draw a bulk action in the weight its author names
- **pages**: draw an icon beside each file preview tool
- **auth**: let a sign-in client registered on a loopback http address sign in
- **tables**: open a comment's files to a share recipient where the comment opens
- **account**: list each comment's files in the personal data export
- **pages**: attach files to a comment from the comment box
- **tables**: attach files to a comment through the records API
- **pages**: serve the comment formatting toolbar to guests who may comment
- **pages**: serve a formatting toolbar with the comment box
- **pages**: draw comments as formatted text from their Markdown
- **design**: style the command palette from design.components.command
- **pages**: remember a signed-in reader's filter-bar conditions
- **pages**: build filter-bar conditions as rows
- **pages**: mark a comment awaiting review or turned down in its thread
- **design**: mark the list row and board card that open the page being read
- **design**: a record picker's open list takes the content, item and count parts
- **design**: tabs, toggle-group items and toggles carry their label in data-label
- **pages**: oldest-first comment threads read like a conversation
- **pages**: open a list of the allowed times under a time picker
- **cli**: seed comment threads from seed/comments.yaml
- **pages**: start a record picker on its default records, named with the page
- **pages**: draw a multiple record picker's links as chips inside its search box
- **pages**: word a comment count per plural form
- **forms**: mark a form's optional fields instead of its required ones
- **pages**: start a multiple combobox from a list of values
- **cli**: copy the public files of shared folders into a static build
- **mcp**: read shared config folders and never write into them
- **cli**: keep shared config files in the config history
- **cli**: back up the shared files an app reads, and check them on restore
- **server**: serve and bundle the public files of shared folders
- **cli**: bundle an app that reads config from shared folders
- **server**: answer 503 with Retry-After at once past the server's capacity, serve a reader's own action and page loads first, and show a busy page that reloads by itself
- **server**: stop an API request's database statements when its deadline passes, answer 504 GATEWAY_TIMEOUT, and count stopped and timed-out statements on /api/metrics
- **cli**: report a release status with security advisories, add `sovrium update --check`

### Bug Fixes

- **cli**: a config version recorded on a reload holds what the server applied
- **automations**: an attempt or a loop item that fails on a database statement keeps none of its values
- **automations**: an error a code step's script does not handle reads as its own message
- **automations**: answer a page press in an app with no sign-in like any refused write
- **auth**: keep the groups another account is in to administrators
- **automations**: show a script's refused write to its starter as any refused write
- **cli**: an unknown flag is named by its name alone
- **cli**: a value on --check, --dry-run, --help or --version never lets the command act
- **automations**: show each attempt of a retried run to its starter as the run's detail does
- **account**: erase a booking from the table it was made in
- **automations**: fail a record step whose filter leaves out nothing
- **account**: erasing an account removes the comments on the records it deletes
- **automations**: read a many-to-many filter of a record step through its links
- **automations**: press only named keys for a browser agent
- **forms**: fill a form from its page's record by the links the page shows
- **pages**: read a row rule on a field holding several values in feeds and not-found pages
- **realtime**: judge an open connection again when the rows its read rule looks up change
- **pages**: filter a collection by each value a field holds
- **design**: draw a page's records under a row rule on a field holding several people
- **account**: take an erased person out of a list of people whatever its field is called
- **tables**: on SQLite, read a list or translated field whatever its name is
- **tables**: a record deleted for good takes its comments and their files
- **comments**: moderate a comment through its own record
- **permissions**: judge a row rule on a field holding several values by the values it holds
- **tables**: compare a field holding several values by the values it holds
- **mcp**: declare assets from the project's ordinary folders only
- **pages**: fill the path of a custom HTML block with HTML files only
- **pages**: read page files from the app's ordinary folders only
- **mcp**: keep every part of the config an edit operation does not read
- **templates**: name the cookies the survey sets and how to change a cookie choice
- **mcp**: keep the config tools out of names starting with a dot
- **auth**: answer group and member management by the account and the way it signed in
- **automations**: fail a browser fill when the page changes before anything is typed
- **auth**: stop the server cleanly while a sign-in email is still being sent
- **mcp**: keep one root config per app, and config apart from protected folders
- **database**: answer reads during a slow function call on a small connection pool
- **automations**: hold every browser step to its allowed hosts on the desktop app
- **mcp**: judge every file a config write or an undo reaches by where it really is
- **tables**: take comments from signed-out visitors only where a table opens `comment` to everyone
- **automations**: check where each browser step ends on the desktop app's built-in browser
- **mcp**: judge a config write by the file it opens
- **env**: refuse a config that reads an address holding the server's login
- **cli**: a manual page found through a guessed word must be about the other words too
- **env**: keep the server's own variables out of a config's reach
- **automations**: read only the fields a value itself holds in templates
- **ai**: end the request when a page asks for a kind of thing in an app that tracks nothing
- **ai**: tell the person sign-in is already on whenever a sign-in page is asked for
- **pages**: read a page's HTML and Markdown files from the project folder only
- **ai**: send an added automation's email only to one address or an email detail
- **ai**: keep refusal reasons whole and read French page kinds and dates
- **ai**: show only whole calls, refuse unfit defaults, hold every way out of the app
- **ai**: change nothing more in a builder request once something cannot be done
- **ai**: ask before removing a kind of thing, and read two more call shapes
- **ai**: carry out an edit call that has one reading, and refuse a condition that can never hold
- **ai**: answer edit refusals with the next step a small model can take
- **ai**: make every edit-operation refusal hand the assistant its next step
- **ai**: answer out of reach when an automation would post to Slack or Teams
- **mcp**: keep the config tools named after the app while a file its config references is missing
- **ai**: answer a page the app already has with its address instead of making a duplicate
- **ai**: hand over a working call when choices are asked of a plain detail
- **config**: read a project's root config where it really lands in the config tools
- **api**: refuse a combined Content-Type on JSON routes
- **config**: judge the root config file by where it really lands
- **config**: follow a relative link target from the folder it really sits in
- **config**: judge a config reference by where it really lands
- **database**: keep AI fields refining on PostgreSQL after the database connection drops
- **cli**: `sovrium dev` also asks for a development password of your own when it is served through a Unix socket, behind a declared proxy or at a public `BASE_URL`.
- **auth**: a new start replaces the previous one-time administrator token
- **cli**: stop a corrected word from making a docs search easier to answer
- **cli**: ask for a dev password of your own when serving off loopback
- **tables**: key a reader's own shared read by her full permissions on apps with row rules
- **automations**: hold every step that names a table to the app's own tables
- **agents**: refuse a tool call whose table is not text
- **desktop**: open the app only at the one local address the desktop starts it on
- **desktop**: keep the desktop app's engine on loopback
- **cli**: run connection-bound steps in automations test on a database no server has started on
- **mcp**: hand over the rename call when a name holds one the app has
- **mcp**: hand over the next call where a detail was asked the long way
- **import**: state only verified API facts in the form import reasons
- **import**: state only verified API facts about other tools in the import report
- **library**: stop listing HubSpot and Pennylane API operations
- **mcp**: keep stdio MCP answers within 4,096 bytes and answer unserved tools as tool errors
- **admin**: stop an ended session from redirecting to sign-in twice
- **mcp**: stop two config writes sent at once from overwriting each other
- **mcp**: ask before a config write drops a column from a table that allows destructive changes
- **tables**: name the field and its range when a whole number does not fit its PostgreSQL column
- **pages**: hold a page's late read for its island whenever it settles
- **tables**: hand a page's late read to its own island on apps with row rules
- **automations**: the browser agent never goes back to a page it typed a credential into
- **automations**: browser secret checks ignore case, and self-healing names elements as the agent does
- **tables**: decide AI refinement and overrides from the record as the update applies it
- **automations**: a browser secret follows only a request that carries it, and names leave out hidden text
- **automations**: values a browser agent goal inserts reach the model as data
- **tables**: take at most 100 records in a bulk change from a page
- **automations**: the browser agent presses only named keys, and only Enter, Tab or Escape in a field holding a secret
- **automations**: start an update automation once when a batch update meets a computed-field write
- **automations**: a browser agent run ended for a credential already written keeps none of what followed it
- **automations**: a browser agent's locator matches the page as its model reads it throughout
- **automations**: find an update's own row change under any spelling of the record id
- **automations**: start an update automation only for the fields its write changed
- **automations**: three corrections to how browser steps and the agent report failures
- **automations**: compare a credential with everything the browser agent wrote before typing it
- **automations**: the browser agent's locators match the page as its model reads it
- **automations**: the browser agent no longer points at elements with a CSS selector
- **automations**: compare the origins the browser committed before handing a carried value to a page
- **automations**: check a browser agent's address as the browser reads its host
- **automations**: give a browser agent the page as screen readers get it
- **automations**: keep typed secrets out of a browser action's run history
- **automations**: keep a typed secret hidden on the page the run's own gesture opened
- **automations**: find an element outside components before looking inside them
- **automations**: never try a self-healing suggestion that holds a typed secret
- **automations**: show a browser agent the text it typed as it typed it
- **automations**: end a browser agent run when a call writes a typed secret
- **pages**: hold no batch for a read the page carried or can no longer seed
- **server**: count a channel as listened on only by the subscription in use
- **automations**: hide a typed secret in an address however the browser encoded it
- **automations**: click a component inside a same-origin frame without waiting for it to uncover
- **automations**: list the fields of a component nested in another component to the browser agent
- **automations**: hide a typed secret split over several elements in the page description
- **pages**: send a page's late reads in one batch after load, even on a slow device
- **server**: trust the write listener only once its write channel has re-listened
- **server**: keep cached answers when a PostgreSQL heartbeat is only late
- **automations**: find fields inside a component's open shadow root
- **automations**: hide a typed secret wherever the page description shows it
- **automations**: describe a page whose content is placed out of flow to the browser agent
- **automations**: refuse sign-in client steps behind a start anyone can make
- **automations**: join the boxes of one form inside components or named by form=
- **automations**: type a credential only on the page its field was marked on
- **automations**: cover a secret spread over separately wrapped fields in screenshots
- **automations**: compare a typed field's value on the engine's side
- **pages**: state the bounds each thumb of a range slider can reach
- **pages**: start a calendar's week on the day the server reads from the page language
- **pages**: refuse a one-thumb slider given the range publisher
- **pages**: name a chat reader with no account name You, never by email
- **pages**: close only the date-range picker's panel on Escape
- **auth**: refuse sign-in client addresses no browser returns to as written
- **pages**: make chart values readable on any fill and give them to screen readers
- **pages**: make a file preview's Rotate one switch
- **pages**: keep what a reader typed before the comment thread loaded
- **tables**: keep a record's comment count out of every cache
- **tables**: refuse a comment file without a usable name
- **tables**: serve one cached thumbnail per comment image
- **tables**: refuse a comment's files at once when the upload room is full
- **automations**: keep screenshot covers of grouped fields with a hidden or box field among them
- **tables**: answer a saved comment as created when a later step fails
- **automations**: confirm the page's document before a browser screenshot searches it for a typed secret
- **cli**: remove a dropped table's comment files when migrate drops it
- **automations**: cover a secret typed inside a longer value when a page shows it alone
- **automations**: cover a typed secret shown across several elements or fields in browser screenshots
- **tables**: open a comment's file only where its thread opens
- **pages**: page through a list drawn from its own rows by its address
- **pages**: draw the graph with the design's corner
- **pages**: start the date pickers' week where the page language does
- **tables**: admit a comment's files like a form's uploads
- **automations**: cover typed secrets inside open shadow roots in browser screenshots
- **automations**: cover every field and text that holds a typed secret in browser screenshots
- **automations**: alert the operators when a run cannot start because its history cannot be written
- **automations**: keep a browser agent's page state consistent around held submissions
- **automations**: pause a browser agent on a held form submission without a five-second stall
- **design**: let a design entry's classes win on the record picker's list, rows and count
- **auth**: hold a SCIM list filter to a value of 256 characters
- **analytics**: hold the events list filters to 256 characters
- **automations**: hold the runs list filters to 256 characters
- **tables**: hold the remaining record read parameters to written lengths
- **search**: refuse a command or page search term over 200 characters
- **admin**: hold the console's reads and the people directory to written lengths
- **pages**: read a page address within the limits of the list it narrows
- **api**: accept the declared public address on booking links, the chat widget and signing
- **pages**: keep a reader's view state only for the account the page was drawn for
- **automations**: answer the automation runs list a page at a time
- **pages**: stop a search box at the term its list accepts
- **tables**: hold every records list parameter to a written length
- **tables**: hold a live subscription to the limits of the list it reads
- **tables**: answer 400 to a records list request over its documented limits
- **design**: a focused control no longer shows a band of the page background
- **pages**: read a record's comment counts again from the server after a comment is written
- **pages**: uncoloured calendar and timeline options take the design's chart colours
- **pages**: answer a record's published comment count by its own route
- **templates**: give each mailed link of the fillout template its own key, valid for one form
- **templates**: let a referee or a candidate answer the fillout template's mailed forms without an account
- **pages**: follow a comment thread live when its keys are written under props
- **pages**: treat a page drawing comments as reading record data
- **pages**: drop a comment deleted elsewhere from an oldest-first thread scrolled up
- **automations**: sign the app's comment with its name in a conversation's reply summary and sheet
- **pages**: draw an item outside a list as a block, not a bare list item
- **pages**: page an item-template list by its binding's pagination
- **tables**: keep comments in the order they were written
- **automations**: sign a comment the app writes with the app's name
- **pages**: draw the true comment count in the page and follow the thread's writes
- **pages**: warn about every data component a card leaves out
- **templates**: ship the microsoft-forms equipment request video
- **templates**: ship the fillout application form's cafés video
- **pages**: draw a slider at its value before its script loads
- **pages**: refuse a too-short field in the page language
- **pages**: give generated ids from the component's place in the page
- **pages**: open a private bucket's file from the record sheet by its signed link
- **pages**: let a select's own trigger classes set its height
- **templates**: ship the tally waitlist's tour video
- **migrations**: name the field when PostgreSQL refuses an in-place type change over a value it cannot convert
- **pages**: warn about a card template holding a data component, and draw the card without it
- **design**: give a record-bound form and the record sheet every form part
- **design**: let a card, KPI or event calendar entry win without !
- **design**: tint an alert by its alertVariant
- **migrations**: keep a retyped column's values when PostgreSQL rebuilds a table, and plan only what PostgreSQL will run
- **pages**: keep a record sheet's Previous and Next on the grid as it changes
- **pages**: draw a template placed by reference in a board or gallery card
- **pages**: fill top-level link and image addresses on a collection page
- **pages**: say « Saving… » once for a cell edit on an auto-saved table
- **pages**: print the account's name for a user field's `.name` reference
- **pages**: fill design colour references in props, styles and text
- **pages**: edit grid datetime cells on the operator clock, not the browser's
- **pages**: fill a template's sharing tags by the same token rule as its body
- **pages**: keep a long breadcrumb on one line on a phone
- **pages**: end a chip cut by its column in an ellipsis and name its full value
- **admin**: word the console's counts and labels in the reader's language
- **pages**: step through the grid when a record sheet opens from its address
- **pages**: offer the first record from an empty table's empty state
- **design**: let a component entry win over the engine's placement styles without `!`
- **design**: mark the side a date picker's and a filter bar's panel opened on
- **design**: paint the colour token a colour role with a value defines
- **tables**: end a right-aligned column's header label where its figures end
- **email**: bound table cell spans in email bodies
- **pages**: hold a clicked mailto or tel address to the contact address rule
- **pages**: keep the page when a menu sign-out does not go through
- **pages**: count media and custom markup in a clickable card as its own controls
- **pages**: serve a card or item that navigates on click as a link
- **pages**: open a menu row's children as a sub-menu
- **pages**: mark the navigation menu link of the page being read
- **pages**: keep each resizable's panes its own and stack a vertical one
- **pages**: name a popover's trigger by its button and keep every other child in the panel
- **pages**: point keyboard signers to the typed name and give a drop zone one tab stop
- **pages**: keep a custom HTML table's caption and cell headers
- **pages**: tell a guest whose comment awaits moderation so, rather than listing it
- **design**: paint a form control's design entry before its script loads
- **pages**: read "Pick a date" on a date picker whose placeholder is empty
- **pages**: show a comment thread's sign-in link and failed-post sentence in the page language
- **search**: repair a cut-off palette index when sovrium migrate runs on PostgreSQL
- **tables**: leave a derived index another server is building to that server
- **design**: style the buttons, toggle group and menus drawn inside a calendar, a filter bar and a spreadsheet
- **design**: style the inputs of a record-bound page form and of the record sheet with the form's input part
- **design**: draw a field specimen as a field specimen, styled by its entry
- **design**: put the progress and skeleton entries on their roots
- **design**: put the comments entry on the root of a comments thread and a comment count
- **design**: apply a badge's and an alert's variant entry, and the default variant's to an instance with none
- **instance**: name the entry and its owner when an instance purge cannot remove it
- **search**: build the command palette index on PostgreSQL after the server answers
- **pages**: render a page for a signed-in visitor arriving from another site's link
- **pages**: keep the guest form on a record's comment thread and send sign-in to the app's page
- **pages**: make the default comment count agree with its number
- **pages**: say a matrix cell's multi-select operations as a list in words
- **pages**: show one thing on a date picker's button
- **pages**: start a slider given a pair at the pair's first number
- **forms**: read a date and time sent with no zone for a local column on the operator clock
- **pages**: store a decimal an auto-saving form saves to the last digit
- **forms**: keep a record's own dates when a hosted form or booking link writes it
- **migrations**: never issue a deleted record's id again after a table is rebuilt
- **forms**: accept in a hidden account filled from the page address any account of the app
- **pages**: store a date and time typed on a clock-change day at the offset in force at that reading
- **ai**: clear the arguments and answers of MCP tool calls logged before the upgrade
- **forms**: accept in a hidden link filled from the address only a record the submitter may read
- **cli**: remove the files of tables dropped by migrate --allow-destructive
- **pages**: show an automation's follow-up writes on the page that started it
- **ai**: clear MCP tool-call trail entries of records deleted for good, and keep the trail one year
- **tables**: keep a field named created_at, updated_at or deleted_at as the record's own date
- **pages**: keep a page's own tab in the address when a record sheet opens
- **pages**: keep an edit form's date and time on its zone, not the browser's
- **pages**: ask before a create sheet drops what was typed
- **forms**: accept a hidden link filled from the page address
- **records**: write an update's activity entry in the update's own transaction
- **forms**: let an edit form untick a checkbox without a script
- **forms**: treat a failed automation run as a refused form submit
- **tables**: give each unique field its own index when two names collide
- **pages**: stop an auto-saving form from writing values it only displayed
- **signatures**: keep a request on its table when a table without an id is replaced
- **tables**: keep a cast's type unqualified when a field shares its name
- **server**: warn at start when a Unix-socket server has no public address
- **api**: send the admin-only API reference as private
- **forms**: keep form pages off shared caches when no base address is declared
- **auth**: delete an erased account's pending sign-in links
- **auth**: compare an origin's scheme as well as its host
- **pages**: send address-bearing pages and feeds as private when no base address is declared
- **server**: read the forwarded host and scheme by the declared proxy hops
- **auth**: build an invitation's link from the configured server address
- **automations**: answer a start failure, not an accepted run, when the run could not be recorded
- **automations**: keep a run's records unwritten when its request was answered with a timeout before the run was accepted
- **automations**: answer a slow synchronous webhook with its run instead of a timeout
- **cli**: send a GitHub token only to GitHub when checking for updates
- **tables**: trim spaces around a legacy SQLite date before the start rewrite reads it
- **tables**: rewrite a legacy SQLite date at start only when the date rule keeps it
- **server**: serve no shared public file when static serving is switched off
- **assets**: name the refused asset path when it leaves the app
- **tables**: rewrite a legacy SQLite time at start exactly as a write stores it
- **cli**: keep an imported date and time of a year below 100 in its year
- **tables**: leave a legacy SQLite date and time as stored when the start would round or misread it
- **account**: erase the AI-field statuses and translation memory of erased records
- **tables**: rewrite a legacy SQLite date and time at start only when it names a real moment
- **cli**: name the value that made an imported date, date-time or time column text
- **cli**: type an imported date, date-time or time column only when its field keeps every value
- **tables**: refuse a time that names no time of day
- **tables**: refuse a boolean, an object or a list written to a date or a date and time
- **cli**: keep an imported column as text when a value is not a real date and time
- **tables**: refuse a date and time that names no real moment
- **server**: refuse a Host header that names no valid address
- **automations**: close a stalled run when a one-at-a-time automation gives its slot to the next run
- **tables**: report an AI field failed from the first read on SQLite with no provider
- **server**: refuse a Host header whose port is out of range
- **automations**: give back a record a failed run wrote and then deleted as it was before the run
- **automations**: finish undoing a failed run's record changes after a server stops mid-undo
- **automations**: undo every write of a record when a failed run's undo is resumed
- **automations**: keep a one-at-a-time automation from starting a second run while the first is still writing
- **pages**: keep a figure card's height when its figure replaces the loading placeholder
- **tables**: refuse a date written with a clock time that does not exist
- **database**: keep the write listener connected on servers that end idle sessions
- **cli**: make sovrium seed judge record values the way a write does
- **tables**: start a datetime defaulting to today at midnight in its zone
- **tables**: read a date written as midnight UTC, a month name or a one-digit day, and refuse numbers
- **api**: name no time zone for a date in the display answer, even one declaring a timeZone
- **pages**: draw a slow server-drawn list loading, then fill it in
- **tables**: file an upserted record's default date on the operator's day
- **api**: name no time zone in a date's display answer
- **tables**: file a date on the operator's day and store a day in a date column
- **realtime**: apply other people's changes in the order they arrive
- **auth**: stop signing a token on every session lookup
- **server**: let a page whose data is slow arrive before the idle guard answers it
- **server**: answer a page load cut by the idle guard with the busy page
- **automations**: answer 409 when a cancel loses the race to the run's own end
- **automations**: hold a concurrency limit of 1 across every server sharing the database
- **automations**: close a stopped server's runs promptly and stop a run another server took
- **pages**: keep the page when a tab opens on a busy app
- **automations**: a run stopped by a graceful shutdown keeps its completed steps and undoes its writes
- **automations**: a starting server no longer fails the runs another server is still working on
- **forms**: date a respondent's earlier submissions on the operator's day
- **tables**: show a stored date as its own day in every time zone
- **forms**: fill a date field with the day of the operator's time zone
- **pages**: reconnect a page that gave up when the network or its tab comes back
- **automations**: start a record's automations in the order its writes were made
- **pages**: draw at most three overlapping events side by side in a week or day view
- **pages**: draw a month day's popover as an opaque list that fits the window
- **tables**: describe the answer itself in the pagination of a calendar day window
- **pages**: show a "+N more" for each busy day in week, day and agenda views
- **tables**: bound every calendar day window and give its days one order
- **pages**: read a board's counts again whenever its own change cannot be counted in place
- **pages**: move a board's column counts with the reader's own changes
- **pages**: count another person's new record once when the page hands it over again
- **pages**: place another person's new records on a board without reading it again
- **forms**: say how long to wait when a sending is answered busy
- **server**: rank webhooks, relayed mail, telemetry and MCP calls by what they are
- **islands**: show a paused list and offer a retry
- **pages**: read a list again when a write was answered while its page was on the way
- **pages**: keep a spreadsheet open while it saves on its own record page
- **tables**: a relationship's label never names a record in the trash
- **tables**: a relationship's label follows the reader's data-protection rules
- **server**: answer the listed origins' CORS ahead of the address ceiling and the busy line
- **server**: count a signed-in write off the API at the address ceiling ahead of the line
- **tables**: leave a group untitled when its key names no record the reader may read
- **automations**: drop a minimal-history run's trigger data in the write that ends it
- **islands**: ask a busy list, record or page of rows again only once
- **pages**: title board columns and timeline lanes by the linked record's label
- **pages**: leave records with no start date out of a timeline's read and count
- **tables**: order the first groups of a bounded grouping as a list sorts the field
- **server**: give API timing only to callers with a credential
- **server**: serve a form's submissions export with the other exports under load
- **server**: keep visitors behind signed-in people and answer an address's excess before the busy line
- **islands**: cap the wait before a busy read is asked again below the browser timer's limit
- **tables**: count an empty value and a missing one as one group when a grouping is bounded
- **pages**: separate the people a field holds with commas in its button's name
- **server**: admit files off the API like a page load, and keep the busy page's Try again on this site
- **pages**: bound large boards and timelines, and show only true counts
- **pages**: name a people field's button by the field and the people it holds, and open it as a dialog with a searchable list
- **automations**: count a scheduled tick skipped because its claim could not be recorded
- **pages**: count a kanban column from the server alone, and read a timeline's pages without recopying them
- **admin-console**: find every record in the console search, however large its table
- **pages**: draw every lane and bar of a timeline, past its first page
- **pages**: count every record of a kanban column in its header badge
- **account**: erase an account fully from every door and export everything erasure deletes
- **auth**: end connected clients when signing out of other devices
- **auth**: store one-time links and codes hashed and answer sign-ups alike
- **auth**: ask for the second factor when email verification signs the person in
- **auth**: hold role changes, invitations and account lists behind the admin passkey
- **auth**: keep the organisation's member and invitation reads to administrators
- **server**: stay strict behind a declared proxy and warn on a weak AUTH_SECRET
- **auth**: warn when auth.defaultRole makes every new account an admin
- **ai**: count a named agent's chat against the per-user chat limit
- **agents**: refuse a manual scheduled run to a role below the agent's
- **agents**: run an approved agent call with the requester's permissions
- **cli**: keep the release check's output printable and its reads bounded
- **pages**: a user field in the record drawer finds any account by name
- **tables**: a paste and an import into a grid refresh every element of the page
- **pages**: calendar, timeline, gallery and spreadsheet writes refresh the rest of the page
- **forms**: keep a signed-out visitor's idempotency keys to her own browser
- **automations**: judge a webhook's caller before its method
- **tables**: refuse a hidden field on an outside table as a field it does not have
- **tables**: never name a missing required field its writer may not read
- **tables**: answer a view query on a field outside the view like any unknown field
- **automations**: show a retried run's attempts to its starter with the run's own error
- **cli**: say only superseded-index needs --database in sovrium advise
- **automations**: run a schedule once per tick across servers sharing a PostgreSQL database
- **automations**: keep one definition per automation when its first runs start together
- **automations**: never show a run as ended without the steps it ran
- **cli**: count every startup release check toward the daily limit

### Performance Improvements

- **islands**: drop cmdk's unused dialog from the command menu
- **pages**: read the lists nested in a list's rows once when they filter on a number
- **pages**: store a reader's view state without a second session read
- **pages**: read every comment count of a page together
- **design**: compile only the component entries an app can draw, and stop copying the design into every page
- **pages**: resolve a page's reader in one statement through the identity stamp
- **tables**: keep a signed-in reader's own sorts and filters like her page's reads
- **pages**: bound how long a page waits for a chart's or a board's read
- **pages**: stop holding a page for a read that only feeds a chart or a board
- **server**: answer readers of a failed shared read without one computation each
- **server**: keep the read a page arrived without, so its grid joins it
- **server**: stop the reads of a request the idle guard answered, whatever the statement timeout
- **pages**: stop a superseded island read in the browser
- **server**: stop a page's reads once nobody waits for it
- **pages**: read every list again in one request after a reconnect
- **server**: share identical reads of one record too, through one wrapper of the kept reads
- **automations**: overlap the automations of a batch's records
- **automations**: announce an automation's writes to open pages as merged bursts
- **server**: answer identical reads already on their way with one computation
- **pages**: bound every read of a page by one width of six
- **automations**: look an automation up once, and start a run in one write
- **tables**: count only the asked day when reading one day of a calendar period
- **server**: let a freed set-aside SQLite reader slot take a held read
- **pages**: spread reconnects per page and read a page once after it reconnects
- **pages**: opening a tab asks the server for that tab set alone
- **pages**: the closed panels of a tab set that is an address are not read
- **pages**: a page starts at most six of its section reads at once
- **server**: read a grouping of several levels and a calendar period beside the server on SQLite
- **server**: answer an abandoned SQLite read at once and set its reader aside
- **server**: run SQLite reads on read-only connections beside the server
- **tables**: compute figures of a table keyed on several columns from its stored rows
- **pages**: read a calendar period in one request, each day counted by the database
- **tables**: sum a rollup for a summary or a figure without reading every record's related rows
- **tables**: read only the rows a list shows from a table with lookups and rollups
- **automations**: keep a bulk write's reading of the automation pauses for at most 30 seconds
- **tables**: answer a SQLite single update from its own RETURNING row
- **automations**: read the automation pauses once per batch of record events
- **tables**: create a batch of records in a few statements instead of a few per record
- **tables**: read a lookup from the linked tables directly

## [0.50.0](https://github.com/sovrium/sovrium/compare/v0.49.0...v0.50.0) (2026-12-07)

### Features

- **cli**: write a heap snapshot of a running server without stopping it
- **server**: report memory, garbage-collector CPU and event-loop delay in the server metrics

### Bug Fixes

- **automations**: cap log-ingest runs waiting for a slot
- **server**: stop writes spinning the processor when the server falls behind

## [0.49.0](https://github.com/sovrium/sovrium/compare/v0.48.2...v0.49.0) (2026-12-07)

### BREAKING CHANGES

- **mcp**: an AI client connected over MCP does exactly what its user can do
- **agents**: an agent in a chat acts with the full access of the person chatting

### Features

- **ai**: introduce the MCP server by the app's own name, description, address and icons
- **auth**: show why connecting an AI client failed on a page of the app
- **auth**: let a person choose whether a connected AI client may change anything
- **ai**: offer an OAuth connection the app's tools, and the console only on request
- **ai**: give every MCP tool a title and a name AI clients accept
- **auth**: record the life of each AI client connection on the audit trail
- **admin**: let an operator see and disconnect the AI clients people connected
- **auth**: serve a built-in sign-in page when an app declares none
- **auth**: add a connected apps page where a person sees and disconnects her AI clients
- **auth**: let a signed-in person list and disconnect the AI clients connected to her account
- **auth**: make the OAuth consent screen say who vouches for a client, who is connecting and what it will reach
- **auth**: let an OAuth client identify itself by its metadata document, so Claude connects without registration
- **ai**: serve MCP clients that speak an older protocol revision

### Bug Fixes

- **pages**: stop an infinite-scroll grid loading rows nobody scrolled to
- **config**: say the refusals warned since 0.48 come in 0.50.0
- **pages**: keep the #fragment of an address a form moves on to
- **list**: keep the focus on the same record when a list is drawn in another order
- **forms**: give back the submit of a form whose run moves on to its own page
- **pages**: keep a record page still when other records change, and never draw the page left after a move
- **tables**: an edited relationship cell shows the related record's label again
- **automations**: config types accept `items` and `times` on loop steps
- **buckets**: a changed or deleted image is no longer served in an older size, and cached sizes are remade every 10 minutes
- **ai**: the assistant refuses a record it may not create and says when a value is already taken
- **mcp**: report the MCP server as enabled only when it is serving its tools
- **mcp**: accept every enabled spelling when preparing the MCP server's own sign-in client
- **auth**: refuse AI connection requests while the MCP server is not serving its tools
- **auth**: stop naming tables and automations as reachable by AI tools when the MCP server is not mounted
- **cli**: never signal a process that does not serve the lock in stop, restart and reload
- **cli**: treat a lock whose process no longer serves as stale in dev and start
- **tables**: answer an unknown record time as null instead of the current time
- **tables**: keep a row's inline actions on its phone item
- **security**: report an OAuth token a network rule ignores as a security event
- **auth**: answer the authorization address to GET only
- **automations**: bound the email check on webhook values
- **rendering**: retry a document render whose browser was still shutting down
- **auth**: bound open client registration and sweep clients nobody connected
- **auth**: include a connected client's access in the account data export
- **auth**: answer the sign-in library's read of one consent by id as an unknown address
- **auth**: bound the name and addresses an OAuth client gives itself
- **ai**: check MCP tool names for collisions across every tool an instance could serve
- **cli**: serve the config tools over stdio under the names AI clients accept
- **auth**: grant the console scope only when a client asks for it, and say what it lists on the consent screen
- **auth**: record on the audit log the ban that withdrawing an invitation makes
- **ai**: serve actions and automations as destructive by default, and never serve a hint that contradicts the operation
- **ai**: hold every MCP request with a signed-in token to its account's budget
- **auth**: refuse token introspection to a client that holds no secret
- **ai**: count an MCP request carrying a valid sign-in token against its person, not its address
- **auth**: answer an MCP token of an account outside the allowed domains as no credential
- **auth**: keep a ban when whether the account is banned cannot be read
- **auth**: lift a ban without disconnecting AI clients unless the account was banned
- **auth**: end a banned account's AI client connections even when its sessions cannot be ended
- **auth**: refuse an opaque token once its connection has ended
- **auth**: ignore a way back that leads into signing in again
- **auth**: keep a ban when its AI client connections cannot be ended
- **auth**: end AI client connections when a ban is lifted or an account is removed
- **auth**: send a reader on where her sign-in was headed once her two-step code is checked
- **auth**: refuse a code or refresh token at the token endpoint once its client is disconnected
- **auth**: ask for the second step on the built-in sign-in page of an app signing in by mailed link
- **auth**: keep a sign-in destination's fragment and spelling through the second step
- **auth**: read the profile endpoint's access token the way the provider reads it
- **auth**: report a disconnected client's token inactive on introspection
- **auth**: end connected clients when two-step verification is turned on
- **auth**: end connected clients on a ban by an automation or an invitation revoke
- **auth**: continue an application's sign-in request through single sign-on and social providers
- **auth**: continue an application's sign-in request after a passkey sign-in
- **auth**: continue an application's sign-in request after a sign-up
- **auth**: continue an application's sign-in request after a mailed sign-in link
- **auth**: end a connected client's access when its account is banned or its password is reset
- **ai**: accept MCP sign-in tokens on a new database's first boot
- **auth**: limit how many unknown OAuth clients one address can name, and clear the ones nobody connected
- **database**: restore a SQLite backup holding OAuth clients into PostgreSQL
- **auth**: name on the consent screen only the tables whose tools the account is offered
- **auth**: keep a connected OAuth client working for a day when its metadata host is down
- **auth**: connect an OAuth client through the browser on SQLite
- **account**: erase the guest comments left under the erased address
- **auth**: stop trusting single sign-on providers' sites for signed-in writes
- **forms**: send no referrer from resume and edit link pages
- **auth**: bound the whole fetch of a client's metadata document, name lookup included
- **auth**: name on the consent screen every table the account reaches through a group
- **cli**: read large app bundles in time proportional to their size
- **automations**: refuse oversized archive directories before reading them
- **ai**: make OAuth sign-in follow a custom MCP mount path
- **auth**: serve the authorization-server metadata at every discovery address
- **ai**: judge MCP tools by the table's permissions for every role, and keep no write-only value in the tool-call trail
- **auth**: refuse a banned account's token on the OAuth profile endpoint
- **auth**: name BASE_URL when sign-in refuses a plain-http public address
- **ai**: name the reason an MCP token is refused, and accept local DPoP clients
- **ai**: check MCP sign-in tokens inside the server, so a server behind a proxy accepts them
- **auth**: refuse a banned account's OAuth token on every request
- **ai**: name BASE_URL when MCP refuses a plain-http public address
- **ai**: leave message text out of the raw MCP AI message tools
- **ai**: offer an MCP action template only to callers who may make its change
- **ai**: refuse a list page outside 1 to 100 over MCP as the records API does
- **ai**: answer an automation the caller may not start as an unknown MCP tool
- **ai**: answer a record the caller cannot see like a missing one over MCP
- **analytics**: limit beacons per address and delete expired events in a daily sweep
- **connections**: keep network error text out of a failed token exchange answer
- **forms**: answer the generic sentence for any unmapped submission failure

## [0.48.2](https://github.com/sovrium/sovrium/compare/v0.48.1...v0.48.2) (2026-12-02)

### Notes

- Publishes 0.48.0 and 0.48.1, which were tagged but never released; their changes are listed under those versions.

## [0.48.1](https://github.com/sovrium/sovrium/compare/v0.48.0...v0.48.1) (2026-12-02)

### Bug Fixes

- **cli**: point each template's repository at its files in the Sovrium repository

## [0.48.0](https://github.com/sovrium/sovrium/compare/v0.47.1...v0.48.0) (2026-12-02)

### BREAKING CHANGES

- **automations**: refuse list changes started by an open sign-up or a received email
- **automations**: refuse list changes started by members' manual runs or visitor-created records
- **automations**: refuse email/suppress reached through a call from a form or an unsigned webhook
- **pages**: remove the navigation and refresh keys the engine now owns
- **tables**: derive every table index from how the app reads it; remove indexed and indexes
- **tables**: remove tables[].activityLog, every table keeps its activity trail
- **connections**: refuse statementTimeoutMs on an outside database connection
- **database**: refuse postgres.accessMethods
- **tables**: refuse refreshOnMigration and refresh.concurrently on a view
- **automations**: refuse `timeoutMs` on an instance health probe; the operator sets the wait
- **automations**: refuse an email trigger's size and rate limits; the operator and the engine bound inbound mail
- **pages**: dictate on the fast tier for at most five minutes and refuse the chat's dictation tuning
- **ai**: refuse `temperature` and `maxTokens` on classifications, extractions and the structured AI fields
- **pages**: refuse the hand-written resource hints `meta.preload` and `meta.dnsPrefetch`
- **automations**: refuse `retry` and `timeout` on steps that run in memory
- **automations**: refuse the retry delay and strategy keys; every retry backs off with jitter
- **pages**: the engine decides where a search runs, how long it waits, and which grid and select controls appear
- **tables**: refuse a field name a database keeps for its own rows
- **pages**: refuse persist on sidebar: a folded sidebar is always remembered
- **pages**: refuse drag.persistAction on kanban: a drop always saves to the board's table
- **pages**: refuse hydrate on dialog: every dialog keeps and returns the focus
- **pages**: refuse sortable and filterable on table columns: the field type decides
- **forms**: send a redirect at once after a form is accepted and refuse `delaySeconds`
- **ai**: take the AI model and provider out of the app config
- **forms**: protect every form without configuration and refuse `antiSpam`
- **tables**: always protect guest comments and refuse their spam switches
- **pages**: save auto-saved edits after a fixed 500 ms and always show their status
- **analytics**: always honour Do Not Track and Global Privacy Control
- **auth**: fix the password, magic-link and phone-code bounds on every app
- **pages**: refuse the inert `provider` on a composer's GIF picker
- **pages**: refuse `refreshMode` and `pollIntervalMs` on a sidebar source
- **languages**: always remember the reader's language and refuse `persistSelection`
- **automations**: refuse unread step props on `delay/queue` and `automation/call`
- **forms**: refuse `busyTimes.refresh` on an appointment question
- **pages**: refuse the unapplied `viewTransition` page key
- **connections**: size the outside-database pool in the engine, refuse `pool`
- **tables**: refuse the unread `allowForceDelete` table key
- **connections**: refuse the test-only `_test` key on connection props
- **automations**: automation patterns (the matches condition, the browser step's extract.pattern, the regex and matchAll template helpers) now run within a fixed time budget; a matches or extract.pattern written in the config is refused when the config loads, with a way to rewrite it, if it uses back-references, look-around, Unicode properties, inline flags, a control escape, an escaped letter that names nothing, a class range ending in a class, or is too long or too large to run, and a condition or extraction that cannot be judged fails its step, while a template helper renders nothing
- **tables**: read a check constraint as a formula over its table's fields, and warn about an index condition that is not one
- **tables**: read configuration SQL as its database reads it, run it through the database's own statement parser, and read a check as a formula
- **tables**: run each piece of configuration SQL as one statement
- **tables**: serve no records through a view written as a query, and refuse a grant, a feed or a page binding on one
- **design**: refuse a class that holds a character no class name uses, or that loads or draws another resource, on every class list of a config
- **tables**: a formula holding a character outside the formula language now stops sovrium start, as validate refuses it
- **tables**: two formulas reading each other through double-quoted names now stop sovrium start, as validate refuses them
- **tables**: a formula calling a function outside the formula language under a field's name now stops sovrium start, as validate refuses it
- **tables**: a formula over a write-only field, in any spelling, now stops sovrium start, as validate refuses it
- **tables**: a formula holding SELECT, or naming in double quotes what is not a field of its table, now stops sovrium start, as validate refuses it
- **forms**: a public form's choice filter naming $currentUser in another spelling or in a list now stops sovrium start, as validate refuses it
- **tables**: a count, rollup or lookup filter naming $currentUser in another letter case now stops sovrium start, as validate refuses it
- **tables**: resolve a $currentUser reference inside a list in page and form filters, and state that a business rule naming it stops the server
- **tables**: refuse a $currentUser value the engine cannot resolve when validating the config
- **templates**: replace the job templates with seventeen tool alternatives

### Features

- **pages**: a crud toggle may show a different success message for each direction
- **automations**: calendar invites can cancel, repeat and remind
- **pages**: a button subscribes the reader to a table's calendar feed
- **tables**: a calendar feed reads an event's date and title from a related row
- **automations**: put an address back on a mailing list with email/unsuppress or an admin route
- **update**: replace a Windows binary in place
- **install**: install Sovrium on Windows with one PowerShell line
- **buckets**: bound the uploads in progress, and count them against the quota
- **tables**: created, updated and deleted stamps take datetime's display options
- **cli**: the stdio config tools return the warnings sovrium validate prints
- **pages**: show a component only while another table holds a matching record
- **pages**: draw date-time calendar events in the all-day row from a checkbox
- **auth**: keep a 30-day trace of every API key that stopped working
- **auth**: narrow an API key to reading, or to the API or MCP only
- **cli**: add sovrium storage transfer to move database files to S3 or a folder
- **records-api**: the engine's own write routes say what they wrote
- **pages**: refresh what a page shows after any accepted write, with no extra setting
- **pages**: a counted tab and a conversation frame follow their table without a refresh setting
- **pages**: a system source refreshes on its interval and the sidebar follows the page without extra settings
- **read-models**: bind a page component to a read model
- **pages**: fold markdown sections into collapsible details blocks
- **tables**: read models written as code that can only read
- **tables**: read a declared query read model as its reader
- **realtime**: show other people's changes live on every signed-in page
- **pages**: keep a delete's Undo notice until it is dismissed, and reach it with Alt+T
- **forms**: save and delete record forms in place, with Undo on delete
- **pages**: draw the page again in place for reload, and refresh after any action write
- **pages**: show a write in every element of the page at once, and put it back if refused
- **records-api**: answer every write with what it changed, and echo its mutation id
- **automations**: add instance hostResources, how much room the machine has left
- **tables**: let a user field name the roles whose accounts it may hold
- **cli**: show the seed's record count and duration when dev starts
- **pages**: keep a signed-in reader's grid arrangement across visits
- **cli**: advise lists the reads a table's indexes leave over and the old indexes they cover
- **tables**: let a unique rule hold among the records meeting a condition, under a chosen name
- **tables**: derive each table's indexes from how the app reads it
- **tables**: store only the changed fields in a record's activity entry and rebuild versions backwards
- **connections**: bound outside-database statements with an operator setting
- **database**: place new tables in the table access method the operator names
- **automations**: read the inbound-mail size bounds and the health-probe wait from the operator's environment
- **pages**: fill template variables in every option of a template
- **tables**: recompute a keyed materialized view without blocking its readers
- **automations**: ask every classification, extraction, sentiment, tag and translation with temperature 0 and an answer budget sized from its shape
- **pages**: a search list searches where its rows are, and grids and selects offer their controls without config
- **pages**: write a page's preconnect and image-priority hints from what it loads
- **automations**: retry every failed step and webhook delivery with jittered exponential backoff, and honour Retry-After
- **admin**: accept a permission finding through a decision, and stop flagging own-rows reads
- **api**: name the keys a paged admin read can sort by, so a grid offers only those
- **records-api**: compute a table's figures over one of its views
- **records-api**: read several answers in one request
- **observability**: show where a page spends its time in a Server-Timing header
- **mcp**: an agent naming an MCP server the environment does not declare now starts without that server's tools, and the start and sovrium validate name the server to declare
- **tables**: AI fields that propose values a person accepts
- **tables**: let database functions and triggers read a secret the app declares, for the roles it lists, without storing it in the database
- **pages**: a page can list the pages that link to it, showing each reader only the pages she may open
- **observability**: serve the server metrics to a Prometheus scraper at /api/metrics, behind a bearer token set in SOVRIUM_METRICS_TOKEN
- **pages**: a button can print the page as the reader sees it, charts included
- **tables**: merge, freeze, group, hide and resize a spreadsheet's rows and columns, select ranges, and find and replace
- **buckets**: let a bucket state a condition on each file for upload, download and delete, written like a table row rule, and list a bucket's files filtered by it
- **tables**: run database triggers declared in the postgres block on every insert and update, under a database role that reads and writes no table
- **tables**: track, per signed-in reader, which records of a table she has read
- **tables**: goal seek in a sheet document
- **tables**: cut a number field into ranges and count distinct and empty values
- **records**: embed related records in a records read with `expand`, each under its own table's read rules
- **tables**: name ranges and functions in a sheet and call them from its formulas
- **tables**: call database functions declared in the postgres block over HTTP, each under the reach of the caller's role
- **forms**: ask a rich-text answer with a formatting editor on a hosted form, and keep its paragraphs without JavaScript
- **tables**: share a record with a person or a group
- **forms**: hide the times the host is busy in her own calendars
- **pages**: print a view from a document laid out for paper
- **automations**: export and erase received email by its sender's address
- **automations**: start an automation from email your mail server relays
- **pages**: clean a spreadsheet's data from its Data menu, with spelling suggestions
- **tables**: split, deduplicate, trim and shuffle the cells of a sheet in a batch
- **forms**: cancel or move a booking from its private link
- **forms**: book an appointment question's slot when the form is submitted
- **cli**: keep, compare and restore every config a server applied
- **auth**: end a session opened through an identity provider after its own length
- **auth**: sign in with an Ethereum or Solana wallet
- **tables**: compute a sheet's cell formulas on the server
- **tables**: refresh a materialized view on a schedule, on demand or without blocking readers
- **tables**: declare PostgreSQL extensions, types, column types and table access methods in a postgres block
- **forms**: ask a colour with the browser's colour picker, and a password the form never reads back
- **forms**: show a form's classification label to its respondents and keep it with each answer
- **forms**: show a quiz's answer explanations a reviewer keeps, read from a table of the app
- **pages**: edit a record's sheet field in a spreadsheet on a page
- **forms**: draw the app's form design once, on a form's own page and on the box a page places it in
- **forms**: ask for an address or a location, with suggestions from the operator's own geocoder
- **tables**: hold a spreadsheet in a record's sheet field, written through batched operations
- **forms**: style every part of a form with its own classes and design
- **cli**: report and lock an app's translations with sovrium translations
- **automations**: translate a record's fields into other languages with an AI step
- **tables**: read and write a table's rows in an outside PostgreSQL database
- **pages**: publish a page in the languages it lists, and preview its drafts
- **pages**: vary a component's props and visibility by language
- **automations**: run a command on a declared host over SSH
- **database**: read from PostgreSQL replicas and size the connection pools
- **automations**: serve a webhook as a function endpoint at /fn/<path>
- **cli**: deploy from a CI pipeline with --ci
- **cli**: deploy a preview per branch with sovrium preview --branch
- **cli**: review a config for common problems with sovrium advise
- **automations**: run an automation when a new configuration is applied
- **ai**: let an agent search and read the manual
- **tables**: let a page password open a table for reading
- **ai**: draft records with an agent
- **ai**: summarise a view with an agent
- **ai**: embed an agent as a chat widget on another website
- **tables**: restore a record to an earlier version and name versions
- **tables**: limit the records a link can pick to a view or a filter
- **forms**: show a form's built-in words in 42 languages
- **pages**: draw dependencies, milestones, the critical path and period summaries on a timeline
- **pages**: show a record's long text as the body of a list row
- **tables**: set a cell's text colour by hand
- **tables**: group a table's views into sections
- **forms**: ask for a time, a duration or a date range
- **forms**: format a form's text with lists and underline
- **forms**: place questions side by side
- **tables**: colour cells by scale or by hand
- **tables**: move dependent records when a date changes
- **tables**: colour a view's rows and cells by condition
- **tables**: create records from templates, on demand or on a schedule
- **tables**: duplicate a record with its child records
- **automations**: ask for an approval on whole tables and hold their records while it waits
- **admin**: say on the recovery pages when email recovery is not set up
- **import**: import a form from a fillable PDF, a Word file, Markdown or a picture
- **agents**: give each member a token allowance per agent, by day or month
- **pages**: label the codes an endpoint-backed option source returns
- **pages**: gate a component on whether outgoing mail is configured
- **auth**: sign in with a code texted to a phone, and use a texted code as a second factor
- **forms**: fill a signed-in respondent's form from her own record or an earlier submission
- **forms**: ask the same questions several times in a repeating group, and limit how often an option can be chosen
- **auth**: sign in as a guest and keep the account on sign-up
- **automations**: start an automation when a form opens
- **import**: read XML, OpenDocument and Excel 97 files
- **tables**: email a view as a file from a page button
- **forms**: ask for the full screen during a quiz and offer a Take a Test link
- **forms**: show a respondent her quiz result, at once or after review, and let a practice quiz check each answer
- **automations**: move files to and from an SFTP or FTPS server
- **tables**: publish a view as a live CSV or Excel feed
- **auth**: share an invite link with a role, an expiry and a number of uses
- **forms**: grade a form as a quiz with an answer key, points and outcomes
- **automations**: undo a failed run's record writes
- **automations**: read a variable from Vault or AWS Secrets Manager at run time
- **automations**: hold a burst of runs past an automation's flood protection
- **forms**: offer an Other choice with a typed answer, and rating marks of 3 to 10 stars, hearts or thumbs-up
- **automations**: raise an approval on a record, list it there, and freeze the record
- **forms**: publish a summary of chosen questions to a form's respondents
- **tables**: open a record's call on the operator's video service from a button
- **forms**: admit or refuse a form's visitors by country, and end a role's access on a date
- **forms**: refuse a misspelt or misused form message override when the config is read
- **auth**: let someone ask for access, and an approver accept or decline
- **auth**: refuse a password found in a list of breached passwords
- **auth**: end sessions after an idle or an absolute time, and keep one session per account
- **auth**: sign in with fourteen more providers
- **account**: list your approval answers in the account export
- **connections**: send a one-use link that lets someone outside the team authorise a connection
- **forms**: end a form on the ending its answers choose, and mail a copy of them
- **automations**: read an RSS or Atom feed into one shape of items
- **automations**: schedule a cron automation in plain English
- **forms**: place one question in several forms with a question reference
- **automations**: start a record automation when a record enters a view
- **automations**: an approval can require all, a majority or a number of its approvers
- **forms**: number a form's questions
- **forms**: show a form's progress in percent with a bar, and how long it takes
- **automations**: join lists on keys named differently, keep the pairs or everything, and pair by position
- **forms**: an operator can require a sign-in on every form of an instance
- **forms**: every form serves a QR code of its own address, for printing
- **cli**: re-point the files and deletes recorded under a renamed or copied store with sovrium storage moved
- **cli**: list the file deletes still owed per store, and forget those of a store you emptied yourself, with sovrium storage
- **buckets**: a stored file remembers the store it was written to, so deleting it after a storage change still deletes its bytes there
- **tables**: deprecate a control condition on a write-only field's own value
- **tables**: notice a rollup or count that reads past a row-level read rule
- **design**: warn in validate when muted text reads under 4.5:1 on the page background
- **cli**: test an automation as a chosen account with automations test --as
- **automations**: run an automation as a named account with runAs
- **forms**: end a multi-step form on a review page where every answer can be changed before sending
- **automations**: remind approvers of a pending approval on a set interval, and state its deadline
- **forms**: put tracking pixels on a form, each loaded only once its consent purpose is accepted
- **forms**: draw a form's first question inside an email, one link per answer
- **automations**: send text messages through the operator's SMS gateway, under an hourly ceiling per automation
- **forms**: limit a form or a page to the confirmed addresses of chosen email domains
- **automations**: search the web through the operator's search service and read a page as text
- **forms**: give a form a time limit the server keeps and that sends the answers when it runs out
- **automations**: read CSV text into rows, split a list out into items, zip lists into line items, and collect a field's values
- **forms**: keep a form offline as a draft that only an admin can preview
- **observability**: stream security events to the operator's SIEM over syslog or OTLP
- **automations**: let the operator turn off action kinds and API keys for an instance
- **auth**: keep every account to a list of allowed email domains
- **auth**: let an administrator set declared values on an account for row rules and page filters
- **tables**: let a row-level rule name the roles it does not narrow
- **security**: let a table narrow who exports it and refuse or mask card numbers, IBANs and national ids
- **forms**: ask a radio or multi-select question as a choice of pictures
- **forms**: offer a choice's options only while a condition on another answer holds
- **forms**: open a field on a condition with enabledWhen, and give a text answer a mask
- **forms**: choose a calculation's formula by conditions on the answers
- **forms**: show pictures, videos, sounds, PDFs and YouTube or Vimeo videos on a hosted form
- **forms**: open a hosted form on a welcome screen with its own start button
- **automations**: email approval requests and let approvers decide from the email
- **cli**: test an automation or one of its steps from the shell
- **automations**: resume an approved run in place, wherever its approval sits
- **forms**: a form can be opened over another website as a popup, slider, popover, side tab or full page
- **forms**: save and resume works on every form layout, and a signed-in respondent's answers can be autosaved
- **forms**: a form or a page can stand behind a shared password read from the environment
- **automations**: read and write XML in a workflow
- **cli**: a seed record names its author with @user, and sovrium dev takes --as
- **automations**: jump back to an earlier step and repeat steps a set number of times
- **automations**: runs read a person's saved language on trigger.user, user fields and a form submission's meta
- **forms**: draw one file picker per attachment field, worded in the page language, with an optional camera hint
- **automations**: keep only the outline of a confidential automation's runs
- **tables**: a link to many records can show a viewer the linked records she may read
- **forms**: a form can accept one answer per signed-in account, or per browser
- **forms**: quote an earlier answer in a later label, help text or step
- **security**: limit where each role may sign in and work from by network
- **auth**: let the people of a claimed email domain join with its role
- **security**: limit outbound requests to declared hosts and send them through a declared proxy
- **forms**: a shared form link previews with its own card, and a form can stay out of search results
- **forms**: ask a ranking that puts a list of options in order
- **forms**: ask a matrix of statements answered on one shared scale
- **forms**: ask a numbered scale with worded ends, and the NPS question
- **auth**: make two-step verification compulsory for every account or chosen roles
- **forms**: shuffle a form's questions and choice options at each visit
- **forms**: give a hosted form a cover image, a logo and its own tab icon
- **library**: gather the data table toolbar's export and import under one menu, and show the console shell's menu word
- **pages**: let a sidebar's phone menu button show its word beside its icon
- **pages**: let a description list draw a record's fields without naming them
- **pages**: let a grid read as items at every width with phoneLayout rows-always
- **ai**: list the record writes a buffered chat reply holds for approval
- **design**: density.controls: scaled lets the density ladder size buttons, fields, menus, tabs and sidebar entries, with their text from the type scale
- **design**: a type-scale step can shrink below the sm breakpoint
- **pages**: an "On this page" button carries a docs article's outline on phones
- **automations**: link a called run to the run that called it
- **forms**: set or replace a write-only field from an edit form
- **security**: let named hosts reach a private address with SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
- **automations**: let a manual run read the write-only fields its trigger names
- **automations**: say why a request from code failed, and log every refused outbound request
- **pages**: read whether a write-only field is set on a bound page
- **tables**: a grid may hide its views switcher
- **forms**: a visitor signs a hosted form in a signature well
- **import**: a starter page joins the app's shell
- **pages**: a sidebar group can list the tables a reader may read
- **import**: a Make scenario's data stores are reported
- **cli**: templates named after a tool carry their migration steps
- **cli**: start a project from a tool you use today
- **cli**: scaffold a template without its demo data
- **import**: write a starter page for every imported table
- **cli**: old template names resolve to their successor
- **cli**: sovrium templates --json reports each template's archetype, import tools and replaced names
- **pages**: preload each island's own module and the page's shared imports from the head
- **tables**: a write-only long-text field can be encrypted at rest, with the key outside the database
- **admin**: an administrator can export a person's data with the fields they withhold
- **admin**: explain who may read, change or delete a record, per role and grant
- **tables**: a relationship field can cap how many records link to one target

### Bug Fixes

- **database**: stop refusing writes once the pool a server announced itself through is replaced
- **server**: release everything a refused start had built
- **database**: keep startup writes from being refused when a server replaces another in the same process
- **pages**: stop a neighbouring record's value from being read again as a row template
- **pages**: hold neighbouring-record and repeated-row values that begin a link or image address
- **automations**: account erasure reaches runs started through a page button or an MCP tool of the app itself
- **pages**: write neighbouring-record, signing and invitation values for their place in HTML content
- **realtime**: re-check open connections every 30 seconds, not every 60
- **server**: answer the health check within two seconds when the session store stops answering
- **pages**: open the record drawer on its record when a previous open closed before the read answered
- **automations**: keep the record references of a minimal run that fails
- **automations**: scrub runs fed through a called run, a resumed run or the manual-trigger endpoint
- **buckets**: log a refused upload as a warning, not an error
- **pages**: bound the rows a list or container draws on the server
- **buckets**: a refused image transform answers fixed text instead of the image decoder's own error
- **automations**: scrub runs handed a value by a run that read an erased person's records
- **select**: keep the clear control off a select's value and centre
- **signatures**: a signing request keeps working after its table is renamed
- **design**: a link's focus underline gives way when its author or app removes it
- **pages**: an avatar group bound to records draws each row's people inside a list
- **pages**: a list binding may name the record id among its fields
- **pages**: an alert dialog's automation now honours await, onSuccess and onError
- **automations**: a calendar invite uploads into a calendar-only bucket, and a code step mails the invite it built
- **pages**: the record sheet's CSV export escapes cells the way every other export does
- **account**: erasure scrubs the runs of a table whose name has capitals or spaces
- **automations**: an email attaches a calendar invite a previous step built, by step or by template
- **automations**: a minimal-history run keeps no record references once it ends, and a called run hands its references to its caller first
- **cli**: stream the PostgreSQL dump to disk and the archive through gzip
- **cli**: ask for a project name instead of scaffolding into the home directory
- **tables**: a renamed table keeps its shares, grants and links, and a dropped one takes them with it
- **install**: name the Scoop command sovrium on Windows
- **cli**: print the next steps after init as commands to copy
- **mcp**: withhold the stored file bytes from the raw bytea list and read
- **storage**: keep nothing of a write whose request was answered by a deadline
- **pages**: count relative days in the instance time zone
- **cli**: keep comments and read marks posted through a table's numeric id when restoring SQLite into PostgreSQL
- **tables**: keep a renamed table's history, and drop the values of a dropped table's history
- **tables**: a grid view that names no columns keeps the columns the author started hidden
- **tables**: give the grid's checkboxes and sort headers a 24px press target
- **pages**: a sheet's repeated items fill a button's action and other structured settings as values
- **pages**: a sheet's repeated items fill addresses and island settings only with values the page can safely follow
- **pages**: a calendar reads every event of the period it shows
- **pages**: fill the links of a record sheet from the record it opened on
- **pages**: every control on a channel narrows a list the server draws
- **pages**: an edit form in a list row shows and saves its own row
- **pages**: a calendar event class replaces only the properties it names
- **buckets**: bound an S3 write by its progress and abort a stalled one
- **forms**: stream form uploads and refuse an oversized file as it arrives
- **buckets**: count every stored file in usage and the storage quota
- **auth**: draw the fields a sign-in form declares when it is bound to no table
- **auth**: bring a refused magic link back to its sign-in page and say it expired
- **auth**: land a magic link on the app's landing page when the form names no destination
- **auth**: continue an application's authorization request after signing in
- **pages**: a table view bounds every road a page reads it by
- **buckets**: answer a byte range on downloads so players can seek
- **tables**: records deleted with a record for good lose their history values too
- **pages**: keep an author's tags, comments and attributes whole around a filled value
- **pages**: write a filled value only in text, attribute values and checked addresses of author HTML
- **tables**: a record removed for good no longer leaves its values in its activity history
- **pages**: write a bound value for the place it lands in an author's HTML
- **pages**: an edit form saved by script writes to the record's own address again
- **pages**: check a route or query value that begins a link or image address, as a record value already is
- **pages**: check an address a template opens on a path into a passed value
- **pages**: check a sharing image a placed template fills, and leave out an unfilled record value
- **pages**: hold an address a template opens on a placement value to the address check when it is drawn from a card or specimen
- **automations**: a secret value is masked in a browser step's page address and trace, in every encoding
- **automations**: a browser run in an action template is checked at start-up like one in an automation
- **pages**: narrow a component drawn in the rows of a section to the fields its reader may read
- **pages**: draw a list placed in a slot or a breakpoint of a row as among its children
- **automations**: refuse an instance action started by a record event an AI client can cause
- **automations**: withhold an automation reaching a self-seed through a template or a call
- **automations**: run a template whose action runs another template
- **pages**: sort empty values last on every page, as the records API does
- **admin**: keep the audit trail when an app declares a table named audit_log
- **tables**: a batch update may change a record's links
- **tables**: an update naming a field and a list of links answers the counts as they stand after
- **tables**: refuse record writes to declared created-at, updated-at and deleted-at fields
- **tables**: an update that changes only a record's links is announced like any other update
- **pages**: a mail or phone link written in an action is followed
- **pages**: a link button on an edit form leads where its author wrote
- **pages**: a link built from a record value leads where its author wrote
- **design**: name the setting to use in the colour-value error
- **pages**: a value filled into an action's address is always a single value
- **pages**: fill route, query and record values into an endpoint as one value
- **pages**: a page drawn for a visitor reads its data as a visitor
- **signatures**: pages open on a record whose signer is erased read it again
- **automations**: a seed step tells open pages once per table, not row by row
- **account**: pages open on a table an erasure changed read it again
- **signatures**: the signing status written on a record reaches open live views
- **tables**: rows removed by a retention window now leave open live views
- **auth**: grant nothing on a stored role the app no longer declares in chat, forms and automations
- **auth**: judge a stored role against the app's declared roles on every request
- **realtime**: close a live subscription whose stored role the app no longer declares
- **automations**: an action offered to AI clients cannot include an instance step
- **pages**: hold every address a record value begins to the address check, and keep each image candidate's descriptor
- **pages**: leave out a component over a table its reader may not read in a row, a specimen or a card template too
- **pages**: leave out a list, map, tree or edit form whose reader may not read its table
- **automations**: a request body value that is one whole template keeps the type of what it names outside a loop
- **pages**: judge every reader gate in card templates and specimens, and hold record-led addresses in component properties to the address check
- **pages**: read the data of components placed in named slots as among children
- **pages**: apply every page pass to components placed in named slots
- **tables**: replay an earlier index the engine did not name on a SQLite rebuild, and quote advise's drop statement
- **cli**: print one startup block in dev mode
- **admin**: date a submission the same way in the inbox and in its drawer
- **design-system**: draw record pages at their routed address and skip pages that answer no page
- **pages**: a sidebar marks only the most specific matching entry as the current page, so a prefix section entry no longer stays marked beside the entry for the page below it
- **seo**: an app with one language lists each page in its sitemap at its unprefixed address, the one its canonical names, instead of its language-prefixed duplicate
- **forms**: a form whose table refuses the row for a reason naming no field now shows its own onError message instead of the generic refusal
- **server**: answer 503 when a request body does not arrive within API_TIMEOUT_MS, and name that limit in the log
- **admin**: title console search records by a translatable field's default-language text
- **server**: one deadline rule for every route
- **records**: refuse a comment or history page size that is not a whole number from 1 to 100
- **auth**: hold an administrator creating an account to the app's minimum password length
- **tables**: refuse a table stored under a name the engine keeps its own data under
- **database**: give the engine back its audit log when an app table had replaced it
- **email**: stop a timed-out email send instead of letting it deliver late
- **auth**: revoking an invitation reports a failure when the account could not be banned
- **redirects**: end the carried query string at its first fragment mark
- **auth**: declining or revoking an invitation removes only an account that invitation created
- **tables**: validate warns, for one release, about a misspelled current-user reference in a link selection or a collection filter
- **links**: never follow a destination that leaves the site by its shape
- **admin**: answer 503 when a console page's data cannot be read
- **server**: a request body that arrives too slowly no longer keeps the server waiting
- **tables**: resolve relative dates in count, rollup and lookup filters
- **pages**: answer 503 with a retry when a page's data cannot be read, never 404
- **pages**: a figure bound to a view counts the whole view
- **redirects**: accept a fragment in redirect targets and short link destinations
- **server**: the idle guard measures silence, so a slow request body is never cut while it keeps arriving
- **tables**: resolve relative dates in view filters
- **cli**: keep comments, approvals, access lists and notifications attached to their records after a restore from SQLite into PostgreSQL
- **tables**: validate warns about a value that only looks like a current-user reference
- **auth**: the Sovrium Cloud user-info request never follows a redirect
- **auth**: a declined invitation never closes a working account, and early sign-in links open nothing
- **buckets**: stream uploads to storage with bounded memory
- **cli**: restore SQLite records keyed by UUIDs written without hyphens into PostgreSQL
- **migrations**: keep the links of a PostgreSQL table that links to itself when it is rebuilt
- **tables**: read a lookup through a one-to-many link declared on its own table
- **automations**: read RSS dates written with a US time zone name
- **auth**: Sign in with Sovrium Cloud completes when the ID token carries no address
- **automations**: a ban made by an automation signs the account out everywhere
- **auth**: an invitation is the only way into the account it creates until accepted
- **forms**: a file sent through a form reads back with a signed link
- **buckets**: signed URLs name the public address behind a proxy
- **buckets**: stop cutting slow uploads at the API deadline
- **forms**: warn when a standalone question shares an unmapped column's name
- **server**: answer 503 when a request outlives the idle guard
- **rendering**: render documents again on Chrome 159 and later on macOS
- **auth**: passkeys work again on a server started without BASE_URL, checked against the address the server listens on
- **desktop**: take security fixes in the bundled URL and cookie handling libraries
- **auth**: the engine now takes the upstream security fixes for email verification through OAuth providers, attempt limits on emailed one-time codes, email-change links and organisation owner invitations
- **design**: a page export ties a popover's trigger and panel back to their nodes
- **auth**: a design export draws every sign-in its config names, whatever the exporting shell holds
- **cli**: import --pages nests a starter page in the app's shell when public pages show tables bare
- **automations**: confirming a decision from an approval email works again
- **forms**: the audio recorder, file picker, location button, repeating groups and timer of a form shown in a tab panel now respond
- **pages**: a code field in a form or a record sheet is now named by its field label
- **pages**: a record sheet shows a stored file by its name as a link, offers a drop zone only to someone who may change it, and shows a read-only JSON value as JSON instead of [object Object]
- **pages**: a record sheet shows the new values after a button runs, and shows a list and a location as text
- **pages**: the code editor in a record sheet, a page or a grid cell is now named by its field label for screen readers
- **pages**: a page's list or record view no longer shows a looked-up value from a record you cannot read when a grant gives you the field
- **pages**: a disabled action's reason no longer quotes a looked-up value from a record you cannot read
- **buckets**: a file whose name and declared type say PDF, image, Office document or archive is now checked against its content, so a file renamed to look like one is refused where only some types are accepted
- **pages**: an action whose condition reads a field you cannot see is no longer offered to you in a record sheet or a table row, and that field is never sent to you
- **pages**: a page answered in the visitor's browser language now tells caches it depends on that language, so a shared cache never serves one visitor's language to another
- **pages**: a comment thread no longer offers a comment box or Reply to someone who may read the comments but not write them, and is not shown at all to someone who may not read them
- **forms**: a form's success redirect and its success-page buttons now always send the visitor to the site their author wrote, even when an answer is quoted in the address, and warn when an answer is placed in the host name
- **forms**: on a multi-step form, the thank-you message, toast and redirect address now quote an answer given on an earlier step
- **pages**: in a record sheet you can only read, a field whose value is never shown is now listed with the others, so a screen reader reads its name and whether it is set as part of the record's details
- **forms**: a multiple-choice question drawn as removable chips now appears, opens and becomes required when the condition that governs it holds
- **tables**: a date or datetime default of now or today is filled by the server on every write, and a date default written the way the field is formatted gives a new record that date
- **pages**: a record sheet shows a field holding several people by name and edits it with the people picker, and saving sends only the fields you changed
- **forms**: a question whose choices are read from a table now refuses a value it did not offer, as a question with listed options does
- **tables**: a CSV import fills a required field that has a default when the file has no column for it
- **forms**: a form refuses an answer of the wrong type, such as text in a number question, naming the question
- **pages**: a record sheet's action can run an automation, and its message reads the run's answer
- **tables**: a table can say who reads the comments on its records, so a team's notes stay hidden from an outside reader of the record
- **forms**: a one-question form's last screen sends with the label the form declares instead of Submit
- **forms**: a one-question form now sends its file answers and shows a refused answer under its question, as every other form layout does
- **pages**: a record sheet now shows a reader under field rules the values she may read, not a dash in every field
- **forms**: a form's own page follows the app's dark or light scheme, and a step after which no step follows offers the send button instead of Next
- **pages**: a calendar names each day with the number it shows, in the page language, and a filter's Add filter popover stays on a phone's screen
- **analytics**: an excluded-paths pattern is now matched in time proportional to the path
- **forms**: a success page's buttonLabel and buttonHref now draw their link after sending, with or without scripts
- **pages**: a record sheet opens for a reader under field rules, and its "Linked from" sections list only the tables and fields she may read
- **forms**: a calculation or a condition on a hosted form now follows a multi-select, a rich-text, a single-choice or an appointment answer as it changes
- **pages**: the notification bell's panel now opens inside the screen wherever the bell is placed, a sidebar header included, and fits a phone's width
- **forms**: the location button, the audio recorder and the Other answer now work on every step of a multi-step form, not only the first
- **analytics**: an analytics range whose end is a date now includes that whole day, so a range that already ended on the following day to reach today now also counts that following day
- **forms**: saving through a form's edit link now checks the files it names, as the first submission does
- **pages**: a rich-text field's editor is now named by its field's label for screen readers, in a record's sheet, the grid, forms and pages
- **storage**: an update that sends back a file a record already holds, in a field the person can read, is no longer refused when that person may not download the file
- **forms**: a repeated submission of a form that takes one answer now shows the already-answered notice, and a form's results page shows a signed-in person the way back and Sign out
- **forms**: a form served at its own address now shows a signed-in person a link back to the app and Sign out, on the form, its success screen and its closed and already-answered notices
- **pages**: the record sheet now offers delete and editing to a person whose group the table allows, as the records API already does
- **auth**: the sign-in with the hosting platform is drawn whenever the platform sign-in is configured, on the console and on an app's own page
- **pages**: the command palette and page search now list only the pages a reader is served, at addresses that open one page: a page behind a shared password and a wildcard address are no longer named
- **auth**: an account's id is now always chosen by the server: an id supplied when an administrator creates an account is refused, and the start log names any stored account holding an id the server reserves
- **auth**: a social sign-in provider whose client id or secret is not set is now off: its button is not drawn, its sign-in answers 404, and the start log names it with the variables to set
- **tables**: a button field now shows as a button labelled by its label in a record's sheet and acts on that record, and the sheet that creates a record leaves it out
- **forms**: a form restricted to a group now opens for the group's members, on its page, its submission, its steps and its booking times
- **pages**: write every row the server accepts when an import chunk is refused, and count each refused or unsent row as failed with its reason, instead of dropping the whole chunk from the summary
- **observability**: record an AI request to any model other than the configured one as model "\_OTHER" in the AI metrics and the request span, so the model label stays bounded
- **observability**: record a non-standard HTTP method as \_OTHER in the request metrics, so the method label stays bounded
- **account**: erase accounts in an app whose table is keyed by several fields and carries a person or authorship field, where erasure used to fail
- **account**: list in the account export every record any created-by field names the person in, and give a record keyed by several fields an id made of its key values
- **forms**: keep a conditional field group's questions hidden until its condition holds, instead of always showing them
- **tables**: read a duration written as 1:30 or 0:45:30 as its number of seconds, refuse other text and fractions of a second, and convert clock text an earlier version stored on SQLite
- **tables**: refuse a fraction for an integer, rating or progress field on every write, instead of storing it on SQLite or rounding it on PostgreSQL
- **account**: erase an account named in a required person field, deleting the records it names
- **tables**: an automation no longer sets who made or changed a record
- **forms**: count a rich-text answer's length in the editor and the record form's submit check as the server counts it
- **forms**: draw a plain rich-text answer back as typed when a form is refused without JavaScript
- **forms**: drop images from a hosted form's rich-text answers, so an answer loads nothing from another host
- **tables**: a change can no longer rewrite who made, changed or deleted a record
- **ai**: report the approval of a turned-off agent's request as not run
- **ai**: report an approved call's real outcome, and run approvals that no longer hold a turn
- **ai**: show an approval's arguments and origin, and keep pending approvals across a restart
- **ai**: delete the record an agent names by its id
- **cli**: the config write tool creates a new partial's folders inside the project
- **cli**: treat a server another account runs as running
- **cli**: the config tools write a file mounted on its own in place and clear an interrupted write's leftovers
- **cli**: the config tools keep a replaced file's permissions and refuse another account's file
- **cli**: the config tools' undo copies plain files only and never deletes a project file
- **auth**: answer 404 for the sign-on callback of a provider that is not declared or is off
- **auth**: answer 404 for the SAML addresses of a provider that is not declared or is off
- **auth**: keep a single sign-on provider off while its secret holds only spaces
- **auth**: keep a single sign-on provider off until its environment is set
- **tables**: refuse a parameter in a view query, a check or an index condition on SQLite with a sentence naming it
- **pages**: keep every cell of a coloured row readable in light and dark mode
- **admin**: name a postponed account deletion as postponed in the audit log
- **cli**: print the usage of sovrium reindex for --help, without running it
- **forms**: clean a rich-text answer on a submission held as spam and on a form drawn again after a refused post
- **forms**: forget a multi-step form's earlier answers once it is submitted
- **forms**: store a rich-text answer cleaned on the submission ledger, and clean it again each time a form draws it
- **server**: count requests without credentials to a short link or a shared design system against the per-address limit
- **tables**: a formula holding a SQL word outside the formula language is refused at load
- **tables**: withhold a view's groups from a reader who may not read the field it groups by
- **tables**: hide a formula built on a lookup, rollup or count its reader may not see, however the formula names it
- **ai**: send no trace headers with a request to an AI provider
- **cli**: delete the AI-field statuses of the rows sovrium seed replaces
- **tables**: hide a formula from a reader who may not read every field it reads
- **server**: refuse a config naming an unknown field type when it is read, with the sentence validate prints
- **cli**: refuse --only on sovrium deploy, which cannot deploy one file alone yet
- **cli**: scrub a database address's password alone and its encoded form from a problem report
- **automations**: leave out a webhook answer header that a header line cannot carry
- **ai**: state the defaults AI_TEMPERATURE and AI_MAX_TOKENS fall back to
- **cli**: keep database addresses with a password out of a problem report
- **automations**: leave out a webhook answer header whose value would hold a line break
- **automations**: refuse a signed-in browser's webhook GET that carries neither Origin nor Sec-Fetch-Site
- **agents**: count a browsing tool's model calls toward the agent's daily budget
- **ai**: bound Ollama answers by AI_MAX_TOKENS and an agent's maxTokens
- **tables**: answer HEAD on a records read as GET does, without the body
- **buckets**: mark a file downloaded from an access-checked bucket as private to its reader
- **forms**: check an answer mapped into a link like a question bound to it
- **tables**: keep a table's own export rule when it inherits its permissions
- **ai**: refuse an AI request whose body is not JSON
- **agents**: say when an agent's daily token budget starts again
- **agents**: stop a disabled agent from answering in the chat
- **agents**: count a reply whose provider reports no usage toward an agent's daily budget
- **agents**: reserve an agent's daily token budget before every model call
- **tables**: say how long record history is kept
- **agents**: keep an agent's daily token budget across restarts
- **templates**: keep page layout classes and ids out of a value a template inserts with safeHtml
- **tables**: keep page layout classes and ids out of a record's rich text
- **tables**: open links in a record's rich text without access to the opening page
- **cli**: store rich text from seed files cleaned, as the records API does
- **tables**: serve a record's rich text cleaned on every read
- **automations**: keep an admin-only engine-named field out of a record trigger's run data
- **signatures**: let an editor erase a signer only on a request her page opens
- **agents**: count a stopped reply toward an agent's daily token budget
- **cli**: refuse two bundle files a disk ignoring case or accent encoding opens as one
- **admin**: label the audit log's action filter with the column's words
- **pages**: leave out records holding no value from a not-equal page filter
- **pages**: mark a table drawn as items busy and draw placeholders while it loads
- **pages**: an awaited automation row action reads a run that outlasts the request as still going
- **pages**: keep a column at least as wide as its declared minimum
- **tables**: send nothing for an AI field whose source was emptied while its refinement waited
- **buckets**: fold a key's spelling the way a case-insensitive disk does
- **automations**: render every recorded value from the run's masked values
- **tables**: remove the status rows of records deleted outside the engine
- **tables**: judge a sort on an engine-named field by the field's own read rule
- **tables**: answer a write's author and editor as the writer's read of the record does
- **search**: match only the records a reader's list returns in the command palette
- **automations**: record a transformed listed value as masked in run history
- **tables**: leave a trashed record out of refinement until it is restored
- **tables**: clear an AI field's status with its source
- **tables**: redraft an AI field when an upsert or import changes its source
- **tables**: judge a lookup chain through a table a grant narrows
- **api**: list only the answers the trigger route sends
- **automations**: answer a run that outlasts the request with its id on every road
- **pages**: hide the browser's file control behind the file-upload button and announce the picked file
- **tables**: apply a declared read rule to an engine-named field on every read
- **account**: erase an account whose linked records hold a required link back
- **forms**: give each form on a page its own control ids
- **signatures**: answer the evidence and the export as the request's page does
- **tables**: list only the assigned records for a reader admitted through an assignment
- **forms**: post attachment fields as multipart so a browser post carries the file
- **forms**: answer a refused step in the form's language, naming the field by its label
- **forms**: show a form's success message after a send without JavaScript
- **auth**: refuse changing an account's address to one that cannot be reached, saying why
- **account**: erase a person's linked records in link order
- **auth**: refuse an invitation to an address whose account can already sign in
- **forms**: give back the place a refused submission reserved under a submission cap
- **forms**: update the record when an edit is made on a form with a submission cap
- **automations**: refuse a document converted to PDF past 100 MiB instead of reading it whole
- **auth**: keep a session bound to its address when an IPv6 address is written in another form
- **security**: read the client's address only from X-Forwarded-For behind a declared proxy, or from the one header TRUSTED_CLIENT_IP_HEADER names
- **realtime**: keep a record subscription opened with an API key open while the key is valid
- **auth**: refuse an account whose address cannot be reached, on every road, saying why
- **forms**: give each mark of a rating question a target of at least 24 pixels
- **forms**: draw a standalone rating question as marks rather than a number box
- **forms**: word every refusal of an answer in the language the form was served in
- **security**: judge an outbound address by the network it reaches, whatever its spelling
- **auth**: write a sign-in provider's name as the provider writes it
- **admin**: label the user attributes change in the audit log
- **connections**: check again that an admin may still edit operations when her consent returns
- **tables**: compare a date field with an instant by its day in a view filter on SQLite, as on PostgreSQL
- **tables**: a page shows a lookup only when its reader's records list returns the related record
- **signatures**: list and open a signing request exactly when its reader's records list returns its record
- **connections**: an app-scoped connection is connected, replaced and disconnected by an admin who may edit operations, and its status reads the shared token
- **links**: encode a short link's QR code from the configured address, and keep it out of caches
- **forms**: resolve $currentUser.isUnrestricted in a form's choice filter on the form's own page
- **auth**: answer every refused single sign-on the same way, and log which check refused it
- **forms**: a hosted form posted without JavaScript shows its success page
- **admin**: label the command-line transport and the storage actions in the audit log
- **automations**: a data merge join no longer pairs records that both lack the key, and reads the right list once
- **automations**: hold a loop's recorded detail to the step output bound
- **server**: refuse a watched save that a start-up check refuses, keeping the server and printing the check's message
- **automations**: mask an approval request's message as the run history masks the step that raised it
- **pages**: keep a record holding the empty text under a neq list on every road, as the records API does
- **cli**: a backup restored into the same kind of database no longer writes files still owed a delete or still being uploaded into the new storage folder
- **pages**: name to a page's grids only the columns its reader may read
- **ai**: answer a signed-out visitor from the rows a row-level read rule admits her
- **pages**: read a list under eq or neq in a page filter as "any of" or "none of" it
- **desktop**: name the starter app or the configuration while checking or refusing it
- **admin**: read an audit entry's details under labels in the console language
- **pages**: read a key-value entry's keys as words and a list of plain values as a list
- **admin**: show a type step's narrow-screen size in the design-system preview on a narrow screen
- **server**: refuse the development clock on an instance behind a trusted proxy
- **tables**: a record deleted while its AI refinement waits is never sent to the provider
- **forms**: send the resume email under the app's display name
- **api**: the API catalogue lists the 409 every record write route can answer
- **automations**: a record tool called over MCP, or a telemetry receiver, reached through the app's own address counts toward the record-event depth limit
- **tables**: a refused AI refinement reads failed and is logged without the record's content
- **tables**: an AI field's first draft is trimmed the same way on PostgreSQL and SQLite
- **tables**: an AI field's refinement status goes with a record deleted for good
- **automations**: a record write an automation makes through the app's own address counts toward the record-event depth limit, and a loop stops with 409 before writing
- **buckets**: a replace onto a stored file holds its key until it answers, so a file created there meanwhile is never overwritten
- **tables**: an AI field's database trigger goes when the field stops computing
- **automations**: send approval requests and notifications under the app's display name
- **auth**: send account emails under the app's display name
- **auth**: confirm a new password once it is set, with a link to the sign-in page
- **auth**: word a refused sign-up in the app's own sentences, in the page language
- **forms**: draw Previous disabled on the first question of a one-question form
- **pages**: a switch inside a panel restores its value from the page address
- **forms**: refuse an answer to a standalone choice question that is not one of its options
- **ai**: answer a chat turn with no session as an anonymous visitor in an app without sign-in
- **pages**: let a record sheet opened from a list item step through the list
- **tables**: offer in the console's filter bar only the linked records its operator may read
- **forms**: draw a form's own page again with its refused fields when it is posted without JavaScript
- **cli**: a static export under a base path prefixes the assets a dialog's form loads
- **security**: refuse a redirect target that would resolve to another site after normalisation
- **tables**: a filter on a link field compares only the linked records the caller may read
- **pages**: page text that substitutes a local-zone datetime reads in the reader's zone
- **api**: the OpenAPI document lists the button press operation and the 202 answer of a run that outlasts the request
- **automations**: the manual trigger endpoint answers 202 with the run id when its run outlasts the request
- **forms**: an empty required field is refused in the form's language, naming the field by its label
- **pages**: llms.txt lists only the config pages the sitemap lists
- **tables**: refuse a signed-out visitor's create that names an undeclared authorship column
- **automations**: a record step never writes a column the engine keeps, in every run
- **ai**: a chat command is read only against the fields the person may use
- **tables**: a record write never sets a column the engine keeps
- **pages**: draw the record of a page bound to the table its address names
- **pages**: a page requested with an API key draws its view-bound lists for the key's owner
- **tables**: a write naming a field the table does not declare is answered without telling which fields exist
- **pages**: a page drawn over a table with a read rule asks the database for the rows the reader may read
- **pages**: a filter placed inside a popover follows the page address
- **theming**: a select showing its empty choice is readable in dark mode
- **ai**: every write that changes an AI field's source marks it pending, an upsert or an import included
- **ai**: on PostgreSQL an AI field's refinement status shows on every table, whatever its name
- **admin**: name the audit-log action recorded when a manual run reveals protected fields
- **ai**: a write that changes an AI field's source marks it pending at once
- **automations**: a step that reads a record reports an AI field as refined only with its refined value
- **server**: keep developer test routes closed behind a reverse proxy, and let an app's own page at their path answer
- **pages**: a page filter on the active scope matches no row when the reader has none
- **ai**: an AI field is refined from the latest source when the source changes mid-refinement
- **cli**: the config tools refuse an unresolvable $currentUser value as validate does
- **tables**: a record read that reports an AI field as refined carries the refined value
- **forms**: a form choice filter whose list holds an unrecognised $currentUser value offers nothing
- **pages**: a page filter whose list holds an unrecognised $currentUser value admits no row
- **pages**: an island far down a panel that scrolls on its own mounts as the panel reaches it
- **ai**: an AI summary cut at its length never splits an emoji in half
- **ai**: an AI tag field on PostgreSQL is refined into a list of tags rather than a single category
- **ai**: an AI-generated field on SQLite sends the provider its prompt filled in from the record
- **ai**: an AI summary field stores the model's summary cut to its maxLength
- **tables**: a visitor of an app without auth cannot write a field she may not read
- **tables**: a row rule naming an unrecognised $currentUser reference admits no row
- **ai**: a record with a long source text can be written when a table has an AI field on PostgreSQL
- **cli**: leave an uploaded file nothing in the backup describes in the backup when restoring into PostgreSQL
- **buckets**: a failed upload, download, delete or image transform no longer sends the database's or the disk's error text to the client
- **forms**: in an app without auth, a hosted form offers a visitor only the choices a table's read rule admits
- **pages**: in an app without auth, a page leaves out the values a record copies from a related record the visitor may not read
- **cli**: a SQLite backup restored into PostgreSQL no longer turns uploads that were still in progress into stored files, and leaves them in the backup
- **buckets**: replacing a file while it is being deleted answers 409 Conflict and no longer recreates the file or leaves its bytes on disk
- **ai**: stop a chat decision that lost to a decision on the approvals API
- **tables**: in an app without auth, pages, feeds, search and the records API show a visitor the same records and fields
- **ai**: keep one person's writes from using up the app's AI refinement budget
- **tables**: bound how many webhook deliveries wait in the server
- **ai**: let admins decide the held calls of an agent no person can address
- **pages**: give a view-bound list its total from the first paint
- **pages**: draw a list inside a container on the server like a top-level one
- **theming**: derive the subtle text colour from an app's own palette
- **security**: read every spelling of a resolved address the same way
- **automations**: mask a write-only value in run history in its JSON- and URL-escaped spellings too
- **pages**: set a docs article in the app's type scale
- **automations**: handle a request to the app's own address inside the app
- **buckets**: a stored file's bytes are deleted until they are gone, even when the store refuses at first
- **migrations**: `migrate --check` lists pending config-table changes and stops calling such a database current
- **signatures**: `sovrium secret generate` prints the signing-code secret the server asks for
- **tables**: two tables reading each other's stored columns are no longer refused as a cycle
- **import**: an Excel column of dates or euro amounts keeps its type
- **pages**: an average KPI over no record shows no figure
- **pages**: a cell tone colours a number its column formats
- **pages**: a calendar labelled by a relationship names the linked record
- **pages**: a New button is withheld from a reader who may not create
- **forms**: every one-question form question can be answered with the pointer
- **automations**: a switched-off failure handler no longer runs when an automation fails
- **forms**: a hosted form page shows the app's icon
- **forms**: a form's redirectTo sends a signed-out visitor to sign in
- **forms**: a prefilled hidden field on a later step is filled and sent
- **forms**: a multi-step form follows the path its answers take
- **api**: describe the list of tables as the array it returns
- **admin**: the record Permissions tab says which fields a role reads
- **admin**: the users directory's Export CSV downloads the filtered accounts
- **admin**: the console 404's Search button is named by the word it shows
- **ai**: a provider's own API key variable reaches the running AI service, not only the boot check

### Performance Improvements

- **pages**: keep the sidebar's current entry marked without loading the island runtime
- **pages**: refresh only the parts of a page that read what was written
- **pages**: keep the first page visited on screen when the reader returns to it
- **cli**: show at once what an automation run from the shell wrote
- **tables**: keep answers in memory only on the one server of a PostgreSQL database
- **tables**: read a kept answer again when a row its foreign key names changes
- **tables**: keep a page's answers and a table's figures in memory until a write touches what they read
- **pages**: send a signed-in reader's page in parts so a slow section no longer holds back the rest
- **tables**: name the tables a lookup, a rollup or a label reads in a read set
- **pages**: patch a list in place when it reads only the fields it draws
- **pages**: show a refused batch of reads on each widget at once and ask again once after the wait
- **pages**: look up the page's data block from the change feed without loading its reader
- **pages**: read the grouping field of a list bound to a grouped view
- **pages**: read once more when a live page's change feed opens after its answers were drawn
- **tables**: count the same rows once for a grid and a figure of one page
- **pages**: draw a page once, its read bound reserved before and refunded after
- **tables**: let a records-budget admission hand back its unused units
- **pages**: compile each page's read bound from its config
- **pages**: admit a page's planned reads by how many it makes, kept per server
- **pages**: read the same rows once for elements that differ only in fields
- **pages**: read no row to draw a gallery, a calendar, a timeline, a map or a tree
- **pages**: count no page the static build writes against an address or a read budget
- **pages**: carry each row of a page's lists, grids and boards as a compact record
- **tables**: answer a compact row when a records list read asks envelope=lean
- **pages**: admit a page's planned reads before any of them is made
- **pages**: name in a page only the fields its reader may read through the views she may open
- **tables**: read the whole row when a list asks some fields of a table whose answers judge it
- **pages**: ask a grid's views' columns with its own, and never name a field a visitor may not read
- **tables**: keep a read model's repeated failure once per kind and hour, and name each limit
- **tables**: hold code read-model runs to a ceiling of runs at once
- **pages**: refuse a config whose endpoint lets a filled-in value choose the route
- **pages**: count a request for a page that reads data once at the address ceiling
- **pages**: draw a widget's first page and a figure from the read its island starts from
- **realtime**: load the code that applies other people's changes on the first one
- **realtime**: judge a live connection's reader again only when something about her changed
- **pages**: share a page reader's facts between its render reads and its planned reads
- **pages**: read a page reader's role and groups once for all the reads the page makes
- **realtime**: refuse a cell save made over someone else's change, keeping the value typed
- **realtime**: follow the page a reader is on, every thread on it, from when its reads began
- **pages**: carry a list's first page in the page's data block instead of its island props
- **pages**: plan a board's cards into the page's data block
- **pages**: plan view-bound grids and charts, a switcher's list of views and a sparkline into the data block
- **pages**: plan the figures and charts read from a system endpoint into the page's data block
- **pages**: count a page's planned reads against its reader's budget, carry refusals and bound the plan by one deadline
- **tables**: hear on PostgreSQL what seed and import write beside a running server
- **tables**: move the write generations first after a commit
- **realtime**: keep the page connection script small
- **pages**: resolve the reader once for all of a page's planned reads
- **pages**: answer a page's planned reads once, in the page, and start its islands from them
- **pages**: compile the first read of each grid, figure and chart from its config
- **tables**: tell a running server what seed and import wrote
- **tables**: count write generations on one process clock
- **pages**: stop a dialog or drawer reopening when its page is drawn again in place
- **forms**: keep a write-only value when its scripted control holds only spaces
- **pages**: mark a grid's read-ahead of its next page as a prefetch
- **pages**: look up a mounting figure with one selector
- **pages**: send the reads of widgets mounting together in one request
- **pages**: read a table again after one of its AI proposals is dismissed
- **pages**: keep what a person typed in an open record sheet when its record is read again
- **pages**: keep a write's follow-up within the reader's feeds, and never draw a stale or foreign value
- **pages**: load fewer files for an automation press and an AI proposal's review
- **pages**: a record its writer can no longer read leaves every list at once
- **pages**: follow every write of a run that outlasts its answer as it is made
- **pages**: show what the server computed after an edit, and read a list again only when the edit moves it
- **pages**: every automation press names its write and refreshes what its run wrote
- **pages**: name an action's or automation button's write when it is sent, and refresh what its run wrote
- **pages**: redraw a record page in place after a save when its app shell names its own main region
- **pages**: keep a list's items and a timeline's bars on screen with a busy cue while they read again
- **pages**: share one navigation request between a move and a reload
- **pages**: keep rows on screen with a busy cue while an element reads again, and read a grid's next page ahead
- **tables**: resolve a signed-in reader's first request in no more statements than before
- **pages**: carry fewer bytes for the in-place refresh on every page, and hear a run's later writes
- **pages**: move on after a write at once, drawing a page of the app in place
- **pages**: show a page kept in the tab only while the browser still holds its session
- **pages**: keep the query cache out of the sidebar badge
- **pages**: name the reader of a kept page by an opaque key over her whole access
- **pages**: show a page already seen in the tab at once, and forget it whenever the reader may have changed
- **tables**: resolve a signed-in reader in one statement on repeat requests
- **cli**: the seed no longer builds a record echo it throws away
- **tables**: stop re-deriving the same table facts on every record write
- **pages**: read a reader's kept grid arrangements with her roles, in one query
- **cli**: write each seeded table in one transaction
- **server**: name the same Vary on a 304 as on the answer it confirms
- **pages**: load each client runtime feature as a single script
- **server**: compress only answers to same-origin requests and navigations
- **records-api**: judge a view's grant once per aggregate read
- **automations**: read a webhook's paused automations once per request
- **records-api**: resolve a batch of reads' caller once, not once per read
- **pages**: shrink the in-page navigation click interceptor
- **pages**: read a source shared by several sections once per page view
- **pages**: show a figure the server drew without reading it again
- **pages**: send a page's widget reads in one request
- **pages**: navigate in place on every page of an app, fetching a page before the click
- **automations**: count read-only webhook runs instead of storing each one
- **automations**: read who a run acts for once per run, not once per record call
- **server**: compress pages, data answers and assets it sends
- **automations**: read a calendar feed's local times without rebuilding a time zone formatter for each one
- **tables**: a list read on a table with an AI field no longer repeats its filter
- **automations**: group the items of an aggregate step in one pass
- **forms**: serve a hosted form only the styles of the parts it uses
- **pages**: stop serving the whole stylesheet to apps whose rows open a record sheet
- **pages**: serve a hosted form's styles only to apps that have forms
- **cli**: a static export writes the form runtime only when a page draws a form
- **pages**: load the form runtime once per page however many forms it draws
- **pages**: read a list nested in each row of another list once per page
- **pages**: serve each page only the styles of the components it renders

## [0.47.1](https://github.com/sovrium/sovrium/compare/v0.47.0...v0.47.1) (2026-11-04)

### Bug Fixes

- **signatures**: draw signer codes uniformly

## [0.47.0](https://github.com/sovrium/sovrium/compare/v0.46.1...v0.47.0) (2026-11-04)

### BREAKING CHANGES

- **tables**: sign a record through the server and refuse client-written signature values

### Features

- **admin**: the audit log exports every entry its filters select as CSV
- **pages**: a download or navigation button can carry a filter channel's current filters
- **pages**: a KPI tile over a system read can poll on an interval
- **automations**: an email step can allow extra link schemes such as sovrium:
- **auth**: carry a value of the page address through an auth form's destination
- **automations**: email a failure only after several failures in a row when an automation asks for it
- **pages**: let a component template place another template with its own vars
- **design**: draw success-page actions as the app's buttons and style a form's error banner
- **pages**: rename the docs phone menu per language and style its drawer by part
- **pages**: let a container render as an HTML list
- **pages**: draw the docs rail's group chevron as an icon with its own part
- **design**: style a menu's open panel and its rows with the content and item parts
- **admin**: read signing requests and evidence in the console
- **templates**: sign an employment contract in the People template
- **forms**: write a form's signature into its bound column
- **server**: log requests cut by the idle guard and make the guard configurable
- **signatures**: remind signers and verify them by text message
- **signatures**: seal the signed document and timestamp it
- **signatures**: sign from a declared page with a signing link
- **signatures**: verify a signer by email code before signing
- **signatures**: end expired requests at their deadline and link signers to accounts
- **signatures**: draw signer marks and build the proof file
- **signatures**: expire signing evidence and erase signers on request
- **signatures**: run a signing request from send to completion
- **cli**: verify a signing evidence export offline
- **signatures**: keep a tamper-evident evidence chain for signing flows
- **pages**: describe a list page's records as an ItemList in its structured data
- **pages**: list configuration pages in llms.txt on request
- **pages**: total a kanban column and label its card footer
- **pages**: choose a tab per screen width
- **cli**: write PRODUCT.md, DESIGN.md and its sidecar into every new project
- **design-system**: export the design system as a DESIGN.md with token front matter, a sidecar and one surface brief per zone
- **forms**: let a form signature field state its statement and bind a column or signer
- **design-system**: import colours, radius, spacing and type from a DESIGN.md
- **signatures**: add signature/send, signature/cancel and a signature trigger
- **signatures**: declare signing flows under a signatures root key
- **automations**: accept a year unit in durations

### Bug Fixes

- **design-system**: draw a navigation menu's links once in a played prototype board
- **automations**: only the backup, release and bundle steps read stored files Sovrium keeps no record of
- **templates**: let the People template start with no environment
- **automations**: a hand-started run reads again the bundles and archives the operator put in storage
- **cli**: keep looking for a watched config file that does not exist yet
- **pages**: keep a paged list's way to its next page while it shows the page the server drew
- **server**: publish one status update per watched save, carrying its verdict
- **admin**: name every console control by its visible text first
- **pages**: name a composed menu trigger by what it shows, then its label
- **pages**: name the two-language toggle by its visible code first
- **pages**: draw a list bound to a table's view on the server
- **pages**: give a grid row or list item that navigates a real link
- **automations**: keep recipient addresses out of a run's send failure text
- **pages**: pin a flowing grid's header row below a sticky page header
- **admin**: the Runs figure cards refresh with the run history
- **automations**: a called run can read the files its caller wrote, and hand its own back in sync mode
- **ai**: log why the AI provider call failed when a chat request answers 502, 503 or 504
- **pages**: name an attachment after its file when its stored name is the upload key
- **pages**: keep a truncated grid column's second line under its value
- **design**: style a sign-in form's error summary with the form summary part
- **pages**: keep a sheet closed until its opener is drawn
- **pages**: name a docs zone once in the synthesised breadcrumb
- **pages**: let the docs phone menu open on a press made before the page's scripts run
- **pages**: keep the element of a text written as an empty string
- **design**: apply design.components.form root classes to a form placed with formRef
- **pages**: record-field and description-list name attachment links after the file
- **pages**: keep a grid's column headers when its first read fails
- **pages**: edit forms that list their fields show locked fields and allowed moves before saving
- **i18n**: name every toast's close button in the page language
- **pages**: draw toasts in their variant's colours and apply design.components.toast to them
- **design**: let an author's keyboard outline draw on links and buttons
- **admin**: authorizing a connection with no consent step answers a 4xx
- **pages**: a refused oauth action shows its onError message
- **admin**: connections that renew their own token read active
- **design**: key the invalid state on the refusal a form reports
- **pages**: draw a page's closing footer after its main landmark
- **pages**: fill an article's front matter into the components of its page
- **pages**: keep the docs sidebar search inside its own collection
- **forms**: keep a required Select's placeholder out of its list
- **pages**: close the sheet a record-writing form sits in when close is unset
- **pages**: close the sheet a form sits in when the form asks to close
- **tables**: answer a queued button press as accepted instead of letting it time out
- **forms**: answer a rate-limited post without JavaScript with its page in its language
- **pages**: let the keyboard drive the page search and say when nothing matched
- **automations**: spread the hourly maintenance jobs over the hour per instance
- **forms**: carry a redirect's toast to the page it lands on when that page is the form's own
- **forms**: announce a field's hint and a Select's error on the control a reader focuses
- **automations**: report recoveries and held-back failures exactly in the hourly summary
- **docs**: keep an article's earlier section address answering after it moves
- **i18n**: name the docs layout's search, outline, breadcrumb, pager and copy button in the page language
- **automations**: read multipart form bodies in webhook triggers
- **forms**: apply a link's prefill on every step of a multi-step form
- **forms**: keep every multi-step answer and refuse an empty step in the page language
- **library**: address installed Brevo operations under the v3 API root
- **admin**: swap the authenticator field for the recovery one on the console code step
- **admin**: mark automations that still need setup in the console catalogue
- **admin**: show the code syntax colours on the design system's Foundations page
- **pages**: name two-step forms and say a refused password or code on its field
- **pages**: keep data components below the fold readable to find-in-page and print
- **pages**: draw an empty filling grid compactly, without a bottom bar
- **migrations**: rename tables and fields the same way on every platform
- **pages**: warn at validate when a navigation menu nests a third level
- **admin**: stop the console error page from moving when its report appears
- **admin**: keep the Footprint page's explanations to a readable line length
- **analytics**: store the page path as the event name of every page view
- **forms**: stop repeating the label in a required field's message
- **automations**: replay a failed run from the step that failed
- **pages**: return focus after a consent choice and keep a scrolling column clear
- **i18n**: show a local-zone datetime in each reader's own zone and add a time-only format
- **tables**: apply a datetime field's date and time formats wherever it is displayed
- **pages**: let design.components style the consent banner
- **admin**: let an administrator with two-factor enabled sign in to the console
- **ai**: name the environment variable when an AI setting is out of range
- **pages**: admit admin-equivalent roles where a page or form requires admin
- **pages**: fetch only the shown copy of an image with a dark variant
- **auth**: keep recipient addresses out of mail-failure logs
- **tables**: filter a view on a date or number column on PostgreSQL
- **desktop**: tell the import screen which road a fetch or refusal came from
- **docs**: describe which writes the operator console offers
- **docs**: the analytics manual no longer claims multi-tenant row scoping
- **docs**: tell init users to add auth before importing collaborators
- **i18n**: render an empty translation value as empty text
- **forms**: show the closed notice where a page embeds a closed form
- **pages**: read one-to-many links on a page bound to one record
- **pages**: crud buttons inside a container bound to one record act on that record
- **pages**: draw a flex or a grid placed in a gallery card with its children
- **pages**: make a navigation menu work before its script loads
- **pages**: draw an empty grid inside a section as one compact line, without a header row
- **design**: read a canvas back as unchanged right after a write that inserted nodes
- **design**: write a new text's element and a new link's address from the canvas
- **design**: read a drawn engine version as unchanged after an upgrade
- **design**: read every copy a repeat draws as one page node
- **design**: draw a page closed to custom roles as a reader it admits
- **design**: carry a colour role's own light and dark values into the exported bundle
- **pages**: refresh a region held back by a confirmation once it closes
- **pages**: let responsive text alignment and wrapping override their base utilities
- **automations**: build each scheduled job afresh at every tick
- **pages**: let a list, a KPI, a chart or a message thread drive a button's read gate
- **design-system**: stop reporting a live table key as retired
- **automations**: keep a run cancelled while it waits on a browser confirmation
- **pages**: fill a table row action's irreversible confirm button in solid destructive
- **automations**: keep no request body on a minimal run's row while it runs
- **pages**: ignore a press on a button its read disables before the data scripts load
- **automations**: decode form-encoded and plain-text webhook bodies
- **analytics**: judge excluded paths against the language-prefixed path a visitor is served
- **analytics**: sweep stored events only on the first start after switching to audience-only
- **analytics**: delete a person's form-submission events when the account is erased
- **analytics**: send no page view from a prerendered page until it is opened
- **analytics**: apply sessionTimeout to page views and outbound clicks
- **analytics**: honour Global Privacy Control and Do Not Track on form-submission events
- **automations**: a hand-started run reaches only the temporary files it wrote itself
- **cli**: a hot config reload keeps the pages a missing capability hides
- **cli**: the crash-report link no longer blanks a config key on the line after an auth block
- **auth**: a social sign-in no longer joins an account on a domain an identity provider owns
- **users**: the account directory lists only people the caller may pick
- **records**: filter a relationship by a date, number or translated label on PostgreSQL
- **tables**: create a view that lists a button field on both engines
- **admin**: swap a link's Disable and Enable at once after either action
- **automations**: an update whose data template reads an absent key no longer builds invalid SQL
- **automations**: an update filtered on id alone completes with nothing updated when no row matches
- **tables**: keep a stored signature on every write road and check its image key
- **admin**: show an agent conversation in full when one message has an unexpected status
- **admin**: keep an operator font stylesheet at its own address on console pages

### Performance Improvements

- **pages**: build the page search's article index once per content change

## [0.46.1](https://github.com/sovrium/sovrium/compare/v0.46.0...v0.46.1) (2026-11-01)

### Bug Fixes

- **automations**: keep only what a run's history level allows however it ends
- **mcp**: answer run trigger data with the same masks as the admin run read

## [0.46.0](https://github.com/sovrium/sovrium/compare/v0.45.0...v0.46.0) (2026-11-01)

### BREAKING CHANGES

- **analytics**: store only audience fields by default with analytics.profile
- **pages**: refuse a record gate on a contentDir page, and hold record gates in breakpoint children and on pages with no record
- **design**: refuse a part name a component does not have under design.components
- **auth**: a directory sync lifts only its own deactivations, manages verified accounts only, and needs a 32-character token
- **automations**: a connection's credential goes only to the service it was declared for
- **ai**: an agent's record changes in a chat ask for confirmation like the generic chat
- **ai**: an agent people can chat with may not run code; the code step stays for automations
- **automations**: a public webhook has a request budget, keeps a bounded copy of each call and forgets runs after 90 days by default
- **tables**: record writes answer once committed; webhook deliveries continue in the background
- **buckets**: a public bucket accepts uploads from administrators unless it says otherwise
- **tables**: an app without sign-in serves only the tables that open themselves to everyone
- **auth**: require a verified email when a federated provider is declared
- **auth**: close sign-up unless the config opens it
- **tables**: declare business rules on a table and refuse the single-select conditions key

### Features

- **pages**: add a consent banner that holds back analytics and page scripts until the visitor accepts
- **pages**: let a page or component depend on the app keeping full analytics
- **analytics**: answer aggregate-only, rounded analytics reads under the audience-only profile
- **pages**: let visitors turn the measurement of their visits off and on
- **pages**: let a button follow what a data component on its page last read
- **analytics**: honour Global Privacy Control in built-in analytics
- **pages**: show a component only when an $app value holds
- **image**: let an image inline an SVG drawing from public files so it follows the app's colours
- **design-system**: export the code-block syntax colours in the design-system bundle
- **pages**: draw a command item's description under its label
- **data-table**: empty guidance, row count noun, second line, short ids and copy
- **pages**: KPI legend under the value, and guidance in a chart's empty region
- **admin**: filter the account directory on who can open the console
- **pages**: draw an irreversible confirm's verb as a solid destructive fill
- **auth**: say what to do next after a refused password on a sign-in form
- **admin**: leave the reads out of the audit log on request
- **design**: style every markdown article once with design.components.markdown
- **design**: style every text drawn as one element with design.components.text.elements
- **theming**: colour code blocks by syntax role from the design's own colour tokens
- **pages**: draw the docs zones and search inside the sidebar when asked
- **pages**: a list drawn through a row template follows its filter bar
- **pages**: mark the section being read in every table of contents
- **pages**: style the docs outline's active link with the tocLinkActive part
- **pages**: an image can show its own file in the dark scheme
- **design**: name the code block's copy button as a stylable part
- **brand**: rename Sovrium Academy to Sovrium Builder
- **pages**: accept repeat on a collection page and on a single-mode container
- **auth**: the account owner is emailed when a key or a passkey is added
- **pages**: give a comments thread its own title, and hide it while empty for readers who cannot comment
- **pages**: let each page publish its own RSS feed at an address of its own
- **cli**: `sovrium reindex` rebuilds the AI knowledge index from the command line
- **auth**: the two-factor lockout tells the person by email and an administrator can clear it
- **admin**: show the instance's uptime, AI provider and health on the overview
- **admin**: show who sent each form submission, a preview of its answers, and the record and runs it started
- **admin**: filter the audit log by actor, action, period and search, and export the rows you select
- **admin**: let a record sheet read nested values and follow a navigate action
- **admin**: judge the instance's health on the overview read
- **install**: verify the release signature before installing
- **admin**: name who sent each form submission, the record it created and the runs it started
- **admin**: narrow the audit log by period and search, and list its actors and actions
- **tables**: let a url button's address name the record it is pressed on
- **tables**: give calendar feed events a place and a link
- **auth**: ask for the person's name on a sign-up form
- **pages**: show lock states on edit forms and return a refused kanban card to its stored lane
- **pages**: draw a grid's delete action disabled on a record a lock rule keeps, with the lock's message
- **pages**: show locked fields as disabled and surface the rule's message in the form, drawer, grid, kanban and calendar
- **tables**: enforce business rules on every record write and report locked fields on reads
- **cli**: generate a typed client for the records API
- **cli**: import a Supabase project
- **api**: allow a configured list of origins on the records API

### Bug Fixes

- **pages**: keep a confirmation opened while a region was being refreshed
- **admin**: ask the links pages' 24-hour period for daily figures
- **theming**: nothing keeps animating on an idle page under reduced motion
- **admin**: let the account's role badge wrap instead of clipping
- **admin**: say so when an erasure request is refused
- **admin**: point an account's access section to Access › Reach
- **admin**: name the overview's empty attention line as the console shows it
- **admin**: Request erasure stays hidden while an erasure is pending
- **pages**: accept a read gate whose grid is placed from a template with a key
- **admin**: records actions wait for a working read, and the palette offers only pages that exist
- **analytics**: start fresh visitor identifiers each day and on every restart
- **tables**: a grid that fits on one page no longer announces its count line as page navigation
- **admin**: the sidebar version reads v and its number as text, and nothing when none is declared
- **pages**: match nothing when a page data filter value resolves empty or to text its column cannot hold
- **pages**: the search palette offers each destination once
- **analytics**: stop claiming the built-in analytics settles GDPR consent
- **pages**: a menu's link rows read in the same ink as its other rows
- **desktop**: register sovrium:// links on Linux without update-desktop-database, and close a second Windows launch during startup
- **auth**: offer Forgot your password? only when the instance can send mail
- **pages**: keep tab and step labels with their gated bodies, and repeat in every child list of a record-bound component
- **tables**: name an empty grid's guidance line with the empty-description slot
- **tables**: mark a column's second line as its caption
- **pages**: keep a single-space text that separates two inline siblings
- **admin**: console lists count their rows and drop the View menu they do not need
- **islands**: never swallow a press held for an island that fails to load
- **api**: check field read permissions on every node of a records filter
- **admin**: the audit log reads in words and hides reads until asked
- **api**: refuse a records filter value its field cannot hold with a 400 naming the field
- **admin**: account actions protect your own account and name the person they affect
- **admin**: Footprint gets its own page, Analytics loses its tabs, empty lists say what fills them
- **pages**: a mistyped filter-bar condition leaves a row-template list empty instead of failing the page
- **admin**: the command palette opens on the console's pages and names only declared data
- **pages**: draw a text with element kbd as a kbd
- **design**: let a type-scale step's letter spacing replace a heading's default tracking
- **admin**: sign-in, sign-out and reset pages say what happened and what to do next
- **islands**: keep the first press made on an island before it is live
- **theming**: paint a code block placed in a breakpoint's responsive children like any other
- **pages**: resolve relative dates in the conditions a filter bar publishes to a row-template list
- **pages**: word the console search palette from what the app declares
- **pages**: a text whose content resolves to nothing draws no element
- **pages**: a control publishing an empty value keeps the grid's static query value
- **i18n**: keep rendered Markdown through the language script, and navigate on a language switch
- **i18n**: stop a translated new-tab link drawing a visible space
- **assets**: serve captions as text/vtt and answer HEAD and range requests correctly on public files
- **pages**: apply a component's record gate at the top level of a collection page
- **media**: honour a default track and hold a video or iframe at its aspect ratio
- **admin**: mark the reader's own row in the account directory
- **pages**: put Cancel before the verb in every confirm
- **admin**: name local file storage by its folder, not its host path
- **pages**: keep row checkboxes where Export selected is offered, and hold the top pager while a grid first reads
- **pages**: a data table whose rows fit on one page draws no pager
- **theming**: a scaleUp animation with no easing settles without overshooting
- **pages**: overlays open and close without motion under reduced motion
- **theming**: raise the default focus ring and status text to WCAG AA
- **pages**: let a page name its own main region beside its sidebar and header
- **design-system**: the exported theme stylesheet declares the app's font families
- **design**: a heading carrying a type-scale step takes that step's weight
- **pages**: keep the docs tabs when the sidebar groups are collapsed
- **design**: set headings in the body face when a design declares no title face
- **design-system**: name the default language beside the voice pronoun in exports
- **server**: keep the request on error reports from API handlers
- **admin**: console pages keep a clean outline and offer a way on from a failure
- **admin**: destructive actions state their consequence
- **admin**: overview leads with one line when nothing needs attention
- **admin**: console text follows the type scale, and theme lives in the account menu
- **admin**: stop the conversation title skipping a heading level
- **admin**: show an interrupted reply's footnote in the console's language
- **admin**: name the conversation viewer's landmarks in the console's language
- **design-system**: ship only the Geist faces the component kit still draws
- **design-system**: mark every exported measure token as declared or inherited
- **design-system**: drop the spaced em dash from the exported design brief and component kit
- **design-system**: drop the spaced em dash from component catalogue copy
- **pages**: mount islands placed in component slots and through references
- **cli**: check translatable seed values only in the tables a run writes
- **cli**: plan only the tables in --table scope and document the backslash escape
- **cli**: order seeded tables without counting many-to-many links as a cycle
- **cli**: look up a seed reference into a table outside --table on that file's merge key
- **cli**: match an upsert merge key on a translatable field in every language
- **cli**: watch a missing file a refused $ref names and reload once it exists
- **ai**: field refinement counts the calls it starts and reads its budget through the environment port
- **auth**: a sign-in by link or code refuses to start without its second-step hook
- **auth**: a display name is cleaned once, whichever road opens the account
- **api**: name the too-many-code-attempts answer in the error catalogue
- **auth**: signing out forgets the language chosen in that browser
- **auth**: a sign-in through Google or another provider follows the SSO-owned-domain rule
- **auth**: changing the account email first asks the current address and needs a recent sign-in
- **pages**: the history panel shows its empty-state message when a record has no change
- **desktop**: the screens shown while an address is checked no longer call it a bundle
- **ai**: knowledge search returns a document's passages only to people who may use the agent that declares it
- **ai**: an SVG attached to a chat is downloaded, never rendered on the app's origin
- **auth**: device-code and passkey challenges are budgeted and their expired rows are swept
- **auth**: sign-in codes and links share one send budget per address, and repeated wrong codes lock the address for a while
- **pages**: draw the favorites star only for a signed-in reader
- **pages**: fill neighbour record references inside a translated value
- **pages**: drop HTML comments and raw HTML from markdown pages instead of printing them
- **automations**: credentials and secret bodies never follow a redirect to another site
- **pages**: answer 404 for a content directory that does not exist and warn at validate
- **ai**: speech-to-text, attachments, knowledge search and field refinement share the per-person budget the chat already has
- **automations**: a spreadsheet that inflates past its declared size is refused before it fills memory
- **migrations**: refuse a required field without a default on a populated table
- **pages**: read a feed heading's date in any position and write it at UTC midnight
- **pages**: filter a server-drawn list on a many-to-many field by its linked records
- **auth**: sign-in links and codes are stored hashed and expire within an hour
- **auth**: a sign-in link, code or reset request answers in the same time for a known and an unknown address
- **auth**: a link or code sign-up obeys the avatar, name, language and notification rules
- **auth**: signing in by link or by code asks for the second step like a password does
- **ai**: an agent's email, web and file actions wait for approval when a person is chatting
- **install**: check the release signature on stock macOS instead of skipping it
- **desktop**: sign the macOS engine with the JIT entitlement alone
- **desktop**: refuse an update whose signature names another version
- **docker**: bind the image's server to every interface by name
- **automations**: a webhook's deduplication memory stays bounded
- **automations**: a webhook opened from another site never runs as the signed-in visitor
- **tables**: webhook retries are bounded and one slow receiver no longer delays the others
- **auth**: a password reset or turning on two-step verification signs out every other session and revokes the account's API keys
- **auth**: an API key can call the records API, never the account's own settings
- **tables**: cap webhook retry attempts and floor the first retry delay
- **cli**: give the generated client's requests a timeout
- **pages**: give a content-directory page's synthesised sharing card an og:url equal to its canonical
- **pages**: resolve frontmatter references in declared Open Graph and Twitter titles and descriptions
- **records**: an upsert row that stops matching inside the write is judged as the record it creates
- **desktop**: the import consent says when a project contains code
- **cli**: `sovrium init --from-url --inspect` reports what the project contains
- **records**: deleting a trashed record for good fires no second delete event
- **auth**: one membership per person and organisation, kept by a unique index
- **records**: business rules judge a trashed record before its permanent delete
- **records**: a record's files are purged only after its delete is committed
- **records**: batch refusals name the fields the caller is allowed to read
- **records**: an upsert judges every row it matches, including one matched late
- **automations**: browser steps keep WebSockets away from an allowed host whose name resolves to a private address
- **cli**: a remote config, bundle or import source is checked against the private-network rule on every redirect hop
- **auth**: two-factor code checks share the per-address rate window
- **cli**: `sovrium dev --external-database` asks for no password on an app that declares no sign-in
- **auth**: magic-link and email-code sign-up follow the rule that an SSO-owned domain signs in through SSO only
- **automations**: refuse a browser step whose settings fail its schema before running it
- **automations**: refuse a file step whose settings fail its schema before running it
- **automations**: let a record update step name its row by id, as documented
- **automations**: refuse a document step whose settings fail its schema before running it
- **automations**: refuse a PDF step whose settings fail its schema before running it
- **auth**: let an administrator read the organisation's groups whenever they joined
- **cli**: rebuild an administrator's organisation membership as a seed run makes it
- **automations**: refuse an action whose settings fail its schema before running it
- **auth**: decide proxy trust from one parser
- **server**: create the data directory private from the first file it holds
- **tables**: a lock rule binds a restore as it binds a delete
- **tables**: judge an upsert's updates under the same lock as any update
- **tables**: a closed table answers the same way whatever the request body
- **server**: keep the database and stored files private to the service account
- **server**: answer only the hosts a local server is meant to serve
- **security**: refuse state changes from a foreign origin on every route
- **buckets**: a public bucket on an app without sign-in refuses the deletes and overwrites it does not open to everyone
- **server**: cap request bodies per route instead of per upload size
- **tables**: make webhook delivery retries interruptible on shutdown
- **tables**: stop the presence reaper and connection recheck with the server they belong to
- **templates**: stop the sign-in page assuming its reader signed up
- **connections**: refuse test tokens on any public deployment
- **tables**: judge a record under one lock whatever spelling of its id a write uses
- **tables**: judge business rules against the row as it is written
- **automations**: free an automation's concurrency slot when a queued run is interrupted
- **pages**: keep the pinned save bar and per-column sections on a main-aside form
- **pages**: keep every line of a multi-line field when an edit form opens and saves
- **pages**: follow a navigate item pressed in a table's action column
- **ai**: rebuilding the knowledge index needs an administrator
- **auth**: the first-admin link works on an app that declares agents
- **cli**: sovrium client writes only the tables and fields its audience may read
- **cli**: the config write tool refuses a path through a linked folder
- **tables**: refuse a visitor's comment edit or delete before reading the comment
- **cli**: a preview refuses production credentials unless asked
- **docker**: run the image in production mode
- **cli**: say when a template or bundle contains code before creating the project
- **desktop**: sign the app shell with the minimum entitlements
- **auth**: an API key cannot change notification preferences or delete the account
- **auth**: list other accounts only where the app needs to pick a person
- **desktop**: a link can only create a project from a bundled template
- **cli**: sovrium dev never seeds a known password into an external database
- **ai**: cap chat requests and message length by default on a metered provider
- **tables**: refuse an upsert the caller may not make before reading any record
- **pages**: drop plain-http allowed origins on any public deployment, not only under NODE_ENV=production
- **tables**: clean rich text and check formats on every road that writes a record
- **ai**: a confirmation token works only for the person it was issued to
- **forms**: accept files only for the fields a form declares
- **server**: warn when a public origin runs with a relaxed posture
- **pages**: show a neighbouring record's values as text inside page content
- **tables**: a url field accepts only web addresses
- **email**: require TLS on the mail connection unless the server is local
- **server**: decide every security behaviour from the deployment posture
- **templates**: the business starter admits new people by invitation
- **email**: never print sign-in links on a public deployment
- **pages**: keep dates and every multi-select choice when saving an edit form
- **automations**: a code step sees only the variables the config declares
- **connections**: use PKCE on every OAuth connection unless the provider refuses it
- **automations**: judge outbound requests by the address a name resolves to
- **auth**: sign every session out when a password is reset
- **auth**: keep API keys off organisation changes and invitations
- **auth**: let only administrators register OAuth clients
- **pages**: show an inviter's name as text and keep page values out of declared scripts
- **auth**: expire API keys by default and keep them off the admin plane
- **auth**: refuse password accounts on a domain an identity provider owns
- **pages**: show a tab panel's text as text
- **auth**: keep group membership and organisation changes to administrators
- **pages**: show route and query values as text inside HTML content
- **database**: create the agent-user columns through migrations
- **telemetry**: put a deadline on OTLP exports and PostgreSQL listener connects
- **tables**: let the server finish AI field work started by a record write
- **pages**: check every address the browser is sent to from a page action
- **automations**: refuse an email suppression behind a form trigger inside a branch
- **ai**: use the provider's default model when AI_MODEL is unset
- **auth**: stop seeding OAuth2 connection tokens when a user signs up
- **admin**: count only the record-trigger runs on the table a submission wrote into
- **auth**: keep a no-auth app from loading better-auth for the ended-session redirect
- **automations**: say when an email link is dropped for its scheme
- **admin**: export the nested columns of a selected console grid
- **admin**: keep the audit log's server-side search results on screen
- **tables**: answer an empty view page in the shape of any other page
- **pages**: render the footer badge as a line, not a second footer
- **pages**: let a markdown table wider than its column scroll inside it
- **tables**: keep a view's withheld fields out of a url button's address
- **pages**: say through aria-pressed whether a reader's own-row toggle is on
- **pages**: draw a page's leading header before its main landmark
- **tables**: allow a public view on a table with row-level read rules
- **pages**: fold a kanban column to its heading's width on a phone too
- **pages**: show the whole period title of an event calendar on a phone
- **pages**: fill every month, quarter, year and week of a chart with fillEmpty
- **tables**: tell when a formula's read grant is narrowed by what it reads
- **pages**: make a toggleElement button a keyboard disclosure
- **theming**: expose the theme toggle state and give it a usable target
- **pages**: announce a section as a region only when it is named
- **tables**: tell when a formula reading the clock is frozen at save time
- **pages**: print list columns on SQLite as on PostgreSQL on a page bound to one record
- **pages**: read a datetime the same way, in the field's time zone, on every surface
- **pages**: send a sign-in redirect to the page in the visitor's language
- **pages**: draw the not-found page for the signed-in reader on unknown addresses
- **design**: keep diff signs off the frame edge and added lines at AA contrast
- **seo**: resolve translation keys in llms.txt and head its sections with the sidebar's group labels
- **pages**: refresh cached pages when a form they place by formRef changes
- **pages**: make code blocks that scroll sideways reachable by keyboard
- **seo**: read a content article's sitemap lastmod from its front matter, never its file time
- **pages**: fill invitation tokens inside a translated value
- **pages**: resolve a translated field label in a row-expand panel
- **pages**: read the select placeholder key in a crud form's empty row
- **languages**: translate the overlay placeholder, the code copy button and the summary colon
- **languages**: draw the guest comment form, grid checkbox cells, a drawer's empty thread and the sign-up refusal in the page language
- **seo**: name content-directory languages by their locale and list index alternates in the sitemap
- **seed**: name the record and field when an upsert merge key is empty
- **seo**: name and link breadcrumb sections, date and language synthesised articles, and use the index's canonical
- **design**: write only the pages named by --page in a split config
- **seo**: resolve translation keys and app references inside authored structured data
- **seo**: take the sharing card's locale and title from the page when it declares none
- **pages**: keep the marquee gap at the seam where the band loops
- **seo**: resolve record values in sharing card titles and image descriptions
- **pages**: mark a sidebar footer link to the current page as current
- **seo**: resolve app references in the sharing address and share attachments as file addresses
- **pages**: mark the destination's sidebar entry after a swap from a fetched entry's page
- **automations**: send one email per restart for the runs it interrupted
- **design**: keep the sidebar ink on an entry the browser un-marks
- **pages**: apply a list's list part classes when its rows are drawn from children
- **automations**: hold back repeated failure emails when the run history cannot be written
- **automations**: give an update run's previousRecord its many-to-many links
- **api**: list a created record's many-to-many links in its 201 answer
- **api**: refuse a created record's undeclared field with a 400 naming it
- **auth**: send magic-link and reset links with one token and true wording
- **pages**: draw a container among a board card's children
- **pages**: draw a form picker's suggestions on a popover surface
- **pages**: narrow a form's select field to the options it lists
- **auth**: keep a session through browser updates and say when one ended
- **api**: store an inline attachment sent by an update, as a create does
- **pages**: send a form's fields as the input of the automation it runs
- **pages**: show a save's toast when it reloads the page it was made on
- **pages**: follow onSuccess navigate after a crud update button writes
- **forms**: answer a form posted without JavaScript on its own page
- **pages**: drive a form's relationship picker from the keyboard
- **pages**: confirm a delete on a record page before removing the record
- **forms**: announce a form's success page and move the focus to its title
- **forms**: set form reasons at the label size and draw inputs with the input token
- **forms**: keep a hidden prefill drawn from a translated column
- **languages**: a page write fills the language the page was shown in
- **forms**: name a taken value by its label in the page language
- **forms**: read a translated takenMessage in the language the form was served in
- **forms**: write a form's format refusals and rate-limit notice in the page language
- **migrations**: convert a field renamed and made translatable in the same edit
- **migrations**: repair SQLite update triggers an earlier release left on renamed tables
- **cli**: complete the scaffold's reporting section
- **cli**: prefill the domain, kind and verification of a crash report and print its signature search
- **mcp**: offer write tools only to roles the table admits
- **tables**: refuse a single-id update on a composite-key table before reading the row
- **tables**: name a locked field by its label in the default lock message
- **tables**: refuse an update whose record cannot be read before its rules are judged, and keep unreadable fields out of a refusal
- **ai**: report a business rule's message when the chat cannot create a record
- **forms**: refuse a hosted-form edit that breaks a business rule with a 400
- **ai**: report a business rule's message when the chat cannot change a record
- **automations**: fail a run that breaks a business rule without retrying it
- **api**: let a refused delete report its rule without naming a field

### Performance Improvements

- **islands**: mount an island when it can be seen or used
- **ai**: a chat attachment's text is extracted once, not on every turn
- **pages**: send tab panels once, as markup, instead of inside the tabs island props

## [0.45.0](https://github.com/sovrium/sovrium/compare/v0.44.0...v0.45.0) (2026-10-26)

### Features

- **pages**: read a collection page's slug from one translatable field, per language
- **tables**: let a translatable text field be unique within each language
- **tables**: map CSV columns onto each language of a translatable field in the import wizard
- **tables**: carry every language of translatable text in exports, webhooks and automations
- **tables**: read translatable text in the page language in views, boards, galleries and lists
- **tables**: filter, sort and search translatable text
- **tables**: write translatable fields one language at a time, and edit every language in the console
- **desktop**: open a starter app from a sovrium://new?bundle= link, with its demo data
- **cli**: reset a local admin's password from the command line
- **cli**: load a bundle's demo data and print a sign-in when it is imported
- **cli**: carry the project's PROMPT.md and CLAUDE.md in a bundle
- **pages**: give a collection page one slug field per language, paired as hreflang alternates
- **tables**: serve translatable fields in the reader's language
- **cli**: open a Sovrium bundle as a new editable project
- **tables**: store translatable text fields as one value per language
- **mcp**: offer the project's own PROMPT.md and CLAUDE.md to the assistant as a prompt
- **desktop**: connect Claude Desktop in one click, with a backup and without touching other servers
- **desktop**: add a per-project "Let my AI edit" switch to Connect your AI

### Bug Fixes

- **cli**: list the bundle and URL flags in init's help, and give admin reset-password its own help
- **migrations**: keep SQLite triggers valid when a table gains its first lookup
- **cli**: restore --force replaces a populated PostgreSQL database in one transaction
- **pages**: read a json column as its structure on a record-bound page on SQLite
- **pages**: leave og:image and twitter:image out when the sharing image is empty
- **i18n**: translate a comments thread's placeholder, guest form and empty state
- **i18n**: say a refused sign-in in the page language
- **i18n**: draw a description list's checkbox as Yes or No in the page language
- **pages**: resolve $app references in a page's canonical address
- **i18n**: name the data grid's phone View menu in the page language
- **automations**: hand a record trigger's run the record's many-to-many links
- **tables**: make the documented formula functions work on both engines or refuse them at boot
- **templates**: print the AI assistant note once in a scaffolded .env.example
- **templates**: restore the blog's RSS note on BASE_URL in its scaffolded .env.example
- **forms**: refuse a prefill outside a field's options and name a server-filled value the form refuses
- **tables**: compute IF formulas on PostgreSQL as on SQLite
- **skills**: mark skills written by a non-release build with a dev version
- **forms**: fill an embedded form's hidden field from the page's query string
- **forms**: keep the value a page rendered into a hidden field instead of its default
- **tables**: keep the links of two many-to-many fields to the same table separate
- **cli**: never write a signed link's signature into the project or the terminal
- **cli**: read a remote config's format from its path or Content-Type, not its query string
- **formulas**: run CHR() on SQLite instead of refusing the app at boot
- **desktop**: open a project on the config file its folder actually holds

## [0.44.0](https://github.com/sovrium/sovrium/compare/v0.43.1...v0.44.0) (2026-10-25)

### BREAKING CHANGES

- **forms**: refuse disabledWhen on a hosted form field, deprecated since 0.43

### Features

- **design-system**: write imports through $ref partials into the file that owns each value
- **cli**: load uploads into the PostgreSQL database on a SQLite-to-PostgreSQL restore
- **automations**: extract AAC audio from Matroska videos into .m4a
- **automations**: measure what a supervised app holds, and a sovrium usage command
- **automations**: in and notIn condition operators, and branch paths with no actions
- **cli**: restore a SQLite backup into an empty PostgreSQL database
- **cli**: notice a lookup that reads empty for a role allowed to read it
- **cli**: name the account created by sovrium admin create with --name
- **pages**: word or drop the counts footer of a ratio KPI
- **design-system**: draw a page export as a chosen seeded account
- **forms**: let a form field bound to a select column offer a subset of its options
- **cli**: share a preview of an app with sovrium preview, and promote it with deploy --from-preview
- **skills**: add an opt-in design-first mode for page changes
- **server**: keep a public dev-mode instance out of search indexes with SOVRIUM_DEV_PUBLIC
- **cli**: sovrium templates lists the templates the binary embeds
- **cli**: sovrium init and sovrium skills write a config-editor subagent for Claude Code
- **skills**: add the sovrium-agents skill
- **skills**: add the sovrium-security skill
- **skills**: add the sovrium-performance skill
- **skills**: add the sovrium-design skill
- **cli**: sovrium dev boots a fresh seeded state and dev mode replaces the demo notice

### Bug Fixes

- **templates**: explain BASE_URL again in the scaffolded .env.example
- **docs**: match the Scalingo deploy guide to the project init scaffolds
- **pages**: count a ratio KPI bound to a view over every row of the view
- **pages**: match startsWith and between in a page data source instead of comparing as equal
- **pages**: a record page bound by a column its reader cannot read answers not found
- **pages**: draw a rollup over a numeric formula or an id as a number
- **buckets**: honour STORAGE_PROVIDER=bytea and refuse an unknown storage backend at startup
- **forms**: an embedded form fills the element it is placed in
- **tables**: match %, \_ and backslash literally in view and lookup text filters
- **tables**: store duration fields as whole seconds on PostgreSQL
- **automations**: refuse a record filter operator that cannot be compiled instead of matching equality
- **automations**: compile notContains in record-step filters instead of matching equality
- **cli**: keep an edited skill file on refresh and refresh the rest
- **pages**: open a themed select on its empty row when no default is set
- **pages**: paint a card badge in its declared tone and classes
- **realtime**: admit presence on a record page by the record its segment names
- **pages**: answer 404 for a record segment its column type cannot hold
- **pages**: match an inline form's parent record as its page does
- **design-system**: keep the space an edited literal starts or ends with in a page import
- **design-system**: read a named spacing step's class back as its value in a page import
- **pages**: let a folded kanban column give its width to the open ones
- **design-system**: import a seeded page canvas against a drawing made the same way
- **pages**: read a field of the reader's own joined row on each item
- **pages**: print a relationship or a person by its label in page text
- **forms**: lay a checkbox field out beside its label
- **pages**: keep a relabelled text chip in its chip and its tone in a grid
- **pages**: draw a grid's count and rollup columns as the values they compute
- **pages**: keep an empty grid's message inside the visible width on a narrow screen
- **pages**: crud buttons on a record page act on the page's record
- **pages**: match a record route segment by column, else by id
- **pages**: an avatar on a record page reads the page's record
- **forms**: put an embedded form's className on the element that names it
- **pages**: keep a grid's action columns on a phone when its rows open the rowExpand panel
- **cli**: find an identifier written with underscores with sovrium docs search
- **cli**: sovrium init and the template repositories no longer carry Scalingo deploy manifests

## [0.43.1](https://github.com/sovrium/sovrium/compare/v0.43.0...v0.43.1) (2026-10-24)

### Bug Fixes

- **automations**: start a code step's worker with its code instead of sending it as a message
- **pages**: keep the language switch on the app's own paths
- **pages**: trim a published address's slashes without backtracking
- **desktop**: build the Linux app again so the updater manifest is published

## [0.43.0](https://github.com/sovrium/sovrium/compare/v0.42.0...v0.43.0) (2026-10-24)

### Features

- **admin-console**: add a Show routine runs switch to the run history
- **library**: add "Download my data" to the account settings block
- **automations**: hide routine runs from the admin run history by default
- **tables**: draw a data grid's caption in its bottom bar
- **automations**: run each code step on its own worker thread so a busy step cannot stall the server
- **library**: add a scheduled email broadcast recipe
- **automations**: send bulk mail with one-click unsubscribe, suppression, bounce intake and campaign counts
- **server**: frame a hosted preview only from the origins you name, behind a preview token
- **library**: add points, leaderboard and paid membership entries
- **automations**: build an .ics invite for one event and attach it to an email
- **automations**: compute record figures in the database from a workflow
- **tables**: add a day-relative-time-seconds format and draw every relative stamp as a time element
- **automations**: edit and moderate a record's comments from a workflow
- **automations**: run a machine session webhook as the system when its key caller asks
- **automations**: answer 304 to a webhook pull whose rendered answer has not changed
- **automations**: keep no run row for a scheduled run that succeeds under history none
- **automations**: add history 'none' and a system run for machine session webhooks
- **automations**: declare comment update and moderate, calendar exportIcs and record aggregate
- **telemetry**: count each automation run's statements, transactions and catalog lookups
- **cli**: append a new page to a TypeScript config's pages array
- **pages**: serve, pair and redirect a page's translated slugs
- **records**: let a record update replace a many-to-many field's links
- **pages**: give a page a translated path in each language

### Bug Fixes

- **forms**: size a hosted form's Select by its input classes
- **forms**: point a hosted form's island imports at the hashed entry
- **pages**: show a date rollup as its day on every database
- **forms**: draw the endpoint form's select and the multi-person picker with the design-system Select
- **design-system**: refuse a reshaped board that carries no export stamps
- **admin-console**: show the submissions inbox note in the grid's bottom bar
- **pages**: open a switch mirrored in the page address in the state the address names
- **admin-console**: draw the design system pages' titles at the console's page-title size
- **cli**: reload a linked config file saved while start --watch was still reading it
- **types**: make a misspelled automation step fail the TypeScript check of an app config
- **cli**: say that the migrations are embedded when the binary reports
- **pages**: draw a record's text on a design board the way the served page does
- **admin-console**: draw no toolbar above a link's one-row definition table
- **library**: draw the page-header block's title at the size of other page headings
- **admin-console**: name what failed first in console read errors
- **automations**: warn when a session webhook answers with a shared cache directive
- **migrations**: boot after a computed field becomes a stored one under a new name
- **forms**: draw a hosted form's multi-select and one-question choices with the design system
- **admin**: offer Retry when the API keys list fails to load, and pair a failed run's report and Retry as a failed grid does
- **admin**: name an account's sign-in methods in words on its console page
- **tables**: leave the grid pager's summary empty when the grid holds no rows
- **admin**: drop the "report it" sentence from the console error page when the failure has a known fix
- **admin**: show "Not yet claimed" for an account nobody has claimed instead of Active
- **migrations**: boot after renaming a rollup, lookup or computed field
- **admin**: name a many-to-many link's records in the console records grid
- **ai**: let a chat figure run over a field a per-record grant opens
- **agents**: give a step the server ran during a chat turn a readable name in the conversation viewer
- **agents**: name the built-in tools in the operator's language on the console
- **forms**: show a hosted form's date-and-time defaults in the field's time zone
- **connections**: count HTTP, webhook and AI steps as uses and lead a failed run to its connection
- **connections**: read a static-secret connection whose credential variable is unset as not-configured
- **tables**: confirm a CSV import with the plain "N records imported" line
- **pages**: load the island runtime once when a client-side swap imports a new island
- **forms**: warn that disabledWhen on a hosted form field has no effect
- **connections**: name an unconfigured connection by its label in a skipped run's reason
- **auth**: drop the "Or with your email" separator when Sovrium Cloud sign-in is off
- **admin**: offer a signed-in member Go to the app and Sign out on the console 404
- **admin**: address an account page by the account's id instead of its email
- **seo**: list the rows an anonymous visitor may read under a row-level rule in the sitemap
- **pages**: resolve a comments component's $record.id against the page record
- **seo**: leave a canonical or sharing address out unless it is a web address
- **seo**: resolve record values in share descriptions and fall back to the page description
- **cli**: write the interactive-component bundle into a static build
- **pages**: keep the New row entry on a phone once the grid holds rows
- **cli**: warn about a page whose markdown file does not exist
- **cli**: reload a config saved while start --watch was still reading it
- **cli**: record the config history of a project opened through a symbolic link
- **automations**: skip a run whose token-grant credential reads an unset variable
- **cli**: draw and play a record page's view from its record on the Prototype board
- **automations**: select only the listed fields in a record list step
- **cli**: draw a grid's seeded cells with their column format in the page export
- **migrations**: remove the unpacked migrations folder after each use
- **migrations**: keep the foreign keys of a loop of links on SQLite
- **records**: filter a many-to-many field through its links
- **cli**: play links, tabs, menus, selects, sign-in and automation buttons on the Prototype board
- **records**: answer 409 when deleting a record other rows still link to
- **cli**: draw slug and content-folder pages at an address they serve
- **tables**: read a view declared with a numeric id by that number
- **records**: judge a computed-field write after every permission check
- **cli**: describe the config as it is written in the emitted types, and look options up on that side
- **install**: stage the binary and rename it into place, so an upgrade never rewrites the running file
- **records**: refuse a write to a computed field on every update
- **cli**: match an unstamped page drawing by position only when its shape is unchanged
- **seed**: a reset restores OAuth clients, connections and the organisation, and clears small settings
- **cli**: carry the rules drawn on a new page's nodes, and keep a re-imported canvas unchanged
- **seed**: a reset's baseline can no longer be changed from inside the app
- **docker**: let the image's non-root user write its data directory
- **seed**: a reset returns kept accounts to their baseline instead of stripping them
- **pages**: open date fields prefilled in edit forms on PostgreSQL
- **seed**: write no activity-log entry for the rows a seed run writes
- **cli**: keep in-page links and popovers working on a multi-view prototype board
- **cli**: judge the prototype board's writes by the app's own write gates
- **pages**: let an edit form save a column whose name ends in \_\_clear
- **cli**: keep every id on the stateful prototype board unique across its views
- **cli**: play the stateful prototype board under the role's read and write rules
- **pages**: keep client-side navigation inside a console served at the root path
- **pages**: read a conversation redraw's opened position strictly
- **cli**: never leave a rewritten config more open than it was, even mid-write
- **pages**: an auto-saved edit form keeps links made meanwhile on a list it left alone
- **pages**: keep the language and trailing-slash redirects on the site
- **pages**: keep a conversation's New marker in place while the reader is on it
- **pages**: keep links made meanwhile when a save leaves a link list untouched
- **tables**: refuse a count, rollup or lookup filter that compares to $currentUser
- **records**: fill the online and offline user directory up to its limit
- **cli**: refuse a page data source sorting or filtering on an undeclared field, in a dry run too
- **cli**: keep the base path in a static build's canonical and sitemap URLs
- **cli**: refuse an unreadable seed list file on a page export, naming it
- **cli**: keep a config's permission bits when design-system import rewrites it
- **design**: refuse svw, dvw, lvw, none and lh as spacing step names
- **cli**: publish the built sitemap at the site's own origin and languages
- **pages**: keep a contentDir include pattern inside its directory
- **pages**: never send a password reset link to a wildcard page
- **cli**: write each language's pages once, at their own address, in a static build
- **design**: mint the info status colour on the default theme
- **pages**: revalidate a page whose output differs by session
- **pages**: read a graph or matrix entry's view for the visitor
- **pages**: escape a reader value written inside a JSON filter
- **pages**: match no row for a reader email the account does not have
- **tables**: read contains on a list of people as membership in views and counts
- **design**: honour replace: true on the sidebar box and the tab strip and panels
- **pages**: keep a record's links when a save that removed one is refused
- **design**: refuse spacing step names that would redefine a size utility
- **pages**: make a contentDir sidebar list only the files include matches
- **pages**: refuse two pages declaring the same address
- **pages**: name a custom 404 page's favicon from the site root at any depth
- **pages**: send a page form's password reset link to the app's own page
- **pages**: revalidate a page naming the reader through a typed reference
- **tables**: resolve the reader inside a view filter's list of values
- **pages**: link a stored file only through a web address
- **pages**: draw a many-to-many field on an edit form as the multi-value picker
- **pages**: keep a phone-rows item's links out of the button that opens its row
- **pages**: resolve translation keys in a page's canonical and sharing address
- **pages**: let a list nested in another list's row read its own records
- **i18n**: never prefix a page's language twice in its alternates
- **tables**: resolve the reader in a view's filters
- **pages**: resolve the reader in a sidebar's fetched source query
- **pages**: thin chart category labels to the width they are drawn in
- **pages**: order a chart's number categories counting up
- **pages**: read many-to-many links on a page bound to one record
- **pages**: match a record visibility gate naming the reader
- **pages**: format a phone-rows item's title like its cell
- **pages**: draw the pager on a grid that declares no pagination
- **pages**: draw each file of a multiple-attachments field as its own link
- **pages**: pre-fill a text default that merely starts with a dollar sign
- **pages**: honour a kanban card child's record visibility gate

### Performance Improvements

- **cli**: write only the reached part of the island bundle into a static build
- **ai**: read a chat reader's row grants once per turn
- **activity**: read a reader's row grants once when opening an activity entry
- **buckets**: compare storage keys without splitting them into characters
- **pages**: keep a sidebar's fetched entries on screen across a client-side swap
- **records**: narrow the mention picker's directory read to people whose role could read the record
- **telemetry**: leave the health route out of performance sampling
- **automations**: stop re-reading the automation definition on every scheduled fire
- **records**: cache table columns per process and read without a transaction
- **records**: narrow the user directory to who is online in one query

## [0.42.0](https://github.com/sovrium/sovrium/compare/v0.41.0...v0.42.0) (2026-10-23)

### Features

- **pages**: the composer signals typing and the conversation shows who is writing
- **pages**: a bound conversation marks where the reader left off
- **automations**: let an app seed or reset itself with the app/seed action
- **cli**: the design-system export writes a round-trip guide and per-board verdicts
- **cli**: drawn pages carry their bindings and rules through a round trip
- **cli**: a TypeScript page is rewritten in place or refused with its line
- **cli**: the page import can create pages drawn on new boards
- **cli**: colour and type edits import as design tokens
- **pages**: an app can be installed with a manifest and an optional offline shell
- **pages**: the command palette searches records across readable tables
- **pages**: a notification bell lists and marks the reader's notifications
- **pages**: member lists filter on who is online
- **pages**: a navigation menu can render as a bottom tab bar on phones
- **pages**: fetched sidebar entries carry an icon and a badge from their fields
- **pages**: an action may follow a returned URL to an allowed origin
- **cli**: the design-system export draws at most 300 seeded rows per table
- **cli**: a stateful prototype board shares one store across pages
- **cli**: the design-system export can write a clickable prototype
- **pages**: an avatar group draws related people with an overflow count
- **pages**: lists and galleries draw their view's groups
- **pages**: a progress bar binds to a ratio of records
- **pages**: collection pages scope previous and next to a parent and offer a resume link
- **pages**: a list item can show and toggle the viewer's own related row
- **cli**: exported boards mount the kit's components and lay out by section
- **cli**: the design-system export draws one board per state and variant
- **tables**: link previews on message bubbles, fetched safely and served by the app
- **pages**: messages show a reply summary that opens the thread
- **library**: a pinned-messages block
- **pages**: a GIF picker through a declared connection, served by the app
- **pages**: a composer sends on Enter and attaches files or voice notes
- **pages**: a conversation frame binds to a table
- **cli**: the design-system export draws pages from a seed folder
- **records-api**: comment threads follow a live change feed
- **automations**: a notification store, action and per-user preferences
- **realtime**: app-wide presence with last seen and typing
- **tables**: per-user read state on a relationship with unread counts
- **pages**: charts fill empty time buckets and draw a time axis
- **pages**: charts take a height, a strip variant and per-bar tones
- **pages**: a clipboard action copies a value
- **pages**: tab labels can carry a count bound to a table
- **tables**: a row can expand inline under its row
- **pages**: a neutral favicon answers when none is declared
- **pages**: sidebars swap page content on in-app links by default

### Bug Fixes

- **pages**: scan page markup in linear time when exporting pages and importing forms
- **cli**: pack a page's source.file markdown into sovrium bundle
- **cli**: the page import keeps the spaces and line breaks of a code block
- **cli**: pack the markdown files pages read into sovrium bundle
- **cli**: the page import names every edit it cannot carry and reads layout from classes
- **pages**: refuse the reader's own row on a list drawn from an item template
- **automations**: unread digest notifications expire with the retention window
- **pages**: tab counts resolve the reader and route tokens before asking the server
- **pages**: a create sheet leaves defaulted fields to the server and speaks the page language
- **pages**: table-bound forms honour password and textarea controls
- **cli**: canvas boards match the drawn page height
- **cli**: a page that redirects is skipped and named in the design-system export
- **cli**: drawn forms keep their title and leak no option as an attribute
- **cli**: drawn pages carry their images into the bundle
- **cli**: the design-system bundle ships self-hosted brand fonts
- **tables**: phone rows layout keeps the empty message and the new-row control
- **pages**: feed links resolve the article slug and use BASE_URL
- **pages**: image width and height no longer force an inline size
- **tables**: grid refusal offers to clear the refused search; row height control hidden when declared; bottom bar stays on one line
- **design**: type-scale utilities survive a text colour in the same class list
- **pages**: tabs keep typed text and focus while a nested table mounts
- **design**: status tones draw their own colours with the default palette
- **tables**: grid first read no longer waits for the views list
- **tables**: grid search sends one request per settled term
- **design**: apps without a form no longer ship form-field styles
- **design**: item replace drops the recipe like button does
- **pages**: retry the entry script and reload once before giving up
- **pages**: run a swapped page's inline scripts so forms keep their onSuccess
- **design**: refuse spacing token names that collide with display utilities

### Performance Improvements

- **tables**: unread counts are computed in one grouped query per page

## [0.41.0](https://github.com/sovrium/sovrium/compare/v0.40.0...v0.41.0) (2026-10-21)

### BREAKING CHANGES

- **design**: refuse design.codeBlock, deprecated since 0.40

### Features

- **admin**: name the failed step and time each step on the run page
- **automations**: number the failed step of a run from 1 in the admin run detail
- **pages**: read nested paths, description lists and per-element gates in repeated copies
- **pages**: tell an invitation page whether the invited role reaches the console
- **admin**: show a sign-in link on the console's not-found page
- **admin**: let a console page know who is reading it
- **admin**: redesign the automation run page
- **admin**: show instance health, object descriptions and audit entries in the console
- **admin**: filter runs by period, upload from the bucket toolbar and list keyboard shortcuts
- **pages**: let a grid column start hidden yet stay restorable
- **auth**: send an invitee whose role cannot open the console into the app
- **pages**: open a dialog from a menu item or a button with openDialog
- **pages**: add a compact file upload for toolbars
- **pages**: poll a system read with dataSource.system.refreshMode
- **admin**: name the step a failed run stopped on in the run detail
- **admin**: page the audit trail by cursor and read one audit entry on its own
- **admin**: filter the account directory by role and by ban status
- **admin**: name each template by its file name on the template list
- **admin**: describe a table, a bucket and an agent, and publish descriptions on the admin reads
- **admin**: the overview read carries the instance health facts
- **pages**: name the request on a custom 500 page, and draw the console's failures inside its shell
- **admin**: a console 500 page inside the console shell
- **pages**: find command palette items by their group's name
- **admin**: rework the console overview and tighten console copy
- **admin**: size console grids to their content and show where connections are used
- **admin**: name each console detail page after its object and rebuild the account page
- **admin**: add the audit log page and regroup the console sidebar
- **design-system**: draw sheets, dialogs, alert dialogs and drawers in the component kit
- **design**: write translated copy and template inputs back from a page drawing, and report every edit it does not carry
- **admin**: a Report a problem page, and a run page that says whose fault it is
- **admin**: report a problem with nothing failed on screen
- **admin**: say whose fault a failed automation run is
- **design-system**: add success, warning and info badge variants
- **design-system**: give the success, warning and info colours their own hues
- **pages**: let a grid put its view options in a View menu in the toolbar
- **pages**: let a description-list text detail name a display format
- **admin**: say what the instance runs on in the instance read
- **admin**: show where each connection is used and when it last worked
- **admin**: show sign-in facts on each account of the user directory
- **admin**: tell a schedule started by hand from one that fired
- **admin**: time each step of an automation run
- **admin**: offer a prefilled bug report link on the console's internal-error states
- **admin**: answer the prefilled bug report address of a failed request or run
- **cli**: report a problem with `sovrium report`, and offer a prefilled bug report when Sovrium fails
- **library**: add Trello, MeisterTask and Google Sheets connections, and lead and webhook operations for Calendly, Facebook and LinkedIn
- **import**: map Trello, MeisterTask, Calendly, Facebook and LinkedIn lead forms, and new Sheets rows
- **import**: migrated form-tool triggers name the webhook registration their connection needs
- **import**: migrated app steps share library connections, written as library add writes them
- **library**: add the Webflow connection
- **import**: bring the pages of a Webflow site export into the app
- **library**: add the Jotform connection
- **library**: add the Typeform connection
- **import**: bring the screens of a Retool classic app into the app
- **library**: add the Mailjet connection
- **library**: add the Dropbox connection
- **automations**: an enabled automation can't hold a todo placeholder
- **import**: send Webflow and Retool page exports to the page converter
- **import**: translate Airtable date differences, date additions, weekday and find
- **tables**: days_between, add_days and date_part_utc formula functions, and strpos on SQLite
- **import**: bring the pages of a Notion export into the app
- **import**: translate more date and text formula functions
- **import**: name the page exports that cannot be imported yet
- **import**: convert Zapier exports into disabled automations
- **pages**: let a template take lists and objects as inputs in any field
- **import**: convert Retool workflow exports into automations
- **automations**: data set steps can hold named fields
- **pages**: let a template render as if its content were written inline, with named slots
- **import**: fetch Jotform and Google Forms forms and their responses, read-only
- **import**: convert Jotform, Google Forms and Microsoft Forms forms and their responses
- **import**: import Webflow forms with their submissions
- **import**: fetch and convert Notion databases and Google spreadsheets
- **import**: fetch n8n workflows and migrate Webflow form webhooks
- **import**: fetch Typeform, Tally and Fillout forms and their responses, read-only
- **import**: convert Typeform, Tally and Fillout forms into table-bound forms with their responses
- **import**: fetch Webflow CMS collections and Zite databases, and read Zapier Tables and Webflow CSV exports
- **import**: write migrated links, attachments and collaborators faithfully
- **import**: migrate Baserow workspaces and Retool Databases
- **seed**: write many-to-many links in upsert mode
- **seed**: seed accounts that are left unclaimed
- **design**: draw an app's pages as a Penpot file and read it back
- **seed**: reference an asset inside one folder of seed/assets
- **import**: convert Make scenario blueprints and fetch a Make team's scenarios
- **import**: map migrated automations' branches, loops, filters, pauses and expressions
- **import**: translate Airtable and Notion formulas and rollups
- **import**: convert Airtable snapshots into tables, seed files and a report
- **design**: bring designed pages back into the app config
- **design**: draw an app's pages as a Claude Design canvas
- **import**: migrate tables, records and automations from another tool
- **design**: export an app's pages for the Figma plugin and read them back
- **design**: export an app's pages in the design-system bundle

### Bug Fixes

- **server**: keep the page cache within its memory budget and evict least recently served pages
- **import**: write Notion pages in the same order whichever system packed the export
- **cli**: stop `start --watch` from missing a quick second save on Linux
- **cli**: keep a save made right after `start --watch` begins watching inside the reload budget
- **cli**: no longer lose a save made right after `start --watch` begins watching
- **admin**: name the overview's headline figures as a group assistive technology can read
- **tables**: a many-to-one link keeps its foreign key on SQLite when the related table lists it back
- **admin**: keep the colour scheme toggle the last control of the console header
- **pages**: offer Retry on a compact upload's failure toast
- **pages**: read the whole page count to assistive technology on a phone pager
- **pages**: keep a flowing grid's column heads on screen whichever box the page scrolls in
- **pages**: print an escaped token as written in a button confirm's title and message
- **ai**: bound how many anonymous chat conversations are kept in memory
- **ai**: let an anonymous visitor stop only her own browser's streamed chat turn
- **ai**: keep an anonymous visitor's chat history to the browser that wrote it
- **pages**: refresh a system-bound table by its system keys only
- **admin**: name one boot instant across the admin reads
- **automations**: read the run history over whole calendar days
- **pages**: close the date range picker when a preset is chosen
- **automations**: keep a step's recorded times inside its run on a pinned development clock
- **pages**: state a compact upload's accepted types and size cap beside its trigger
- **pages**: draw a social sign-in button with the outline recipe
- **pages**: open an address-mirrored native select on the value a link carries
- **pages**: keep the empty message when a search-echoing no-match has no search
- **pages**: say "no match" when a filter narrows a grid to nothing
- **pages**: keep a flowing grid's column heads on screen while the page scrolls
- **pages**: count a date range picker's params as keys its channel publishes
- **pages**: put a system-source grid's View menu in the toolbar on its channel
- **pages**: resolve the engine version and session text on the not-found page
- **import**: write the import report's reasons and TODOs in plain words
- **pages**: keep an escaped token escaped for the browser in interactive components
- **import**: keep each record's creation date, autonumber and collaborator name, and re-run without rewriting rows
- **import**: make the import report read plainly
- **design**: draw page exports at a fixed instant, with link targets, real tabs and seeded data
- **import**: resolve a Webflow page's images against its place in the export
- **design**: keep Claude Design component previews live and inset the cover title
- **import**: name a form migrated from a page by its readable title, keeping its page reference
- **import**: install the Trello, MeisterTask and Google Sheets steps and triggers from the connection library
- **import**: bring another tool's dollar text across as text
- **pages**: let a backslash print any page token as text
- **library**: a connection added under another name reads its own secrets
- **design-system**: keep a page sidecar named by a bundle beside the config
- **design-system**: refuse a Figma or Penpot page file nested past a bound
- **import**: convert a long Webflow page in linear time
- **import**: report a Webflow link with a malformed escape instead of failing
- **import**: refuse a Retool file the reader could not read to its end
- **import**: read a Webflow site stylesheet in linear time
- **import**: convert a long Notion page in linear time
- **design-system**: read a wide Figma page document in near-linear time
- **design-system**: read a wide Claude Design board in near-linear time
- **cli**: keep a YAML value holding a line break and quotes readable
- **design-system**: refuse a Penpot board that draws a shape twice
- **import**: bound a wrapped page export by its limits as each part opens
- **design-system**: never read a drawing's files through a linked folder
- **design-system**: read large HTML drawings in linear time
- **import**: read real Notion exports correctly
- **design**: stamp every console node in the page export
- **pages**: render a template's structured inputs in the same order as written inline
- **tables**: date formulas read UTC on PostgreSQL as they do on SQLite
- **import**: keep a Zapier zap whose trigger names no app
- **design**: draw the grid specimen in two columns and let grid and spacer specimens be placed on a page
- **tables**: a relationship without required no longer blocks a loop of links
- **import**: read Zapier zap dumps that list their steps as nodes, and keep every zap
- **design**: keep a YAML config's comments and quoting on a page import
- **design**: export every page and stamp every component it draws
- **forms**: check a submission against the fields its submitter was offered
- **ai**: recall only the facts learned from tables the user still lists
- **import**: rename a migrated view whose name is taken by a link table
- **forms**: offer a step of a multi-step form only the fields its form page offers
- **tables**: judge every press naming a record on that record
- **import**: migrated tables validate when links loop, choices repeat or names run long
- **tables**: formula validation ignores parentheses inside quoted text
- **tables**: refuse a button press on a record that does not exist
- **ai**: name in an agent's action tools only the tables the person chatting may use them on
- **records**: keep favorites and recent items per table
- **ai**: describe to the chat model only the fields the person chatting can be shown
- **realtime**: a live change holds the table's declared fields only, as a listed record does
- **account**: include favorites and recent items in the personal data export
- **forms**: offer a reader only the fields she may read or write
- **import**: set variables and n8n Set nodes keep their names
- **pages**: steer feeds, sitemaps and record pages on the counts and lookups a visitor reads
- **ai**: replay only the exchanges a user can still read
- **activity**: a record history and an activity entry show each reader exactly the fields her list of that row returns
- **realtime**: a live change shows each reader exactly the fields her list of that row returns
- **ai**: answer a chat write naming an unlisted table as plain chat
- **ai**: describe to a declared agent's model only the tables its caller lists
- **import**: remove credentials from the code kept beside a converted code step
- **import**: keep a library call missing a required parameter as a stub
- **import**: note archived n8n workflows read from an export file
- **import**: read n8n nodes left at their defaults, and say why a mapped node is a stub
- **import**: read a Make webhook's payload fields under body
- **import**: repeat a URL argument by its scheme and host only in a refusal
- **import**: never carry a credential from a migrated automation into the config
- **import**: keep every snapshot file inside its folder, and out of served folders
- **import**: judge every redirect of an attachment download
- **import**: keep credential URLs of migrated HTTP steps out of the config
- **tables**: count and rollup fields read through many-to-many and many-to-one links
- **import**: rename an imported table or field whose name is a SQL keyword
- **seed**: order tables only by the links a seed actually writes
- **import**: keep authorship fields as text when the app has no accounts
- **seed**: keep a seeded attachment's storage key stable across replays
- **records**: echo a missing id in a batch restore as it was sent
- **pages**: judge a signed-out visitor's related values on a page as her records list does
- **automations**: name in a comment thread only the people its record still admits
- **tables**: read a signed-out visitor as one principal on every list, feed and sitemap
- **automations**: show an approver a run step whole only when her records list admits her every row it read
- **mcp**: offer and answer the read tools of a table only where the records list answers the caller
- **tables**: answer a view's records and the export as the table's list does
- **records**: list favorites and recent items as the reader's list admits them
- **tables**: answer a table's definitions as its list answers the reader
- **records**: list the trash to a reader as her list of the table admits
- **pages**: sort and filter a page list on a narrowed count as the records list does
- **ai**: describe and offer the chat only the tables a reader's records list admits
- **pages**: draw a view-bound grid over a table admitting its reader no row as the table-bound grid
- **pages**: list a feed's and a sitemap's records only as a signed-out reader's records list does
- **storage**: read a stored file with no catalogue record no further than 100 MiB
- **automations**: read at most 100 MiB across all the files one compress packs
- **storage**: clear unfinished local writes and leave them out of the quota
- **storage**: reserve the name a local write stages its bytes under
- **buckets**: read a stored file no further than the size its record holds
- **automations**: fingerprint a paused run's file by hashing it as a stream
- **automations**: read a stored file in a file action up to 100 MiB
- **tables**: read a count narrowed to a reader's list as empty wherever a query names it
- **records**: answer a restore, a delete form, a button press and an assistant's write on a record the writer may not list as on a missing one
- **tables**: count only the linked records a reader may list
- **storage**: a staged local write that cannot be moved into place leaves no file and no record
- **automations**: read a host written with its final dot as the same host in a browser step
- **records**: offer and keep mentions only for people who can open the record
- **admin**: drop a kit page's scripts with an HTML parser, however their end tag is written
- **tables**: close a table whose every field is read from a table its reader may not read
- **storage**: tell apart two same-second writes of an S3 object when a paused run resumes
- **records**: answer a write on a record the writer may not list as on a missing one
- **storage**: a replacing write on local disk places its bytes only once its claim settles
- **storage**: read a stored file no further than the reader's size limit
- **realtime**: hold subscriptions and record presence to the rows a list returns its reader
- **activity**: list only the entries of rows the records list admits
- **records**: answer comments and history only for rows the records list admits
- **automations**: a browser step allowed to open the app's own address cannot attach its screenshots in a run nobody started
- **pages**: draw an edit form's button field disabled on the record it edits
- **pages**: refuse a button picker in front of an action that is not a fetch
- **auth**: the replaced-session memory keeps only real session tokens and forgets expired ones
- **automations**: an approval message holding an env value keeps the earlier rule
- **admin**: fit the profile's Sovrium Cloud button and the Overview's attention rows
- **automations**: an approval message whose reads cannot be told apart stays withheld
- **comments**: keep read state and guest approvals across table id and name
- **ai**: tell the chat reader a value is taken when she can read who holds it
- **admin**: speak to the operator in « tu » in the console's AI chat
- **tables**: answer conflicts on multi-field unique rules like single-field ones
- **languages**: translate the kanban's unstaged column, Load More and chart months
- **auth**: say an account form's field messages in the page language
- **storage**: never store two spellings of one new key written at the same moment by two processes
- **auth**: a late answer to a replaced session no longer signs the reader out
- **pages**: keep a date field's calendar inside the window
- **tables**: honour the requested columns and their order in record exports
- **pages**: show a grid's record dates in the page language when no field is readable
- **ai**: transcription refuses a video whose container cannot be read
- **pages**: draw a drawer's date fields with the forms' date picker
- **auth**: startup warns when AUTH_ADMIN_EMAIL is ignored because accounts exist
- **automations**: an approver sees a request's message unless it reads what she may not
- **pages**: never open a record drawer on empty fields after a failed read
- **storage**: see keys still being written when checking an upload's key spelling
- **auth**: an invitation accepted twice at once fires its trigger once
- **migrations**: keep hand-made indexes and triggers when SQLite rebuilds a table
- **auth**: sign-in returns a visitor to the protected page she was opening
- **automations**: keep app restarts from failing when a request arrives mid-restart
- **database**: make the migration snapshot history linear again

### Performance Improvements

- **admin**: read every connection's last call in one query
- **admin**: read the audit log one page at a time in the database

## [0.40.0](https://github.com/sovrium/sovrium/compare/v0.39.1...v0.40.0) (2026-10-19)

### Features

- **pages**: let a button on a record open a pre-filled picker
- **tables**: show a button or row action disabled with its reason
- **pages**: seek a video or audio player from any button, link or list item
- **automations**: run an automation when an invited person accepts
- **automations**: write, read and delete record comments from an automation
- **automations**: extract the audio track of a video
- **design**: make the Claude Design folder of the design-system bundle publish as it is
- **admin**: offer the design-system bundle download in the console's share and export section
- **automations**: import calendar events from an ICS feed
- **tables**: subscribe to a table as a calendar feed
- **pages**: refetch re-reads every data component named on success
- **design**: add a Style Dictionary dark config to the design-system bundle
- **design**: count every component a Claude Design project ships when importing
- **design**: show each colour's light and dark value in the design-system brief
- **admin-buckets**: name buckets for people, and read one bucket by name
- **design**: render a clean, documented component kit in the design-system bundle
- **forms**: start a relationship field on a row found by a lookup
- **design**: import design tokens from Claude Design, Figma, Tokens Studio, Style Dictionary and CSS into the app config
- **pages**: fetched sidebar entries can open onto their own fetched children
- **forms**: draw a rating scale on endpoint forms
- **design**: include Claude Design, Figma, Tokens Studio and Style Dictionary files in the design-system bundle
- **automations**: let revokeAccess take a record away under one role only
- **pages**: let an automation button re-read or reload once its run succeeds
- **design**: add Claude Design, Figma, Tokens Studio and Style Dictionary exports of the design tokens
- **pages**: menu items can switch the colour theme
- **design**: export the design system as a portable bundle with a rendered component kit
- **admin-api**: read run durations, boot engines and click windows in words
- **admin**: tell operators a design-system share link allows a bundle download
- **tables**: filter by a linked record or a date window, and read empty values as a dash
- **design**: export the dark theme in the design-system tokens
- **admin-console**: show a submission's answers in its form's own sections
- **admin-console**: browse a bucket's files as a grid of thumbnails
- **storage**: an upload control states the types and size its bucket takes
- **pages**: fill record references a translation carries
- **auth**: name the signed-in caller's role in their session
- **pages**: say a failed fetch action inline under its control, with an optional Retry
- **admin**: name people and agents in the conversations viewer, with one toolbar and a phone layout
- **admin**: read one agent, export conversations as CSV, and keep the tool calls a turn ran
- **data-table**: a three-step CSV import that reads semicolon files and matches unknown choice values
- **pages**: hold a record sheet's Previous and Next in its header, with the record's place in the list
- **actions**: a failure toast can offer Retry
- **console**: page the run history by number and describe each run
- **pages**: add a duration format for KPI tiles
- **pages**: resolve $app and $param references in a page's title and description
- **auth**: let roles and groups declare the label the console shows
- **pages**: leave out the "All" view entry beside a view that filters nothing
- **pages**: draw "Forgot your password?" in a sign-in form's Password label row
- **admin**: draw a 7-day runs chart on the console's Welcome page
- **automations**: publish the overview buckets as a top-level points array
- **automations**: name the automation and its steps by their labels on the run detail
- **library**: let the data table toolbar hold back Export CSV on an empty table
- **pages**: label a record sheet's stored values the way its grid does
- **admin**: create a record from the Records page
- **ai-chat**: set an answer's prose as a chat message with Typeset
- **ai-chat**: open a tool line onto what the call was given and returned
- **ai-chat**: draw code in an answer as a small highlighted code block
- **markdown**: set markdown pages and the article block with shadcn/ui's Typeset
- **ai-chat**: show the tokens each answer used, for a chat that opts in
- **code-block**: draw code blocks on shadcn/ui's Code Block anatomy
- **ai-chat**: show a cited number's source and passage in a hover card
- **ai-chat**: draw the agent at work as Trace lines in the chat window
- **ai-chat**: carry a reader preview of each tool call and its result on the chat stream

### Bug Fixes

- **auth**: keep typing in an account form when its code finishes loading
- **language-switcher**: keep the two-language toggle's link relative
- **data-sources**: answer a re-read after a write with rows from after it
- **data-table**: keep a row's action menu open while the grid re-reads
- **pages**: a sidebar standing on its own is as tall as its entries again
- **islands**: release the islands a page booted with when its content is swapped
- **forms**: start a form field's choice where the text inputs beside it start
- **pages**: paint a choice's option colour above the record drawer's Select
- **admin**: put an account's actions in labelled buttons at the head of its page
- **pages**: draw the Select for choices in the editable record drawer
- **forms**: draw the date picker and the Select in table-bound forms
- **forms**: draw the date picker and the Select on hosted and dialog forms
- **admin**: keep the demo notice out of design-system preview frames
- **pages**: keep the footer badge inside a full-height sidebar shell
- **admin**: one scroll, a readable run page and tidier design-system pages
- **sidebar**: keep a group's label still and draw a linked parent as one row
- **automations**: skip runs whose connection credential is not set
- **pages**: type the inline related-record create in the record drawer
- **api**: log a request refused for its own input as a warning, not an error
- **tables**: refuse an undeclared single-select or status option before the write
- **automations**: a hand-started run reads the records and fields its starter may read
- **pages**: refuse a press that names no record when only judged controls start it
- **automations**: judge a press only on a record its presser may read
- **tables**: draw a record page's button field disabled on its record
- **automations**: answer an unknown and an unreadable pressed record alike
- **pages**: refuse a disabledWhen the server would never judge
- **pages**: judge a disabled control when its binding lists only some fields
- **tables**: a calendar feed whose owner may read no row of its table answers not found
- **records**: record pages, grids and table descriptions follow the list's row admission
- **automations**: answer a machine the write-only fields a session webhook reveals
- **automations**: let a hand-started run list a write-only field and read it masked
- **ai**: a chat figure counts only what the reader can read
- **records**: every read of a table agrees with the list
- **auth**: an invitation acceptance still answers when its automations cannot start
- **tables**: a comment thread lists comments posted by the table's id or its name
- **automations**: a hand-started run that names no starter cannot use comment steps
- **auth**: accepting an invitation now counts as verifying the address
- **automations**: a paused run hashes a local file written moments before its fingerprint
- **automations**: an uncertain reading of an app address no longer lends a file standing
- **records**: an aggregate agrees with the rows the reader can list
- **data-table**: read a grid's first page once when it opens on a default view
- **automations**: browser pictures of the app, and paused-run fingerprints, keep a run's file standing
- **automations**: a bucket file URL of the app carries its file's standing on any host
- **forms**: read a field's takenMessage against the column it writes
- **tables**: a table button answers a refused write as a manual trigger does
- **automations**: bound the audio remux by the file it reads
- **automations**: type the revokeAccess role for typed configs
- **automations**: a loop or path in a hand-started run reports a refused write as its step does
- **records**: a refused bulk-form update or delete answers its refusal, never success
- **forms**: tell a submitter a value is taken only when she may read the record holding it
- **automations**: transcribe a video from its audio track only
- **languages**: the grid's new row and pickers, the paged picker, the slash menu and the chat follow the page language
- **data-table**: offer Load more on an unpaginated grid over the automation runs endpoint
- **pages**: ship the sidebar current-entry script only on pages with a sidebar
- **theming**: keep a brand colour's derived text colour in dark
- **tables**: retire calendar feed addresses with their feed, and answer HEAD probes
- **automations**: a cancelled wait no longer keeps the file ledgers it would have resumed with
- **automations**: a fetch redirected to one of the app's files carries that file's standing
- **pages**: an upload's choose-file button works without an author id
- **automations**: judge attachTo audiences per reader and admit assets the configuration names
- **tables**: build calendar feed addresses on the public origin and redact every spelling of a token
- **automations**: read a large or malformed ICS feed in linear time
- **pages**: refetch re-reads a chart or KPI fed by a system endpoint
- **automations**: attachTo in a run nobody started admits only files that qualify
- **automations**: a paused run keeps the files it stored and read
- **automations**: a run's files carry the standing of what they were made from
- **languages**: account forms, form refusals, comments, presence, dictation and charts follow the page language
- **languages**: grid, pickers, CSV import and rich-text toolbar follow the page language
- **records**: a unique write over a record the caller may not read answers the ordinary refusal
- **storage**: console totals and search count no file still being written
- **storage**: a replacing write settles only its own pending catalog row
- **design**: report colour spaces the config cannot hold as unmapped on import
- **design**: import dark colours a design tool states, and keep pill radii in px
- **storage**: a replacing write never takes over a row another writer created meanwhile
- **cli**: refuse --mode outside the JSON token document
- **storage**: list only stored files on the local provider, without following links
- **storage**: fail a listing whose store cycles through its page tokens
- **pages**: turn a record drawer's Save on only once something changed
- **admin-console**: list each readable table's records page in the command palette
- **tables**: match imported choice values to an option by its label in any language
- **tables**: name each CSV import column-mapping control after its column
- **admin-console**: shorten the conversations search placeholder so it fits a narrow toolbar
- **admin-console**: keep the short read-only notice on pages that show facts in the top bar
- **tables**: answer a table its reader receives no field of as a missing table, on every read
- **admin-console**: match import headers to labels in every language on the records page
- **tables**: read a scope table by the rows a grant admits and the fields its reader may read
- **admin-console**: draw no grid column for a value the records API withholds from its reader
- **admin-console**: show a dash for an empty attachment field in a read-only record sheet
- **tables**: keep the creation date given for a row written to a table with a computed field
- **forms**: an edit form carries no value for a link its reader may not read
- **account**: the personal-data export follows the caller's read rules
- **records**: an export holds no column its reader may not read
- **admin-console**: label the built-in bucket in the operator's console language
- **admin-console**: phrase the French same-day oldest-invitation detail naturally
- **tables**: match CSV import headers to field labels in any declared language
- **admin-console**: stack the conversation list and thread by the viewer's own width
- **admin-console**: make the overview's counts read correctly for any number
- **admin-console**: keep the top bar's controls inside it at every width
- **automations**: judge a link to many records when showing a run's captured records
- **records**: leave out a count, rollup or lookup read through a withheld link to many records
- **admin-console**: a pinned host counts its form submissions since its pinned start
- **calendar**: name every event chip by its title on hover
- **auth**: a language saved as a bare code reads back as its declared locale
- **buckets**: name the bucket, table and field of a system-bucket file by their labels
- **links**: name the slug as taken when a new link claims a slug the configuration declares
- **seed**: an undated seeded row is created at the pinned development clock
- **overlays**: a record sheet draws only what its reader may read and keeps its place while stepping
- **records**: a link to many records follows its related table's read rule and its own field rule
- **languages**: show the language a page reads in on an unsaved language select, and remember a saved one in the browser
- **design**: quote imported font names that contain a quote
- **design**: keep authored guidance on its own line in DESIGN.md and the brand book
- **design**: escape font names and shadows in the Claude Design token export
- **css**: keep a design value inside its declaration in the served stylesheet
- **admin-api**: name an agent's tools the way people read them on the agent read
- **record-drawer**: count a record's place across the groups of a grouped grid
- **design**: accept exactly one colour value in design colours
- **storage**: refuse a path of a type the bucket does not take with the file-type refusal
- **admin-console**: read only a short list of abbreviations in capitals, and keep a name's own capitals
- **admin-buckets**: carry the bucket's label on the one-bucket read
- **migrations**: drop a user or relationship field on SQLite by rebuilding the table
- **dev**: stamp form submissions, uploaded files and API keys on the pinned development clock
- **calendar**: read a month chip by its time alone when its title has no room for a letter and an ellipsis
- **storage**: recognise office documents, archives and common video by their extension
- **record-drawer**: count a record's place through the whole list the grid reads
- **record-drawer**: decide the console record sheet's fields for the signed-in operator
- **design-system**: print and measure the derived foreground ink in the token rows
- **storage**: hold an explicit upload path to the types its bucket allows
- **admin-console**: keep known abbreviations in capitals in readable names
- **overlays**: let a record sheet on a record page name the row it opens
- **cli**: do not follow symlinks when listing skill files
- **cli**: do not follow symlinks when listing backup and bundle files
- **admin-forms**: name forms and submissions for people on the admin reads
- **design**: import a colour function only when it is one complete call
- **data-table**: count one row in the singular in a grid that does not page
- **cli**: write imported design tokens atomically and refuse to overwrite what the import does not own
- **cli**: keep design-system import reads inside the given path, and refuse oversized sources
- **design**: read imported token names as the file's own keys, and keep resolver references inside the source
- **design**: keep colour opacity in the Tokens Studio export
- **admin-api**: name each table for people on the instance facts
- **cli**: report a bundle build failure as an error line
- **design**: audit only whole design-system downloads, not each file read
- **design-system**: print a translucent colour's hex with its alpha
- **admin-console**: name the admin tiers in French on a French console
- **pages**: moving the sidebar's current mark keeps the author's link classes
- **cli**: refuse a seeded grant naming a record in the trash
- **automations**: refuse to grant access to a record that is missing or in the trash
- **design**: compare translucent colours by their opacity when importing design tokens
- **design**: read percentage chroma and a/b channels at their CSS reference range in exported tokens
- **auth**: give an invitee one grant per scope table
- **tables**: fold a grant changed onto a held role and refuse trashed records
- **storage**: end a paged listing whose store cycles its page tokens
- **design**: report which dark colours the operator chose in the flat dark token rows
- **pages**: name a linked record in a breadcrumb, and draw currentLabel on an enumerated trail
- **pages**: keep a session-bound switch inert until the session answers
- **pages**: fetched sidebar entries mark the current page
- **pages**: let a still click open a card on a draggable board
- **records**: sort text fields by the alphabet whatever the capitals
- **pages**: read a kanban badge footer as its option label
- **pages**: open a record's web address in a new tab, and draw a button with href as a link
- **navigation**: keep the current sidebar row in view when a group opens later
- **tables**: refuse access grants naming unknown accounts or records, and merge duplicates
- **cli**: combine seed grant entries with the same table and role
- **storage**: keep found bytes on a lost create-only write, finish paged listings, and replace database files atomically
- **automations**: a copy of a file stored before the run no longer attaches as new
- **pages**: menus, popovers and selects opened inside a modal dialog open above it
- **pages**: draw an empty description-list field as a muted dash and format currency formulas
- **admin**: show the same dark colours in the design-system console as the app paints
- **console**: write a thread begun today in lower case inside its header
- **pages**: an in-layout sidebar holds the screen height and stays in view
- **pages**: fill record values at every depth of an action body
- **pages**: head create sheets and the palette create dialog in sentence case
- **admin-console**: name attention subjects as the console does, list the app's agents first
- **calendar**: keep a whole ellipsis in a narrow month chip
- **automations**: count a pinned development host's runs on its own timeline
- **console**: write a pause's moment as the run history writes it
- **console**: read conversation, search and API key moments on the operator's clock
- **kanban**: keep shared columns readable on a narrow board
- **data-table**: open a row from its phone item
- **design-system**: draw each component specimen in the state its users meet
- **file-preview**: show a private PDF in its frame instead of an empty box
- **admin-console**: accept site paths as link destinations and list runs on phones
- **auth**: name the session's role in the language the reader chose by cookie too
- **admin**: name tables in the console language, name files by their record, and read form insights once
- **pages**: keep the time on narrow calendar chips and expose the palette's search state
- **theming**: centre icon-only buttons and derive readable foregrounds
- **charts**: draw no axis baselines and keep daily trends continuous
- **automations**: read a pause as one line and draw the run filters as toolbar facets
- **admin**: say a failed export under its button, name the role as the app calls it, and translate the request examples
- **records**: type a record sheet's dates in the page's format, list a link's records from a button, and name a refused save
- **automations**: stop a paged file listing whose store repeats its cursor
- **storage**: write a create-only database file and its bytes in one transaction
- **automations**: read each trigger the same way in the catalogue, its filter and a run
- **records**: keep a record's stored files in its sheet and hold Save while a file uploads
- **automations**: keep a file stored after a hand-started run's check, and own every file a run writes
- **storage**: count the storage overview totals from the catalog
- **admin-console**: give a reader who may not change a table its record sheet read-only
- **records**: draw a record sheet's currency as an amount box and its attachment as a drop zone
- **automations**: stamp runs and conversations on the development clock
- **admin-console**: name unlabelled fields in sentence case in the grid and record sheet
- **admin-console**: offer the Comments tab in the console's record sheet
- **admin-console**: name the record sheet by the record it holds
- **navigation**: show the current sidebar row on load
- **pages**: translate a code block's content
- **forms**: draw a refusal on the field it names instead of a toast over the form
- **records**: say why a required link was refused, and keep Save off the read-only tabs
- **calendar**: print event times as HH:mm and never truncate them
- **charts**: tick count axes in whole numbers and label date buckets as days
- **console**: format numbers and dates in the operator app's region
- **ai-chat**: wrap a long suggestion chip inside the panel
- **data-table**: name the grid when its read fails, and recognise a 404 from a system endpoint
- **automations**: a hand-started run writes over no stored file it did not write, on every file road
- **storage**: fail an S3 listing whose store repeats its page token
- **database**: keep apps with table views starting when a migration changes a table
- **automations**: judge stored-file removal and taken keys per run
- **buckets**: refuse an attachment field naming an undeclared bucket
- **storage**: read every page of an S3 listing
- **admin**: name tables, automations and steps readably in the console, and draw states as status badges
- **buckets**: a record write never names a chat upload, and judges a reference as a download
- **storage**: the database provider lists a literal prefix, completely
- **automations**: a hand-started bundle check or apply reads a stored key as its starter may
- **automations**: a hand-started run writes over no stored file it did not write
- **automations**: keep chat attachments out of reach of a hand-started run
- **automations**: never read a stored key through a file reference's url form
- **automations**: answer an unknown account alike when a hand-started run lifts a ban
- **automations**: a hand-started run lists, uploads and reads stored files as its starter may
- **admin**: print each assignable role by its label on the account page
- **admin**: show each pending invitation's role by its label
- **admin**: show roles and groups by their labels in the users console
- **automations**: run a page press with no session as a visitor, and a session webhook as its caller
- **automations**: a hand-started run reads key-named stored files as its starter
- **automations**: answer an unknown account alike in a hand-started run
- **theme**: keep a brand colour without a dark value on every channel in dark
- **automations**: keep a called run out of its chain starter's own runs
- **automations**: report a batch item refused for a taken value like a single write
- **admin**: tell a read-only operator who can create and revoke share links
- **design**: centre the sidebar fold control on the console shell's taller header
- **pages**: print a system record's dates and lists in the page language
- **pages**: narrow a fully loaded system grid by the filter conditions a page control publishes
- **admin**: the conversations viewer no longer offers a second assistant
- **admin**: phrase the attention details in the operator's console language
- **pages**: confirm a reversible action with the default button, not the destructive one
- **admin**: carry each role and group name in a readable form in the console reads
- **pages**: draw one row menu when a grid has several action columns
- **pages**: say a record could not be read instead of drawing an empty sheet
- **pages**: keep what the reader typed when a session prefill arrives late
- **admin**: tell console search results apart, and match pages and quick actions
- **admin**: say what an API key can read on the keys page
- **admin**: give API keys one home in the console
- **admin**: show the declared environment variables as a searchable table
- **automations**: hold grants and revocations in a run started by hand to the starter's rights
- **admin**: read a run by its labels, failure first, raw data folded
- **admin**: show the app's own mark on the password recovery pages
- **admin**: refresh a user account's facts after an action changes them
- **admin**: draw the console's site header at 48px
- **sidebar**: fold a shut collapsible group to a single 32px row
- **library**: draw the console shell's site header at shadcn's 48px height
- **admin**: give the Developers pages a visible title and description
- **admin**: open a run from its row in the runs history
- **analytics**: count link clicks on one clock under a pinned development clock
- **admin**: leave pending invitees out of the account directory
- **auth**: state the app's own password minimum on the console's account pages
- **tables**: name the table in a failed read and keep the grid silent until it answers
- **admin**: send a signed-in reader back to the page named by next
- **admin**: fold a boot's engine migrations and offer the diff only where there is one
- **admin**: read console dates in the operator's locale and record boots on the dev clock
- **pages**: print a list value as a comma-separated list in text
- **admin**: offer CSV import in the records toolbar, and export only once a table has a record
- **admin**: show a user account as labelled facts
- **admin**: draw the console's not-found page as an empty state
- **admin**: drop the sign-in separator when nothing sits above it
- **admin**: show the role and expiry on an invitation, and a clear dead end for a link that no longer works
- **admin**: name a required, unset environment variable and stop calling a blank default a default
- **tables**: read the records that point at a record through a one-to-many field
- **tables**: open a grid on the table's default view and draw its columns and grouping
- **tables**: keep a wide grid's first column and row menu on screen
- **tables**: draw date columns in the text face with tabular figures
- **admin**: name expired connections by their declared label on the welcome attention read
- **design-system**: preview the Overview pages from the app's own design
- **admin**: fold the second navigation column below the xl width
- **design-system**: draw component specimens on sample data, list their props, and scale wide frames
- **admin**: recompose the console overview around what needs attention
- **design-system**: show the palette in shadcn's names, filled, with paired contrast and dark defaults
- **database**: keep retention sweeps deleting when PostgreSQL defaults to read-only
- **server**: boot into a 503 state while the database is unreachable instead of exiting
- **automations**: a hand-started run acts as its starter in attachments, grantee lists, refused unique values and called automations
- **config**: treat a TypeScript config key set to undefined as absent
- **admin**: name a connection by the label its configuration declares
- **admin**: read the submissions export gate from the inbox itself
- **admin**: tighten the user account page
- **pages**: keep the required asterisk out of a new record's field names
- **admin**: Voice page shows only what the app declares
- **admin**: give every Welcome count card a way to its page
- **pages**: keep focus inside a sheet when the action that had it disappears
- **admin**: show a submission's status word and revealed answers in its drawer
- **admin**: name the run page's last breadcrumb Run instead of the run's id
- **css**: record which compiler built a pre-compiled stylesheet
- **automations**: resolve a started run's update and delete filters within what its starter may read
- **design**: colour the github-light token kinds code blocks drew in plain ink
- **agents**: keep the database's own words out of a failed chat lookup
- **agents**: tell an agent how a request it sent failed, without the reply
- **agents**: narrow every record value in a streamed tool call to what the reader may read
- **admin**: read the links once on the Links page
- **design**: draw every code block in shadcn/ui's default colours
- **pages**: share one read when two components ask for the same query in a different order
- **agents**: hand back a refused agent write as one sentence that repeats no value
- **ai-chat**: keep values a reader may not read out of an agent's tool events
- **pages**: show a plain notice when a chart's read fails
- **admin**: name search results in the reader's language
- **pages**: open a type-to-confirm gate as a modal alert dialog
- **admin**: read the attention and session feeds once per page
- **navigation**: draw a sidebar row's disclosure chevron as the group header's
- **pages**: print a system-source drawer's date-time as its grid column does
- **admin**: label and date the console submission drawer as its grid does
- **admin**: show the analytics-off sentence on the console Analytics page
- **storage**: serve SVG and other non-raster files to a browser's image request
- **admin**: stop printing light colour values as dark ones on Foundations
- **admin**: draw component specimens whose choice controls read a table
- **admin**: name a connection once in the Overview's reconnect notice
- **admin**: show an account's access grants only to an administrator
- **tables**: tell a refused grid sort at once instead of retrying it
- **admin**: stop offering a sort on the Users Groups column
- **admin**: keep click analytics off the console Links pages for read-only operators
- **admin**: open console Analytics on Footprint where the audience cannot be read
- **admin**: show the app's own mark on the design-system Overview and Brand pages
- **admin**: link the design-system Overview's gap rows to the published manual
- **agents**: word a tool call refused for the person's own permissions like any other unreachable table

### Performance Improvements

- **pages**: load the record picker on first use
- **forms**: load the choice Select on demand in forms and the record drawer
- **tables**: read a grid's records once per load when a filter bar shares its channel
- **design**: build the design-system bundle once under concurrent reads
- **ai**: import only the AI modules the provider layer uses
- **email**: load the SMTP client on first send
- **email**: load the email CSS inliner on first message
- **css**: load the Tailwind engine on first compile
- **cli**: load each command on demand
- **automations**: load the TypeScript validator on first use
- **auth**: load the SSO and passkey plugins only when configured
- **openapi**: build the OpenAPI document on first request
- **admin-console**: open the console preset on first use instead of at start
- **css**: reuse a compiled stylesheet across restarts when the app's CSS inputs are unchanged
- **assets**: keep the island bundle cache on under NODE_ENV=development unless SOVRIUM_DEV_NO_CACHE=1

## [0.39.1](https://github.com/sovrium/sovrium/compare/v0.39.0...v0.39.1) (2026-10-16)

_No user-facing changes in this release._

## [0.39.0](https://github.com/sovrium/sovrium/compare/v0.38.0...v0.39.0) (2026-10-16)

### Features

- **admin**: name each connection with its provider on the Connections page
- **automations**: say how many steps a run completed on the runs list
- **admin**: save profile preferences as they change
- **pages**: submit an endpoint form on change when it declares so
- **admin**: ask the assistant about the app from the command palette
- **admin**: mark the organisation nodes a finding names
- **pages**: show a record field or a sheet action only when the record meets a condition
- **ai**: open the assistant with the words a link carries
- **pages**: keep a command palette's authored rows while searching, gate them, and carry the typed words
- **admin**: say on every node of the organisation read whether a finding names it
- **pages**: mark the nodes of a graph a field flags
- **admin**: filter an agent's conversations by person
- **admin**: show each bucket's upload rules and public state on its Files page
- **admin**: lead from the Overview to Organisation by the findings count
- **admin**: classify each design-system usage row by kind
- **admin**: report structural findings and the attention item count on the attention read
- **admin**: group the Components gallery by kind
- **admin**: show only what needs attention on the Overview, or All clear
- **admin**: count only the features an app declares on the Overview
- **admin**: copy the $ref that places a reusable component
- **admin**: invite a user from a dialog with the least-privileged role chosen
- **admin**: answer a missing console page inside the console, and welcome invited operators
- **auth**: open invitations on the operator console's own invitation page
- **agents**: show each message's model and tool calls in the console conversation viewer
- **admin**: count the organisation findings and name the nodes each one concerns
- **admin**: reveal a form's answers in its submissions inbox
- **admin**: remove the UI kit from the design-system console
- **admin**: group the console's navigation by what the operator watches
- **pages**: switch views, regroup and act on the selection from the grid's bottom bar
- **pages**: draw every field type in the grid and name columns by their label
- **automations**: say which record a run concerns and how far it got
- **pages**: create a record from the drawer
- **pages**: show a record's history, comments, access and linked records in the drawer
- **pages**: title a record by its first text field
- **pages**: draw every record field with its own control and read computed fields back
- **links**: show each link's clicks over the last 30 days in the catalog
- **library**: let the console shell and sign-in blocks carry a role badge, a read-only notice and a status line
- **agents**: name the person behind each agent conversation
- **env**: say where the configuration uses each environment variable
- **buckets**: list each bucket's declared upload rules
- **admin**: give each assignable role its declared description
- **pages**: derive a grid's columns from a form's fields
- **forms**: list each submission's answers to an admin who reveals them, with a total
- **pages**: narrow every subscriber by each control's condition and publish selections
- **pages**: take a select's options from a table field
- **pages**: remove the integrated table toolbar and search box; page controls compose them
- **pages**: open the CSV import from a button
- **tables**: format a duration column
- **library**: add the data-table toolbar block
- **pages**: publish a search box on a shared channel and derive a filter bar's fields from its table
- **automations**: add an inviteUser auth action that sends the invitation email
- **app**: declare an optional display name
- **pages**: let a select take its options from a table field
- **pages**: hide a component or a sidebar row from a caller who holds a capability
- **pages**: connect page controls to data components through the shared filter channel
- **pages**: gate pages and sidebar rows on one declaration, fold groups, redirect retired paths under a mount
- **pages**: compose data controls through the shared filter channel
- **tables**: match a text filter on a link by the names of the linked records a member's row rule admits
- **tables**: let row rules test membership in user fields holding several people
- **tables**: store several people in a user field
- **pages**: gate a sheet button and a bound component on the table's scope declaration
- **admin**: offer "Who has access" only on scope tables
- **pages**: add the auth.scopeTables page capability
- **tables**: test membership in many-to-many relationships in row rules
- **tables**: narrow assignment references to one grant role
- **admin**: show who has access to scoped records in the console
- **tables**: look up access grants by email, with account and record names
- **tables**: show a table's label wherever it is named to a person
- **pages**: let a filter bar's select field read its choices from a table
- **automations**: grant, revoke and list access to scoped records
- **cli**: seed access grants from seed/users.yaml
- **tables**: read, change, revoke and look up access grants
- **automations**: give trigger.user the acting person's email and name

### Bug Fixes

- **auth**: draw a refused password's reason under its own field
- **admin**: count every connection that needs reconnecting on the Overview
- **auth**: show the password rule under every password field
- **pages**: translate the auth, form, map, palette and control copy that stayed English
- **ai**: focus the assistant a link opens even with no words
- **pages**: keep a mounted app's home link free of a trailing slash before its query
- **admin**: drop search results that point at pages the console no longer has
- **pages**: a publishing native-select filters even on a page with no other interactive component
- **admin**: count an OAuth2 connection as active only once it is authorized
- **admin**: translate the console's conversation list states
- **pages**: translate the empty states and the remaining island copy
- **pages**: separate the items of a list value with commas
- **pages**: title the create drawer with the table's singular label
- **tables**: name a clipped cell on keyboard focus as well as hover
- **tables**: show the scroll edge of a wide grid in the dark theme
- **pages**: draw a sheet footer action in the variant it declares
- **pages**: make chart axis labels readable in the dark theme
- **pages**: keep a chart inside the height its host declares
- **pages**: show the chart's missing-binding message instead of crashing when it has no data source
- **pages**: send a dashboard's shared system read once, not once per panel
- **library**: install the navbar command block without arbitrary variants
- **pages**: translate the filter bar's operators and the islands' error states
- **tables**: stop offering a sort control on a button column
- **pages**: translate the grid, breadcrumb and skeleton labels the console still showed in English
- **pages**: format KPI percentages in the operator's language
- **tables**: format a currency formula like a currency field in every grid
- **tables**: place the currency symbol where the operator's language puts it when a field declares no position
- **design**: darken the default light destructive colour to the WCAG AA contrast minimum
- **automations**: mask the person a run acts for the way the record's persons are
- **admin**: show the whole operator console in the operator's language
- **css**: create the pre-compiled stylesheet's directory from its path, and derive the stamp from the compile key
- **tables**: pin the first column and show a scroll edge when a table is wider than its container
- **tables**: open a grid row in its drawer on small screens instead of cutting the actions column off
- **css**: serve a designed app its own pre-compiled stylesheet and keep the file in the data directory
- **forms**: a read-only select with no default submits the option it shows
- **pages**: read a percent-encoded route segment as the value it encodes
- **css**: ignore a precompiled stylesheet built by another engine or design
- **forms**: honour hidden and readOnly fields on endpoint forms
- **pages**: draw the record sheet's Activity and Access tabs on the operator console
- **admin**: answer a missing console address inside the console shell
- **auth**: open the sign-in form with the address a password reset was asked for
- **pages**: let an iframe load a page or a file of the same app
- **admin**: address a template preview without repeating its folder, and keep scripts out of it
- **pages**: name a switch or checkbox by its aria-label or by a label pointing at its id
- **theming**: let the sidebar follow the default primary and ring too
- **pages**: save an untouched record on a table with every field type
- **connections**: report unauthorized OAuth2 connections and return to the starting page
- **pages**: keep the sidebar's anatomy inside the phone drawer
- **pages**: key search palette rows by kind and id, not by link
- **admin**: re-align the console shell and sign-in copies on their blocks
- **forms**: parse the submission detail reveal flag strictly
- **admin**: mark and name the console after the app it administers
- **theming**: follow a system scheme change on a page that is already open
- **account**: keep invitations an erased person sent, without her id
- **theming**: let the sidebar's primary and ring follow the app's in both schemes
- **pages**: show the palette's keys, name a record row's table, and key rows by link
- **account**: remove a person's pending verification tokens when erasing them
- **pages**: keep a long sidebar's footer in view and give its drawer a close button
- **tables**: make a sortable column header a named sort button
- **pages**: let a combobox caption label the field the reader types into
- **theming**: draw one focus ring on a focused text input
- **design**: draw the button component as shadcn's base-nova Button
- **pages**: name a select by its aria-label when it has no caption
- **pages**: render a page in the active language when it declares none
- **pages**: format byte counts for the page locale
- **pages**: name a derived filter bar's fields in words
- **admin**: compose the console grids' toolbars from the library block
- **admin**: keep the page name in the console's phone breadcrumb and make its search an icon
- **design**: keep sidebar rows, breadcrumb links, the command input and KPI labels on their shadcn ink and box
- **admin**: say what each console write did, and offer only what the operator may do
- **pages**: name the item in action toasts, reset forms to the next entry, keep toasts off the focused control
- **pages**: keep the console shell when navigation goes offline or the session ends
- **pages**: mark a failed upload and offer to retry or remove it
- **pages**: keep the new-record dialog open and show field errors when a save is refused
- **pages**: show a failed grid read with a retry and never the response body
- **pages**: draw the built-in labels of sheets and dialogs in the page language
- **pages**: run a record sheet footer's crud delete and update once confirmed
- **account**: retry an erasure that meets a concurrent write, and answer a losing write as a conflict
- **pages**: give each field control one unique id and keep focus rings on flat designs
- **library**: let the browser autofill the contact form blocks
- **pages**: name every field control by its label and announce new-tab buttons
- **library**: let the browser autofill the account settings block
- **admin-console**: let the browser autofill the operator's own name on the profile page
- **admin-console**: name the progress specimen and draw the CSV export as an outline button
- **pages**: send a failed delete only once and say it failed
- **account**: take the account lock first when erasing
- **pages**: announce new tabs, keep focus visible and in dialogs, and fix page structure
- **library**: keep block headings in order and their text at full contrast
- **forms**: explain required fields and speak the page language
- **tables**: count each records API request once, against the right budget
- **pages**: ask before a delete whose crud action sets confirm in a grid or drawer
- **pages**: treat % and \_ literally in a page filter's contains
- **design**: dim an input group only when its field is disabled
- **pages**: give every markdown article a document title
- **pages**: give the page search box the combobox role its suggestions need
- **tables**: put a grouped row's expanded state on its toggle button and name progress cells
- **design**: raise the default muted text and field border to the WCAG AA contrast minimum
- **pages**: keep a page usable when its deletes are refused for rate limit
- **tables**: one write budget per caller for every record write, and room for signed-in reads
- **admin-console**: make the Footprint section headings second-level
- **css**: change the stylesheet URL when the engine changes
- **pages**: judge contains and relationship row rules on pages and hosted forms as the records API does
- **cli**: refuse an undeclared literal scope table or role in the access-grant actions at validation
- **tables**: confirm the accounts a list of people names inside the write that stores it
- **pages**: read contains on a user field holding several people as membership in page and automation filters
- **cli**: report an unreadable releases reply in sovrium update with its status and content type
- **tables**: match a text filter on a link only against live linked records
- **automations**: apply concurrent access grants and revocations without losing any
- **tables**: start many-to-many relationships to text-keyed tables on PostgreSQL
- **automations**: close live connections when an automation changes a grant
- **tables**: never label a granted record with a write-only value
- **pages**: name a route-bound grid in the page's language
- **tables**: match a text filter on a link by the linked record's name
- **pages**: draw a button field placed in a record-field on a record page
- **migrations**: keep inserts working on a scope table with a computed field
- **pages**: name the bound record in a page's title, trail and field values
- **tables**: address scope-table records by their generated text ids
- **kanban**: head board columns and lanes with the option label
- **cli**: name GitHub's rate limit in sovrium update and find the release anyway
- **connections**: pass object and list parameters as values, not text

### Performance Improvements

- **css**: compile each app's stylesheet from the components it declares
- **pages**: keep the shared filter publisher out of islands that never publish
- **css**: serve the default fonts as cached woff2 files
- **automations**: read the acting person's account once per batch write

## [0.38.0](https://github.com/sovrium/sovrium/compare/v0.37.0...v0.38.0) (2026-10-14)

### BREAKING CHANGES

- **components**: shadcn names are canonical
- **design**: shadcn/ui's registry is the default theme; the engine speaks shadcn's variable names

### Features

- **library**: add the sidebar-09 block
- **cli**: warn when a translation override names a retired engine key
- **ai**: switch, edit and regenerate chat conversations from the chat window
- **ai**: a streamed answer cites its knowledge sources
- **ai**: files and images picked in a chat reach the agent
- **mcp**: an MCP server can ask the person chatting a question through the agent
- **library**: add a questionnaire block
- **ai**: an agent can ask the person chatting a short set of questions and wait for the answer
- **ai**: a replayed chat answer carries its rendered Markdown
- **ai**: edit, regenerate and branch a chat conversation
- **ai**: the agent cites the knowledge passages it used
- **pages**: resolve repeat tokens in a copy's title, description and link and media props
- **pages**: let two sidebars on one page fold into phone drawers side by side
- **design-system**: name a button's part as base-nova does
- **agents**: an agent reads its skills when it needs them
- **cli**: validate refuses an agent skill the server would refuse to load
- **ai**: the chat streams its answer, can be stopped, and asks before an agent acts
- **ai**: a chat turn paused for approval can be approved or denied from the chat
- **admin**: the run page states its facts in a card
- **admin**: the foundations page lists its breakpoints as a data table
- **mcp**: agents call the tools of the MCP servers they name
- **admin**: the voice page lists its zones as a data table
- **admin**: the brand page lists its zones as a data table
- **account**: include AI conversations, facts, activity and tool calls in the data export
- **display**: resolve shadcn custom-property names on swatch and contrast badge
- **agents**: declare skills for an agent and refuse a missing skill at boot
- **admin**: put the changelog's raw configuration in a facts card
- **admin**: draw the table page's rating cells with the rating glyphs
- **admin**: draw the data pages' figures as dashboard-01 section cards
- **admin**: install the page header, line tabs and specimen frame blocks
- **library**: add page-header, tabs-line and kit-specimen-frame blocks
- **library**: add a static table block
- **library**: label the data-table, row-actions and record-sheet columns from parameters
- **ai**: declare chat attachments on the ai-chat component
- **ai**: stream typed chat events and let the user stop a turn
- **ai**: upload files picked in a chat and send them with the question
- **ai**: store chat attachments in an operator-named bucket
- **admin**: sign in under Sovrium's own mark on the login-03 card
- **chart**: draw the declared tooltip on radar and radial charts, and read pie slices through its format
- **mcp**: declare external MCP servers by name and choose them per agent
- **admin**: set the API and MCP pages' sections in the dl-rows block's card
- **admin**: show the environment's variables in the dl-rows block's card
- **admin**: open console records in the record-sheet block's drawer
- **admin**: rebuild the console's data grids on the row-actions block
- **admin**: rebuild the Welcome page from dashboard-01's section cards
- **library**: data blocks on the shadcn anatomy, and sidebar-11's file tree
- **ai-chat**: recompose the chat on the message, scroller and attachment types
- **admin**: rebuild sign-in and password reset from the login-03 block
- **library**: add --update re-installs a block copy in place
- **admin**: rebuild the console shell from the console-shell block
- **library**: add the console-shell block
- **admin**: the data and editor type pages draw on shadcn's role utilities
- **table**: close a finished CSV import with Done, and name the import dialog's content and title
- **table**: name fields in the filter and sort builders and the row panel as the column header does
- **table**: draw the grid's checkboxes as shadcn's Checkbox, the select-all box partly ticked when some rows are
- **table**: send the reader's filters and facets with every table request, so the pager and summary count the narrowed set
- **file-upload**: redesign file-upload to the shadcn anatomy
- **record-field**: write an empty value as a muted em dash
- **forms**: draw the table-bound form on the shadcn field anatomy
- **api-keys**: redesign the API key manager on the shadcn anatomy
- **form-controls**: redesign the rich-text and code editors to the shadcn anatomy
- **map**: place the list twin by the map's own width
- **calendar**: mark today by its number alone, with no wash on the day
- **comments**: redesign comments to the shadcn anatomy
- **alert**: port alert to the shadcn anatomy
- **map**: redesign map to the shadcn anatomy
- **tree**: redesign tree to the shadcn anatomy
- **matrix**: redesign matrix to the shadcn anatomy
- **graph**: redesign graph to the shadcn anatomy
- **admin**: the rating type page draws the real component
- **kanban**: redesign kanban to the shadcn anatomy
- **table**: the faceted filter's own words in the page language
- **admin**: the map type page pins every specimen row in its resting drawing
- **library**: add resolves a bare shadcn block id
- **gallery**: redesign gallery to the shadcn anatomy
- **admin**: graph, matrix, map and tree type pages draw the real component
- **filter-bar**: redesign filter-bar to the shadcn anatomy
- **calendar**: redesign event-calendar to the shadcn anatomy
- **design-system**: the design system serves a specimen graph, and specimen rows carry a place and a parent
- **library**: command, sheet-form, item and empty blocks; sidebar-02/04/05/07/08/12/14/15; dashboard-01; the calendar subset (calendar-01/03/04/13)
- **list**: redesign list to the shadcn anatomy
- **kpi**: redesign kpi to the shadcn anatomy
- **table**: draw the loading grid on the table anatomy instead of fixed bars
- **table**: open the inline text editor over its cell, so the row and column keep their size
- **table**: name the selection bar, group rows and state rows on the shadcn table anatomy
- **sheet**: a heading, a footer, an optional close button, and buttons that open it
- **pages**: open the record drawer as a shadcn sheet
- **table**: draw the grid's import, paste and create dialogs on the shadcn dialog anatomy
- **command**: authored groups of commands with icons, shortcuts, links and actions
- **pagination**: simple and icon pagers, and labels for previous and next
- **breadcrumb**: collapse a long trail behind an ellipsis or a menu
- **table**: faceted filters in the table toolbar
- **sidebar**: fold, place and frame the sidebar, with header, footer, actions and a loading skeleton
- **table**: draw the table toolbar on the shadcn anatomy
- **input-group**: addons on every side, a textarea control and a styled action
- **library**: content and description blocks on the shadcn anatomy
- **combobox**: several choices found by typing, drawn as removable chips
- **card**: a header with a title, a description and an action, a footer, and a small size
- **select**: option groups and a clear control
- **chart**: radar and radial charts, series icons and per-scheme colours, and shadcn's tooltip options
- **rating**: unearned stars read in the muted foreground
- **number-input**: the stepper group keeps to its value
- **toggle**: the outline variant, and spacing for toggle groups
- **admin**: audio and icon type pages draw the real component
- **toast**: loading toasts that turn into their outcome, and placed toasts with a tone, a duration and an action
- **button-group**: vertical button groups
- **timeline**: the today badge no longer covers an axis date
- **media**: the QR code keeps to its symbol inside a column
- **separator**: vertical separators and a label option
- **language-switcher**: redesign language-switcher to the shadcn anatomy
- **field**: orientation, error lists, legends and titled choice controls
- **description-list**: redesign description-list to the shadcn anatomy
- **search-input**: redesign search-input to the shadcn anatomy
- **spacer**: name the spacer on the shadcn anatomy
- **pages**: keep the neutral outline of an uncoloured option under the outline-and-dot badge form on every surface
- **toc**: redesign the table of contents to the shadcn anatomy
- **item**: media, title, description, actions, header and footer slots
- **reorderable-list**: redesign reorderable-list to the shadcn anatomy
- **signature-pad**: redesign signature-pad to the shadcn anatomy
- **rating**: redesign rating to the shadcn anatomy
- **empty**: the icon above the title, framed in a tile or bare
- **code-block**: redesign the framed code block to the shadcn anatomy
- **presence**: draw the presence indicator as an avatar group
- **menus**: radio rows and group headings in every menu
- **timeline**: redesign timeline to the shadcn anatomy
- **file-preview**: redesign file-preview to the shadcn anatomy
- **table**: set a row's destructive action apart in its actions menu
- **tabs**: the line variant of the tab list
- **alert-dialog**: a small size and an icon tile above the title
- **number-input**: redesign number-input to the shadcn anatomy
- **media**: redesign image, video, audio, iframe, qr-code and icon to the shadcn anatomy
- **dialog**: a footer for the dialog's actions, and an optional close button
- **time-picker**: redesign time-picker to the shadcn anatomy
- **stepper**: redesign stepper to the shadcn anatomy
- **button**: shadcn's size scale, square icon-only buttons and an icon key
- **badge**: ghost and link tones, and a badge that is a link
- **library**: data-table, row-actions and record-sheet blocks
- **table**: step a numbered table pager to its first and last page
- **pages**: draw the badges of lists, galleries and boards as the table draws its chips
- **calendar**: a month of days to pick a date, a range or several
- **drawer**: a panel that rises from the bottom edge and is swiped away
- **questionnaire**: one question per screen, submitted once through a form
- **kanban**: draw a footer option badge as the table draws the same value
- **pages**: load galleries, lists and boards as the reader scrolls
- **table**: row actions in a per-row menu, confirmations in a dialog, and infinite scroll
- **message-scroller**: the scroll frame of a conversation
- **admin**: navigation type pages on the shadcn anatomy
- **library**: navigation blocks on the shadcn anatomy
- **message**: one turn of a conversation, by speaker, side and time
- **input-otp**: draw one box per character
- **carousel**: walk the carousel track through Embla
- **resizable**: resize panels through react-resizable-panels
- **command**: render the command palette through cmdk
- **attachment**: a file shown as a chip with its icon, name and size
- **marker**: an inline note inside a thread or a list
- **collapsible**: one region behind one trigger, with or without a script
- **table**: read table values by field type and draw the grid on the shadcn table anatomy
- **label**: name one form control and focus it on a click
- **aspect-ratio**: hold one medium at a fixed width-to-height ratio
- **date-picker**: draw the day grid through react-day-picker
- **navigation**: open the navigation menu panel and draw its badges as shadcn/ui does
- **card**: draw the card on the shadcn/ui anatomy
- **navigation**: draw the sidebar on the shadcn/ui anatomy
- **navigation**: draw the navigation menu on the shadcn/ui anatomy
- **navigation**: draw the breadcrumb and the pagination on the shadcn/ui anatomy
- **form-controls**: a native select draws one chevron
- **admin**: form-controls type pages on the shadcn anatomy
- **admin**: overlays type pages on the shadcn anatomy
- **form-controls**: ported controls keep their light colours when the design layer is off
- **library**: overlays blocks on the shadcn anatomy
- **library**: form-controls blocks on the shadcn anatomy
- **library**: display blocks on the shadcn anatomy
- **library**: the chart subset blocks
- **form-controls**: draw the form controls on the shadcn/ui anatomy
- **overlays**: port dialogs, sheets, popovers and menus to the shadcn anatomy
- **chart**: render through recharts and ChartConfig
- **display**: port avatar, badge, empty, item, kbd, progress, skeleton, spinner, separator and the static table to the shadcn/ui anatomy
- **components**: `bubble`, the surface of one chat turn, as its own type
- **components**: `carousel`, a track of records, as its own type
- **desktop**: the desktop window ships the Geist typefaces
- **components**: `input-otp`, the one-time-code box, as its own type
- **components**: `combobox`, one choice found by typing, as its own type
- **components**: `native-select`, the browser's own select, as its own type
- **desktop**: the desktop window draws in shadcn/ui's neutral look
- **design**: emit the theme roles under shadcn/ui's variable names
- **forms**: a form's onSuccess can add a toast and close its dialog beside its redirect, reset or message
- **pages**: an action's onSuccess can close the dialog, drawer or popover it sits in, and a fetch action can navigate after it succeeds
- **pages**: show a pending state on action buttons, record forms and row actions; fire-and-forget automations toast once the start is accepted
- **forms**: show a pending state while a form submits and accept a pendingLabel
- **automations**: let a machine-authenticated webhook answer named write-only fields

### Bug Fixes

- **pages**: keep the date control's size when it becomes interactive
- **ai**: chat decisions settle when the server no longer waits, and the window speaks the page language
- **ai**: a knowledge passage cannot close its own quotation
- **ai**: the streamed chat counts against the same per-person rate limit
- **pages**: move between a menubar's menus with the arrow keys
- **pages**: draw the navigation menu as a disclosure of links
- **pages**: open the context menu on a right click over its children
- **pages**: close an alert dialog on Escape
- **tables**: let a link inside a clickable row follow the link alone
- **pages**: show a record drawer's related sections in an app without auth
- **pages**: stop the field component's parts triggering React key warnings
- **ai**: a streamed chat turn runs the conversation retention sweep
- **ai**: bound the file text a chat quotes, and answer edits and regenerations with their files
- **buttons**: name the variant and size on the grid toolbar and code copy buttons
- **config**: name the value when it fits no member of a value union
- **ai**: quote retrieved knowledge to the model as data, not instructions
- **ai**: an edited question honours the chat's message length cap
- **ai**: keep an upgraded conversation's questions before their answers
- **overlays**: stop a tooltip from nesting its trigger button around the wrapped control
- **ai**: bound an agent's question and its answer, and check only the question's own fields
- **admin**: summarise the running configuration instead of printing it whole
- **account**: erasure deletes the agent activity that names the user
- **ai**: a refused agent action is not reported as executed
- **agents**: count a manually triggered scheduled run's actions once
- **ai**: stop retrying a chat call twice and log a failed later step
- **agents**: an agent in a chat acts within the permissions of the person chatting
- **cli**: write library fragments that Prettier leaves unchanged
- **buckets**: never serve a chat upload through the bucket file routes
- **pages**: colour a KPI read from a system endpoint by its thresholds
- **pages**: load the client script for a console surface reached by in-page navigation
- **agents**: run the tools an agent calls instead of acknowledging them
- **mcp**: only an admin can read the external MCP status and tool catalogue
- **pages**: a rating input repaints its stars as the reader picks, drawn as star icons
- **mcp**: connect to external MCP servers and list the tools they really offer
- **config**: refuse a deeply nested invalid config in bounded time
- **pages**: resolve page record and session values inside component slots
- **table**: write summary figures in their column's format and under their column's alignment
- **admin**: the alert type page reads true under every tone
- **gallery**: fill the carousel slide with its card
- **kanban**: draw a board's cards from the first frame its read lands, with no empty columns in between
- **overlays**: a highlighted menu row shows its accent fill without the page focus ring
- **display**: a written table fills its container
- **interactions**: play entrance and scroll animations
- **pages**: apply per-breakpoint grid column counts
- **components**: combobox, native-select and carousel follow the rules of the controls they came from
- **forms**: the badge on a hosted form page follows the app's language
- **forms**: later steps of a multi-step form keep the reader's language
- **pages**: file-preview plays a file that a form stored without a storage key
- **forms**: a form submission or automation press sent twice is stored and run once
- **pages**: focus returns to the row action after its table refetches
- **pages**: revoking an API key and creating a related record from the drawer show their pending state
- **pages**: the record drawer, button fields and endpoint forms show their pending word in the page language
- **pages**: an attachment on a one-record page feeds src, href and text, and file-preview plays sound and video
- **pages**: built-in words and default emails follow the app's language
- **pages**: the toast region sits above the Built with Sovrium badge
- **pages**: a popover's trigger renders as the button it was declared as
- **pages**: a busy control shows a progress cursor and every overlay closes with the same control
- **auth**: the sign-in form announces errors only when there are some
- **forms**: an embedded form's title is a second-level heading
- **forms**: the multi-step form's Previous and Next sit on one row and speak the page language
- **cli**: library add no longer reads a fragment an older version installed as edited
- **forms**: a hosted form's field error reads in the error style
- **forms**: a submission whose automations stop early no longer stays processing
- **automations**: an AI step whose provider call times out is retried under a retry policy
- **cli**: sovrium reload applies the edit like watch mode and reports what the server did
- **cli**: library add keeps a block's parameters, passes shared ones to its requirements and follows auth.loginPage
- **cli**: a bundle carries the files declared under assets
- **automations**: a record write answers once the row is committed and its automations run in the background
- **pages**: refuse a protocol-relative address after an action as well
- **pages**: show a carried success toast on every page, palette or not
- **automations**: an AI action error fails its step so retry and continueOnError apply
- **ai**: whisper.cpp transcripts no longer break words across lines
- **tables**: restoring or upserting over a live duplicate is refused or ignored
- **tables**: a unique field ignores records in the trash and converts existing constraints on boot
- **automations**: run history still masks a value that is exactly a short secret
- **auth**: an expired two-factor page drops the recovery section and its toggle whatever else the section holds
- **pages**: noindex wins over the robots string in the robots tag
- **pages**: a file upload backed by a fetch action shows its toast and fills $response
- **pages**: an edit form in a dialog closes it after a script save
- **pages**: a crud form's redirect resolves a relative address like every other navigate
- **pages**: a crud row action follows its onSuccess navigate
- **pages**: a row action confirmed through a form closes the overlay around its table
- **pages**: a delete button is shown to the readers the table's permissions allow
- **pages**: a success toast follows its navigate to the landing page
- **automations**: run history keeps secret: false values readable and masks whole secrets only
- **automations**: hold an idempotency key only once the irreversible click's element is found
- **automations**: render browser step values inside a path branch or a loop
- **automations**: fill a date or time field by value and fail a fill the site does not keep
- **automations**: render the key of a press step when it is reached
- **pages**: refuse an action's onSuccess.navigate to another site when the config is validated
- **pages**: row actions, menu items and edit forms close the overlay around them, and a fetch success runs its effects in the documented order
- **pages**: automation buttons, row actions and menu items follow their onSuccess navigate, and CRUD forms show their onError toast
- **pages**: an overlay waits for its pending action before Escape or a backdrop click closes it
- **forms**: keep a form's submit busy until its redirect leaves the page

## [0.37.0](https://github.com/sovrium/sovrium/compare/v0.36.0...v0.37.0) (2026-10-11)

### Features

- **tables**: keep a write-only text field out of every read

### Bug Fixes

- **server**: keep bound query values out of logged database errors
- **cli**: keep waiting when the cloud rate-limits a deploy's status reads

### Performance Improvements

- **build**: start the compiled binary from precompiled bytecode

## [0.36.0](https://github.com/sovrium/sovrium/compare/v0.35.0...v0.36.0) (2026-10-10)

### Features

- **automations**: read the seed, backup, restore or proxy unit's journal from an instance logs step
- **automations**: run each supervised app on the engine its release names

### Bug Fixes

- **automations**: pass browser page-call arguments as escaped script literals
- **tables**: enforce unique on an existing table and refuse duplicates before migrating
- **cli**: read a SQLite database whose WAL files a clean shutdown removed
- **cli**: accept only a bare loopback address as the local release stand-in
- **cli**: check the final address of a redirected release download

## [0.35.0](https://github.com/sovrium/sovrium/compare/v0.34.3...v0.35.0) (2026-10-10)

### Features

- **automations**: seed a supervised app from its release with instance/seed
- **cli**: seed an app hosted on a Sovrium Cloud, and seed it on deploy
- **cli**: name the console and its Sovrium Cloud sign-in after a deploy goes live
- **automations**: register, rotate and delete sign-in clients from an automation
- **auth**: seed a hosted app's first admin from its Sovrium Cloud owner
- **auth**: sign in to a hosted app's console with a Sovrium Cloud account
- **cli**: sign in with one click in the browser by default
- **auth**: return the device sign-in to a loopback listener in one click
- **cli**: deploy with no --app, create the app, and manage its variables with sovrium env
- **automations**: start an app's socket before restarting it on instance/apply
- **admin**: manage an account's groups from the operator console
- **automations**: add and remove group members from an auth action
- **auth**: send two-step accounts to their own code page after the password
- **cli**: show when the cloud retries a deployment during sovrium deploy
- **automations**: add self-healing locators to browser runs and an AI browser agent
- **auth**: replace recovery codes from a page, and gate a component on the reader's two-step state
- **pages**: draw percentile charts and KPIs and hour and minute buckets
- **tables**: accept $now instants in filter values
- **tables**: compute percentiles and hour and minute buckets in the aggregate read
- **pages**: a search list on searchEngine fts asks the database
- **tables**: search a long text field by word, from an index
- **automations**: let later steps read a step's duration, outcome and error
- **automations**: receive Sentry envelopes and OpenTelemetry logs on webhook triggers
- **automations**: run deterministic browser steps from automations
- **automations**: bound run history by age, and keep a busy trigger's runs light
- **tables**: delete rows past a table's retention window, and let a table stay out of the activity log

### Bug Fixes

- **cli**: read --app=<slug> in sovrium deploy and sovrium env
- **automations**: restart supervised apps without being cancelled by their proxy, and report why a release did not start
- **automations**: never follow a link in the folders a supervised app's units share with the agent
- **cli**: open the sign-in page on Windows without a shell
- **auth**: name the authenticator entry after the app when no issuer is set
- **admin**: load the audit log on SQLite once an entry carries details
- **tables**: show every option of a multi-select row editor, keep focus, and print list cells as chips
- **cli**: serve an unpacked bundle's static files and seed data by default
- **tables**: read checkbox literals in a JSON records filter as booleans on both databases
- **tables**: compare checkbox literals as booleans in view, lookup, rollup and count filters on both databases
- **pages**: show a collection page whose filter compares a checkbox, on either database
- **pages**: compare checkbox literals as booleans in record visibility gates and filters on both databases
- **pages**: draw a marker per child on a structural timeline
- **pages**: print a multi-select's labels in description-list entries and list rows
- **pages**: render a public form embedded with formRef for signed-out visitors
- **pages**: honour export off for selection export, name bulk confirm buttons, tone option chips, read json in row expand
- **automations**: store empty template values as NULL in typed columns and JSON text as structure
- **pages**: label sub-day chart buckets as times and format relative times, percentages and milliseconds
- **automations**: record triggers never carry fields a role cannot read, and read a related row's checkboxes as booleans
- **pages**: checkboxes keep their own size, and an auth form keeps its classes once its scripts run

## [0.34.3](https://github.com/sovrium/sovrium/compare/v0.34.2...v0.34.3) (2026-10-10)

### Bug Fixes

- **tables**: apply a view filter condition that has no value
- **pages**: bind a single-record data source to the first record matching its filter
- **pages**: keep credential inputs on sign-in forms when a table hides a field of the same name
- **automations**: record a form submission failed when its run ends in any terminal failure
- **tables**: print a rollup over a currency field in that currency in page text
- **tables**: show a rollup over a currency field in that field's currency
- **tables**: apply and/or filter groups on rollup, count and lookup fields
- **connections**: resolve environment references in oauth2 client credentials before the token request
- **automations**: fail a synchronous call when the called automation exhausts its retries, times out or is cancelled
- **tables**: keep button fields out of the base-table triggers of view-backed tables
- **automations**: end the run failed when a stop carries an error status

## [0.34.2](https://github.com/sovrium/sovrium/compare/v0.34.1...v0.34.2) (2026-10-09)

### Bug Fixes

- **instance**: create the restore workspace on hosts that refuse a setgid mode
- **database**: keep a restored install booting when its search index needs migrating
- **instance**: let the restore unit write to its workspace
- **instance**: quote env file values so systemd passes them unchanged
- **automations**: align the TypeScript action types with what the engine accepts

## [0.34.1](https://github.com/sovrium/sovrium/compare/v0.34.0...v0.34.1) (2026-10-09)

### Bug Fixes

- **types**: build the config types on Windows

## [0.34.0](https://github.com/sovrium/sovrium/compare/v0.33.0...v0.34.0) (2026-10-09)

### BREAKING CHANGES

- **pages**: format dates, date-times and amounts written into page text
- **pages**: make an attachment token in a row template the file's address
- **automations**: nested loops and paths read their own item and earlier steps

### Features

- **admin**: name every automation trigger in the console and its admin APIs
- **auth**: let an app name its own sign-in page with auth.loginPage
- **automations**: an automation may start on several triggers
- **forms**: browser autofill hints on form fields
- **automations**: store a file/upload step's file in a named bucket

### Bug Fixes

- **pages**: ask for a typed confirmation's record value as stored inside row templates too
- **storage**: find every stored spelling of an upload key, and check and write it as one step
- **automations**: paint admin-only lines only in what a step carries, and in run errors and approval messages
- **automations**: count inline files as the run's own and read a malformed data URI as a key
- **automations**: keep credential header values out of webhook run data
- **pages**: a drawer action's confirm dialog prints its record values formatted
- **automations**: end an approved run completed-with-errors after a tolerated failure
- **automations**: keep journal and log lines admin-only wherever a run copies them
- **automations**: attach only files the run stored when a step writes as nobody
- **pages**: format more record values, and print them alike in the browser
- **pages**: a component with its own data source prints its own record
- **pages**: ask for a typed confirmation's record value exactly as stored
- **rendering**: count the first endpoint discovery against the render timeout
- **storage**: compare chosen upload keys after normalisation and disk case folding
- **automations**: detect SVG image templates with a linear-time scan
- **assets**: read SVG comments in a single left-to-right pass when measuring
- **automations**: refuse a reusable action template whose steps share a name
- **automations**: keep the crash journal when its last line or the release record is malformed
- **automations**: show instance journal lines to admins only
- **automations**: list the triggers in the automation list contract
- **automations**: pass over a nested webhook response on a run no webhook started
- **automations**: judge a run's captured record by the trigger that started it
- **rendering**: count a retry's endpoint discovery against the render timeout
- **pages**: keep a record value fully literal in a type-to-confirm phrase
- **pages**: never print [object Object] in a confirm filled from the record
- **pages**: print nothing for a record token naming the internal text map
- **storage**: refuse Windows-aliasing keys when files are stored on Windows
- **storage**: refuse an overlong storage key with 400 instead of failing the write
- **database**: count only whole connections of a fractional DATABASE_POOL_MAX
- **database**: keep storage connectivity checks inside the connection budget
- **database**: release the migration connection when a start fails
- **pages**: fill a confirm dialog's button and input labels from the record
- **buckets**: refuse an upload path that spells another key
- **storage**: keep every stored file inside its bucket
- **cli**: stop refusing a strict boot over a port held on an unrelated address
- **auth**: never follow an executable redirect from the consent screen
- **database**: hold DATABASE_POOL_MAX as the instance's total PostgreSQL connections
- **automations**: fail a file/upload step whose bucket the app does not declare
- **tables**: store inline attachment values from automation record steps, and hold every inline value to the upload rules
- **automations**: refuse a step named loop or loops inside a reusable action template
- **pages**: ask for a record value as written in a type-to-confirm phrase
- **automations**: a loop that skipped an item ends the run completed-with-errors
- **automations**: an unhealthy instance health probe carries the app's journal
- **auth**: return to the page that sent a visitor to sign in
- **tables**: check the files automation record steps attach, and store inline values on every attachment column
- **rendering**: start Chrome once more when it dies while starting a render
- **cli**: see a port held on any address the bind host reaches before a strict boot
- **automations**: continueOnError holds for actions inside a loop or a path
- **pages**: fill a record page button's confirm from its record
- **tables**: convert an attachment column to JSON when a form starts using it on PostgreSQL
- **pages**: raise the realtime conflict notice only over a pending edit
- **auth**: make the OAuth consent screen's Allow and Deny buttons work, and send signed-out visitors to sign in
- **pages**: start an automation from a data table row action
- **automations**: read a stored bundle's size from the store, not the catalog
- **forms**: keep accept-listed file picks working in the compiled binary
- **automations**: read a manual run's posted body at trigger.input
- **types**: ship self-contained config types (no unresolved path aliases)
- **automations**: name the acting person in update, delete, restore and batch record runs

## [0.33.0](https://github.com/sovrium/sovrium/compare/v0.32.0...v0.33.0) (2026-10-08)

### BREAKING CHANGES

- **tables**: fire webhooks and record automations on every road that writes a record
- **automations**: read a user field listed or read by a step as the person
- **automations**: remove file/generatePdf and move file/generateXlsx to document/generateXlsx

### Features

- **automations**: waits longer than one minute park the run and resume it later
- **tables**: let a page list a record's history newest first with who made each change
- **library**: add a record history block
- **seed**: seed pending invitations from the users file
- **auth**: print an invitation's workspace and deadline for a reader
- **pages**: let an endpoint form close its dialog and clear its fields on success
- **cli**: trust the 2026-10 release signing key
- **tables**: row rules may follow one relationship hop
- **automations**: sovrium/validateBundle checks a stored bundle
- **cli**: sovrium deploy posts the manifest text for signing
- **cli**: sovrium update verifies the release signature
- **automations**: declare a sovrium/validateBundle action for stored bundle archives
- **cli**: carry the manifest text in the deploy request and cap the app slug at 28 characters
- **automations**: cap instance slugs at 28 characters
- **admin**: read-only template catalogue and preview reads for the console
- **server**: refuse instance actions without the operator switch
- **automations**: instance actions supervise sibling Sovrium apps
- **automations**: crypto/sign and crypto/verify with Ed25519
- **cli**: preview a template asset offline with sovrium render
- **automations**: convert Office, HTML and image files to PDF with document/convert
- **automations**: fill a workbook template with document/generateXlsx
- **automations**: declare the instance actions and Ed25519 sign and verify
- **automations**: social cards with the og preset of document/generateImage
- **automations**: document template helpers, partials, translations and email rendering
- **cli**: sovrium deploy uploads a bundle and follows the deployment
- **cli**: sovrium login signs in to a Sovrium Cloud host
- **cli**: define the sovrium login and sovrium deploy contracts
- **server**: JSON log format
- **server**: Unix socket listener and idle exit
- **cli**: add sovrium bundle to package an app for deployment
- **server**: database readiness probe at /api/health?probe=db
- **server**: SOVRIUM_BIND_HOST sets the interface to bind
- **auth**: device authorization sign-in for the sovrium CLI
- **automations**: session-authenticated webhooks with trigger.user
- **cli**: define the sovrium bundle archive and its manifest
- **automations**: add session authentication to the webhook trigger
- **auth**: add the auth.deviceAuthorization option for command-line sign-in
- **automations**: draw SVG image text with an embedded IBM Plex Sans
- **automations**: split, rearrange, watermark, stamp, fill, inspect and build PDFs from pictures
- **automations**: fill Word templates with document/generateDocx
- **automations**: render HTML templates to paginated PDFs with document/generatePdf
- **automations**: merge PDFs, or chosen pages of them, with pdf/merge
- **automations**: send email/send messages from templates, with a text part and attachments
- **automations**: generate images from SVG and HTML templates into temporary storage, a bucket or a record
- **assets**: load private assets at start, check them in validate, never serve them
- **automations**: add an HTML-to-PDF and HTML-to-image renderer engine
- **automations**: keep web and mail hyperlinks in filled Word templates
- **automations**: render document templates with escaping by output and a restricted tier for bucket templates
- **automations**: fill Word templates with data inside the binary

### Bug Fixes

- **tables**: keep an AI refinement running when a later write touches another column
- **tables**: resend the record a webhook delivery carried when it is retried
- **tables**: never match an upsert on what its caller cannot read
- **tables**: keep webhook credentials out of the delivery log
- **tables**: list and read webhook deliveries on SQLite
- **automations**: name a switch for hosts where Chrome cannot start its sandbox
- **server**: stop a timed-out child's whole process group
- **pages**: offer a password reset only when a page asks for the reset link
- **pages**: draw an auth form's submit in the weight its action names
- **pages**: keep the native landmark role of a header, footer or nav component
- **library**: draw an invitation's Decline as the quieter choice
- **library**: show the sign-in reset link only when a page sends the reset email
- **automations**: mask comment-trigger addresses shown to a run's approvers
- **library**: draw the record comments thread as the block's only surface
- **automations**: mask people's addresses in MCP run results and in trigger data shown to non-admins
- **pages**: keep a navigate button on this site when a record supplies its address
- **auth**: send invitation emails to the app's own invitation page
- **automations**: mask a person's address in a run shown to the member who started it
- **auth**: fire the sign-in, sign-out and password-reset automation events
- **pages**: make navigate buttons and toast, automation and fetch menu items act
- **pages**: show an awaited automation button's error toast when the run fails
- **automations**: mint download links that work on every storage provider
- **pages**: let a shared navigation's current-item marker read its placement vars
- **pages**: fill a row action's confirm question from the row it was armed for
- **forms**: accept a hidden link filled from a collection page
- **pages**: open a member's role picker only when its row action is pressed
- **pages**: give aggregate area and line charts the field's currency and series name
- **forms**: accept JPEGs on a file field that names image/jpg
- **tables**: let a signed-out visitor read the figures of a public table
- **automations**: let a loop or a path call another automation
- **automations**: name the caller's file in office errors and keep asset errors stable
- **automations**: bound a release bundle before instance/apply unpacks it
- **automations**: harden office conversion, rendering and template limits
- **forms**: stop echoing database errors to form submitters
- **automations**: refuse a stored bundle that unpacks past 256 MiB
- **email**: keep attachments within what Amazon SES accepts
- **automations**: kill the whole LibreOffice process on a conversion timeout
- **automations**: refuse oversized document inputs before reading them
- **automations**: clean every Office relationship part and read field codes by namespace
- **pages**: render a catch-all capture as one breadcrumb crumb
- **automations**: record triggers carry the stored row and the acting user
- **automations**: judge the stored file a template picture names by who chose it
- **automations**: run a loop inside a path the same as at the top level
- **automations**: keep an earlier webhook response when flow/stop ends the run
- **forms**: store an unticked checkbox as false and require a ticked box when required
- **automations**: instance slugs are at most 28 characters
- **pages**: deny a signed-in caller without the role with 404 instead of a redirect
- **automations**: check a literal locale only on document and email steps
- **automations**: only a step that writes a file counts as producing one
- **tables**: purging a record keeps a file another record still names
- **automations**: a named template called from a path or a loop fills its inline template's variables
- **tables**: assign autonumber values on SQLite whether or not the field is required
- **automations**: never ask Gotenberg for an image past the size limit
- **automations**: a generated file is attached to a record or temporary
- **assets**: refuse a private asset that sits inside the public directory
- **automations**: file references from run data name only what the run produced
- **automations**: make a Gotenberg-rendered document inert before it is sent
- **automations**: key compiled untrusted document templates by SHA-256
- **automations**: a malformed escape in a rendered asset URL no longer stalls the render
- **automations**: check an attachTo output bucket in action templates too
- **storage**: sweep automation temp files at most once a minute
- **ai**: run chat-triggered automations on the server's own services
- **automations**: bound document renders and close the renderer's side channels
- **cli**: restart from the installed binary
- **server**: refuse a busy port under a supervisor

## [0.32.0](https://github.com/sovrium/sovrium/compare/v0.31.0...v0.32.0) (2026-10-08)

### Features

- **cli**: add sovrium licenses to print the third-party license texts the binary carries

### Bug Fixes

- **cli**: end quietly with exit 0 when stdout's reader closes the pipe
- **automations**: place action template arguments by position over MCP
- **automations**: encode values from run data where an action places them

## [0.31.0](https://github.com/sovrium/sovrium/compare/v0.30.0...v0.31.0) (2026-10-07)

### BREAKING CHANGES

- **forms**: stop creating records from the page form; add a record through forms and formRef
- **forms**: the page form works on data in the app; adding a record goes through forms and formRef
- **pages**: read data components through a table view
- **pages**: views are declared on the table; data components bind a view or the table

### Features

- **pages**: a component template can hold the page's own components in a slot
- **pages**: a kanban drop can open a drawer or fill a field
- **pages**: a button or a list row can fill a form field
- **library**: the sidebar shell block takes the page as its slot
- **pages**: a KPI can show the ratio of two counts
- **pages**: lists, boards, KPIs and charts follow refreshMode
- **automations**: a connection operation sends a file as a field
- **pages**: a list can render nothing when its binding is empty
- **forms**: endpoint form fields declare required and length rules
- **automations**: a webhook signature layout can be spelled out
- **pages**: drag a timeline bar's ends to resize it
- **pages**: add the edit-operations caller capability
- **forms**: lay out a hosted form with side labels and a sticky submit bar
- **forms**: draw a hosted form field group's description under its label
- **languages**: translate the two-step enrolment screens and the passkey controls
- **pages**: draw a data table declared readOnly as a reading
- **design**: notice a prose part spaced with the my-\* shorthand on validate
- **library**: a recipe filing new Google Calendar events into a table
- **pages**: draw the stepper rail's done, current and upcoming steps apart
- **mcp**: expose roles, form analytics and design-system share and specimen reads as MCP tools
- **library**: redesign the record drawer block with previous, next and the full-page link
- **library**: add the dashboard, settings and record page blocks
- **library**: add the auth page blocks
- **pages**: style a list's shell through its list part
- **forms**: show the submitted values on a form's success page
- **pages**: style a docs page's row, sidebar sections, menu button, last-updated line and page actions by name, and measure its whole column
- **pages**: style a calendar's events, days, day numbers, weekday headers and toolbar by name
- **pages**: style a gallery's grid, cards, covers and card bodies by name, and lay the featured card out as a 1.25 / 1 grid
- **pages**: a list's metadata entry takes classes of its own
- **pages**: style a rich-text field's prose, and any prose's lists and tables, by name
- **pages**: style a form's title, fields, button and errors, and a language switcher's link, by name
- **pages**: style a code block's frame and file bar by name
- **pages**: style a written table's header, rows and cells by name, and draw each column through tableColumns
- **pages**: run two-step, invitation, API key and session methods from an auth form
- **auth**: let an invitee decline an invitation from its link
- **pages**: run account methods from a grid row
- **pages**: name an account list by its label and mark the reader's current session in it
- **pages**: draw a table's records as pins on a map
- **pages**: nest a table's records in a tree by their parent
- **pages**: step through a table's rows from a record drawer
- **pages**: sign a record once with a signature pad
- **pages**: put form labels beside their controls and pin a save bar
- **pages**: preview a stored file in place through an address signed for the reader
- **pages**: read a table as two-line items on a phone
- **pages**: draw a record's rating as stars named by its value
- **pages**: fold a chart's smallest categories into one named category
- **pages**: draw a description list entry from a record field by its type
- **pages**: draw a stepper that walks a task step by step
- **pages**: end a derived breadcrumb with the record's own name
- **pages**: ask for a typed confirmation before an alert dialog confirms
- **pages**: bind tables and lists to account lists, and print an invitation from its link
- **auth**: serve the reader's account lists and refuse revoking another person's session
- **auth**: strip the signer from her signatures when her account is erased
- **mcp**: accept ISO instants for time filters on SQLite
- **pages**: measure the docs frame and restyle its parts by name
- **pages**: style one component's parts by name with classes
- **mcp**: expose people and access admin reads as MCP tools
- **server**: refuse to start with a malformed MAP_TILES_URL
- **pages**: read graphs and matrices from the app's own tables
- **tables**: store signature fields once and refuse a record filed under itself
- **mcp**: expose configuration, console and design-system admin reads as MCP tools
- **mcp**: validate internal list filters by column type and page the tool-call log
- **mcp**: expose form and submission admin reads as MCP tools
- **pages**: lay an edit form out as a main column and an aside, and drop a form's header
- **mcp**: expose agent conversation admin reads as MCP tools
- **pages**: truncate a table column, tone a cell rule and pick a column's chip form
- **mcp**: expose bucket admin reads as MCP tools
- **pages**: give a calendar month view's day cells a minimum height
- **pages**: colour an aggregate chart's series and drop slice labels
- **mcp**: order, filter and page the internal table list tools
- **mcp**: expose link and connection admin reads as MCP tools
- **pages**: size a KPI's value per breakpoint and give it a tone
- **pages**: lead a gallery grid with a featured first card
- **cli**: warn about deprecated config keys before they are removed
- **pages**: stack a list row's title above its details with itemLayout
- **pages**: let kanban columns fill the board and give named columns a fixed width
- **mcp**: expose admin automation reads as MCP tools
- **pages**: allow AI answer crawlers and refuse AI training crawlers in robots.txt
- **forms**: save a form for later and edit a submission after sending it
- **forms**: compute calculation fields in the browser and on the server
- **automations**: verify timestamped HMAC webhook signatures under any header
- **connections**: send an operation body as written, raw or multipart-related
- **pages**: group an edit form's fields into titled sections
- **library**: let a block ship the form it embeds
- **auth**: provision users and groups over SCIM
- **library**: add a Google Drive upload and a Calendly booking recipe
- **auth**: register and sign in with a passkey
- **email**: send through Brevo, Resend or Amazon SES instead of SMTP
- **auth**: sign in through an OpenID Connect or SAML identity provider declared in the config
- **library**: add messaging and developer connections and recipes
- **library**: add sales and support connections and recipes
- **library**: add Yousign, PayFit, Odoo and Swan connections
- **library**: add Google Docs and Drive sharing operations and a document recipe
- **tables**: accept the search query on the aggregate read
- **cli**: add sovrium backup and sovrium restore
- **cli**: write one JSON Schema file per top-level key beside the full schema
- **cli**: report every configuration mistake in one run
- **tables**: add an aggregate read so KPI and chart components ask one question instead of loading records

### Bug Fixes

- **cli**: accept the app-starter and marketing-site templates in sovrium init
- **ai**: the unconfigured assistant notice names the variables to set
- **automations**: keep upload request headers out of the run record
- **automations**: a file parameter only reads files the automation already holds
- **automations**: refuse an hmac-timestamp layout that reads the timestamp and the signature from one entry
- **automations**: a connection file that cannot be fetched fails the call instead of sending an empty part
- **mcp**: run the create and delete tools through the same write as the records API
- **pages**: a search list renders wherever it is placed
- **api**: retire the unimplemented user update route
- **tables**: option chips and table-bound forms show option labels
- **auth**: a custom role's bare landing URL lands its holders
- **tables**: a data table honours its data source limit
- **tables**: refuse a batch update that would make a record its own ancestor
- **forms**: make the file picker refuse what the upload would refuse
- **pages**: show an edit form's success toast after its document POST
- **automations**: the run detail shows the steps run inside a path or a loop
- **pages**: a form carries the className it declares
- **pages**: a dialog whose trigger a record rule hides starts closed
- **mcp**: fire webhooks and automations on an MCP record update
- **pages**: rows of a table-bound container draw no list marker
- **automations**: records written inside a path, a loop or a script start record automations
- **pages**: a page-level single binding without param binds the first readable record
- **automations**: actions inside a path or a loop read each other's outputs and can stop the run
- **i18n**: a translation key followed by more text resolves and keeps the rest
- **automations**: a trigger relationship or user field reads as its id in code input and nested steps
- **automations**: a record update names its row by id or filter and reports what it changed
- **pages**: a sidebar entry whose href is a translation key is marked current
- **pages**: a sidebar drawer stays folded after a client-side page swap
- **pages**: honour a public view's grant on every component bound to it
- **mcp**: require a passkey session for admin MCP tools when administrators must use passkeys
- **admin**: count users per declared role in the users overview
- **mcp**: keep tool answers and personal values out of the MCP call log for admin tools
- **account**: erase a person's own MCP call log entries
- **auth**: answer an invitation from the query key its page declares
- **pages**: draw no more gallery cards than the binding's limit
- **pages**: format a record's createdAt and updatedAt in a record-field
- **automations**: honour an automation's trigger permission on every road that starts it by name
- **pages**: expose a page record's createdAt and updatedAt
- **tables**: draw a badgeForm chip on formula columns and keep its tone on the chip
- **pages**: format a record field by its type when no format is declared
- **pages**: draw aggregated area charts as areas and fit a chart to the height it is given
- **forms**: draw form section titles as headings
- **pages**: keep a named list a list when empty, and style it through its list part
- **auth**: ask the reader to confirm they copied a new API key before closing it
- **forms**: refresh the page's grids and close the dialog after an embedded form writes a record
- **pages**: bind account lists wherever they sit on a page
- **pages**: sanitize every record-sourced HTML render
- **admin**: count the latest writes in the tables overview regardless of database clock skew
- **mcp**: answer internal table times as ISO instants and match them to the millisecond
- **pages**: let a visibility condition read the page's invitation
- **auth**: give sign-in forms the right autofill hints and a success page
- **cli**: let library add wire into an empty inline list
- **auth**: document the decline-invitation endpoint
- **auth**: honour the configured magic-link lifetime
- **pages**: send an invitation page as private and never from a shared cache
- **automations**: ignore buttons hidden from the caller when a page press names an automation
- **ai**: let the chat start an automation only for a caller the trigger admits
- **pages**: a coloured aggregate bar chart keeps its month axis and value format
- **tables**: a column's tone reaches a formula's text, a truncated file keeps its icon on the line, and a text column draws as a chip
- **admin**: hold the viewer tier out of the transform cache purge and apply bucket limits to console uploads
- **automations**: redact webhook verification secrets in the automations list
- **buckets**: keep the first uploader when a stored file is replaced
- **automations**: refuse every .localhost name as loopback in outbound requests
- **pages**: never serve an invitation page from the page cache
- **tables**: name a grid's rating cell by its value out of the maximum, as the stars elsewhere are
- **pages**: print nothing for an empty list metadata value
- **pages**: a responsive value outside its class table yields no class instead of throwing
- **server**: name the cause when the authentication module fails to load
- **cli**: print the installer's status glyphs correctly under dash
- **automations**: mint upload links that write catalogued files into the private system bucket and never overwrite a stored key
- **account**: delete the bytes of every file the erasure removed from the catalogue, including one stored during the purge
- **forms**: check a form's upload type and size on the server, attribute a signed-in upload to its submitter, and keep the redirect on this site
- **admin**: answer the read-only console tier on every operational write the way a stranger is answered
- **tables**: neutralise spreadsheet formulas in the CSV import error report
- **pages**: keep an action button disabled until the page's script can handle it
- **mcp**: refuse internals tools at call time when they are not exposed
- **auth**: limit every sign-in, verification and change-email route that sends mail per client address
- **auth**: compiled binaries start apps that declare authentication
- **tables**: write a leading quote before text cells that a spreadsheet would run as a formula, on every CSV export
- **pages**: turn the select chevron while its list is open
- **buckets**: stop serving resized copies of a replaced attachment
- **theming**: paint a code block's dark theme in its own colours
- **cli**: look up a config key whose name contains a colon in sovrium docs
- **pages**: refuse a preview value outside its option's closed set
- **admin**: find records of every table in the console global search
- **ai**: show and decide an agent's approvals only to the roles that may trigger it
- **automations**: refuse a page press of a paused or disabled automation and record who pressed it
- **buckets**: record who uploaded each file, let only the uploader or an admin delete or replace it, and erase a user's files with the account
- **auth**: run the SCIM audit entries on the audit repository they need
- **automations**: check every redirect hop and IPv6 spelling of an outbound address, and stop reading unbounded response bodies
- **server**: read the insecure-posture flags by value, warn when BASE_URL hides a public bind, and cap request bodies, analytics fields and image decodes
- **cli**: refuse to install or update when the published checksum cannot be verified
- **automations**: run page-bound automations only under the page's access rule and refuse every other trigger through the page endpoint
- **cli**: name the refused translation or prop key in the validation report
- **auth**: bind single sign-on accounts to a verified email and keep sign-in returns inside the app
- **auth**: honour allowSignUp false on social providers and email one-time codes
- **build**: retire the SOVRIUM_HYDRATION placeholder that overwrote client.js
- **api**: answer 404 on the analytics endpoints of an app without analytics
- **pages**: keep a dialog visible when it is reopened while closing
- **pages**: keep a view-bound KPI or chart on the view's records
- **api**: answer 415 with its own error code
- **tables**: delete a replaced attachment on every update path
- **docs**: strip internal test and story references from the manual's behaviour sections
- **desktop**: open sovrium:// links in the desktop app on every platform
- **tables**: store a record and its links in one transaction, and check the edit token inside the write
- **automations**: hand update runs the row before the change as previousRecord
- **api**: refuse requests from a caller whose role grants nothing, and close six other authorization gaps
- **search**: serve and build page search from an installed binary
- **pages**: serve pages that read table data with a revalidating cache header
- **assets**: keep returning visitors working after an upgrade

### Performance Improvements

- **tables**: build the batch upsert plan in one pass
- **tables**: update a batch of records in one statement
- **tables**: group listings in the database instead of loading the whole table

## [0.30.0](https://github.com/sovrium/sovrium/compare/v0.29.1...v0.30.0) (2026-10-05)

### BREAKING CHANGES

- **automations**: automation read and list steps hand over the record as the records API returns it
- **records**: record ids and relationship values are strings on every wire

### Features

- **pages**: keep the document alive across sidebar navigation
- **auth**: let a signed-in user delete their account at once through a mailed confirmation link
- **server**: pin a development server's clock with SOVRIUM_DEV_CLOCK
- **auth**: bans, lifted bans and admin-set passwords are recorded in the audit log
- **account**: the personal data export lists the audit entries the person made
- **pages**: gallery covers load lazily, or eagerly with galleryCard.loading
- **auth**: record role changes and impersonations in the audit log
- **i18n**: engine interface text is overridden under a reserved sovrium. prefix
- **tables**: order dates with min and max aggregates
- **comments**: the mention picker speaks the page language
- **comments**: mention someone who can read the record from the comment composer
- **i18n**: the rate-limited read notice follows the page language
- **i18n**: the engine's own interface text follows the page language, and field labels accept translation keys
- **pages**: choose the currency of a list metadata amount
- **pages**: a board card can open a record drawer
- **pages**: hide or show on whether a field has a value
- **automations**: resolve an approval request that reaches its timeout
- **pages**: clear an optional field on purpose from an edit form
- **pages**: add a two-language `toggle` variant to the language switcher
- **pages**: give each language its own sharing image from a `$t:` key
- **pages**: print the address a visitor asked for with `$app.path`
- **pages**: name a feed with `rss.title` and `rss.description`
- **tables**: a date can print its weekday
- **pages**: a filter can ask whether a field is empty
- **auth**: a built-in role can carry its own landing page
- **cli**: seed files may list several attachments and give a relative date a time of day
- **pages**: a list row can open a record like a grid row
- **pages**: a filter can name today, a day offset or the start of a month
- **automations**: an approval can continue when rejected, recording the decision
- **design**: option badges can be drawn outlined with a dot, everywhere they appear

### Bug Fixes

- **tables**: make multi-record writes all-or-nothing on SQLite
- **automations**: keep a run waiting for an approval whole through the upgrade scrub
- **account**: scrub the automation runs that read an erased person's records
- **automations**: judge what an approver reads of a run by what fed it — relayed runs, step errors, request messages, calls and scripts
- **tables**: compare a narrowed lookup list in the order and form its reader is shown
- **tables**: filtering on a lookup that copies a list sees the names its reader may read
- **automations**: an approver never sees a run's trigger data she may not read
- **automations**: an approver sees a run step whose related records she may all read
- **tables**: a lookup copying a list shows only the linked records its reader may read
- **tables**: filtering on a lookup of a lookup sees the rows its reader may read
- **automations**: an approver never sees a run step's related values she may not read
- **ai**: chat tools never read a related value their user may not read
- **tables**: a lookup of a lookup follows every hop's row rule
- **buckets**: a file reference by a signed-in user is never judged as a visitor's because of her role's name
- **tables**: a write's response leaves out what its writer may not read
- **pages**: a page's chosen fields never reveal a lookup its reader may not read
- **tables**: a formula over a hidden lookup is left out as the lookup is
- **tables**: a lookup of a related formula follows what that formula reads
- **tables**: related values judge a signed-out visitor by her session, not a role name
- **pages**: the sitemap follows a table's resolved read
- **pages**: a page over a signed-in-only table names none of its fields to a signed-out visitor
- **tables**: a signed-in user is never taken for a signed-out visitor because of her role's name
- **tables**: a rollup or count shows its aggregate only to a reader who may read what it adds up
- **tables**: a lookup shows a related value only to a reader who may read it
- **tables**: a signed-out visitor reads only tables open to everyone, on every door
- **auth**: an API key works again once its owner's ban has expired
- **views**: a shared-view link opens for a reader whose assignment covers its table
- **tables**: validate refuses a row rule naming the active scope
- **tables**: a single read judges the row rule on the stored record
- **tables**: a signed-out visitor never satisfies a rule naming the signed-in person
- **tables**: one record gate for pages, hosted forms and the records API
- **tables**: a row rule on the reader's email matches her own rows and never empty ones
- **buckets**: a batch entry without a path is refused like a single request
- **buckets**: a signed URL's fields can no longer be read as another operation's
- **buckets**: batch signing checks each entry's permission and batch uploads work
- **tables**: access-assignment errors no longer echo database text
- **views**: a shared view opens for a reader whose role comes from an assignment
- **forms**: a hosted form refuses a parent row the submitter cannot read
- **auth**: the app's top role opens every admin door
- **webhooks**: a secret whose variable is empty refuses every caller
- **cli**: refuse a library install that reads an undeclared variable
- **env**: refuse a configuration that references an undeclared variable
- **automations**: an environment reference inside an expression is read as a value
- **automations**: a regex pattern must be written in the config
- **ai**: the MCP action tool fills a template once
- **automations**: a template variable inside a helper expression is never parsed
- **tables**: an empty field never satisfies a row rule
- **webhooks**: outgoing webhooks read only variables the app declares
- **automations**: never render a value a step received as a template
- **tables**: validate refuses row rules that cannot match the field's stored type
- **tables**: row rules judge stored values by the field's type on every read and write
- **pages**: the command palette hides rows the reader's row rule hides
- **automations**: stop resolving environment references inside data a caller sent
- **automations**: let a webhook response return a step's value with its type
- **automations**: answer a webhook call with its run id and status only
- **pages**: a search list names no hidden field when another table shares its name
- **activity**: the app's top role reads the activity feed as an admin does
- **ai**: answer a signed-out visitor of a public agent within the anonymous reach
- **pages**: offer edit-form controls only for fields the reader may write
- **automations**: an agent step of a run started by hand shows its starter only what she may read
- **automations**: a run's non-admin reader sees step output only within her reach
- **automations**: an agent step retrieves only from its own knowledge base
- **ai**: a knowledge search returns only the fields its searcher may read
- **ai**: a declared agent answers a signed-in caller only within her own reach
- **pages**: a record drawer on a record it cannot show offers nothing to edit
- **pages**: a collection page answers a row hidden by its read rule as a missing one
- **pages**: a grid offers no alternate view built on a field its reader may not read
- **pages**: no page names a field its reader may not read
- **ai**: apply the records write rules to chat updates and deletes
- **tables**: refuse an update to a record the read rule hides
- **ai**: return only readable, live records from a knowledge search
- **ai**: count only readable records in the chat confirmation prompt
- **ai**: leave trashed records out of chat queries and tool calls
- **ai**: chat answers only the tables and rows the records API would show the same user
- **tables**: judge a SQLite checkbox as the records API reads it wherever one row meets a row-level rule
- **realtime**: judge a SQLite checkbox as the records API reads it for presence and subscriptions
- **tables**: judge a SQLite checkbox as the records API reads it in the update and delete gates
- **pages**: offer an inline editor and a drawer save only to a reader who may update
- **pages**: name no field its reader may not read on a board, calendar, timeline or chart
- **pages**: read every server-rendered record through the one records gate
- **forms**: refuse a submitted link to a row the related table's read rule hides
- **activity**: judge a boolean row-level rule on SQLite as the records API does
- **realtime**: cap presence streams at ten per user
- **pages**: show a signed-out visitor only the tables the records API opens to her
- **ai**: admit assignment roles on AI chat record changes as the records API does
- **pages**: draw no record from the trash on a server-rendered page
- **auth**: keep the built-in admin admin-equivalent when a custom role outranks it
- **pages**: publish in /feed.xml only what a signed-out reader may read
- **tables**: let a viewer a table names write by batch as she writes one record
- **tables**: reserve permanent delete and purge to admin-equivalent roles
- **pages**: offer a viewer no create or edit that a group grant alone would give her
- **pages**: the first-object redirect lands only on a row its visitor may read
- **pages**: field lists a page builds name only readable fields and offer inputs only on writable ones
- **pages**: record components over a table their visitor may not read carry nothing of it
- **realtime**: end a presence stream when the access it was opened on ends
- **realtime**: give a missing and a hidden record the same presence check
- **pages**: a data-bound sidebar section lists only what its visitor may read
- **forms**: choices read from a table offer each visitor only the rows its row-level rule shows them
- **tables**: judge signed-out access on a table's inherited and overridden rules
- **pages**: server-drawn lists and searches show only the rows and fields their visitor may read
- **pages**: give a data-table grid only the views, fields and permissions its reader may see
- **mcp**: refuse an update or delete on a table its caller may not read
- **tables**: answer a delete on a table its caller may not read as a missing record
- **tables**: refuse every write to a viewer admitted only by a group or an assignment
- **tables**: admit on every table door exactly the callers the records admit
- **tables**: list a table that declares no read permission to every caller its records serve
- **tables**: check table access before validating requests
- **realtime**: presence on a record page follows the record a component shows
- **tables**: refuse writes to stored records on a table the caller may not read
- **tables**: refuse writes to a field the caller may not read
- **activity**: show a non-admin only her own agent decisions and the actions she may read
- **tables**: answer a refused export with the missing table's 404
- **tables**: refuse an anonymous listing that includes deleted records
- **tables**: list the tables a viewer may read instead of refusing her
- **realtime**: presence on a record page follows the record
- **activity**: keep another user's email out of the activity entries a non-admin reads
- **activity**: let a viewer list the activity she may read
- **activity**: describe the activity API as it answers
- **tables**: answer a table's view list exactly as the table's records do
- **tables**: make a view without a grant inherit its table's read
- **realtime**: presence is served only on a page the caller may open
- **tables**: honour a view's grant when records are listed through ?view=
- **activity**: the activity feed shows a reader only what the records API would
- **tables**: admit a group's members to a view whose grant names the group
- **tables**: answer the table list and definition exactly as the table's records do
- **tables**: let a caller sort by every field they may read
- **tables**: guest comments no longer open a thread the table keeps to signed-in readers
- **tables**: reading one comment by id follows the thread's moderation rule
- **tables**: reserve a permanent batch delete to admins
- **tables**: check row-level rules on the trashed row when restoring
- **tables**: keep webhook configuration, delivery logs, retries and tests to admins
- **tables**: keep operations a table does not grant refused under a row-level rule
- **tables**: never report a write the records API would refuse in a table's permission map
- **tables**: answer 404 for the permissions of a table the caller may not read
- **tables**: honour a group's field read grant on every record read
- **tables**: name no field in the permissions map of a table its caller may not read
- **tables**: keep a shared view's malformed filters from naming hidden fields
- **tables**: leave unreadable fields out of the table permissions map
- **migrations**: apply a new single-select option on SQLite when the same edit adds or renames a field
- **tables**: boot tables whose field names are SQL keywords
- **tables**: leave unreadable fields out of a table definition
- **tables**: mask hidden fields out of a shared saved view
- **tables**: refuse a view id that clashes with a table or another table's view
- **tables**: mask the views a table read returns as the views list does
- **pages**: keep calendar days and daylight-saving hours in place on the calendar
- **pages**: place calendar date-times in the operator time zone
- **pages**: list only readable tables in the command palette
- **tables**: name only readable fields in a view definition
- **records**: refuse sum and avg over a field that is not a number
- **migrations**: accept SQL keywords such as all or order as view ids
- **theming**: draw a github-dark carriage-return token in the block's text tone
- **pages**: read a date-time in its field's own zone in drawers, and keep declared file names
- **records**: answer a field the table does not have as a field the caller may not read
- **automations**: refuse to cancel any run that already ended
- **pages**: name only readable fields in the command palette
- **pages**: label chart months by name and currency ticks in compact amounts
- **pages**: paint calendar chips, breadcrumbs, sort glyphs and tab labels in legible theme roles
- **theming**: draw every code-block token at 4.5:1 on its block
- **pages**: read date-times in the operator zone and files by name in grids and drawers
- **records**: answer a hidden or missing filter field alike and refuse a sort on a hidden field
- **automations**: a replay never gets past a filter or an approval, and only an admin replays with new data
- **pages**: a record drawer respects field permissions and refuses only required blanks
- **tables**: stamp a custom-named updated-by field on batch update
- **records**: refuse a filter that is not an and list, and isTrue on a non-boolean field
- **automations**: only an admin, the starter or a named approver can read, replay or cancel an automation run
- **tables**: show the API's message when a grid file upload is refused
- **pages**: save a record drawer whose multiple-attachments field holds files
- **records**: stamp a custom-named author field on every record a batch creates
- **automations**: answer 404 for the runs of an automation the config does not declare
- **pages**: draw a record drawer's values as the grid does, and edit each with its own control
- **server**: warn that email is disabled when an agent is granted email.send
- **ai**: answer 404 when deleting a conversation that is not there
- **api**: answer every 404 with one body
- **records**: create a record that carries only many-to-many links
- **records**: apply every live filter operator to the trash, and refuse a top-level or
- **forms**: draw a telephone, date-time or file picker for standalone phone, datetime and attachment fields
- **automations**: an approval declared as an action template also needs sign-in configured
- **pages**: the development clock decides the year a server-written short date leaves out
- **automations**: a refused digest sort key is reported on the sort key alone
- **config**: a rule broken inside the clearly intended shape is reported on its own
- **automations**: an approval nested in a loop or branch also needs sign-in configured
- **tables**: a notIn filter with a single value or a null in its list no longer inverts or empties
- **pages**: drawers, dialogs, forms and row actions name the parts they draw
- **pages**: a table written row by row draws its rows on whole pixels
- **pages**: the docs navigation folds into a bar across the column on a phone
- **auth**: refuse an account-deletion email template that carries no confirmation link
- **pages**: a short date of this year is written without its year
- **tables**: notIn filters views, the records API and the chat query tool
- **auth**: a caller demoted mid-request gets the admin plane's 404, not a 403
- **account**: erasure never removes the last admin; a scheduled erasure is deferred instead
- **tables**: recompute stored formulas once after an upgrade that computes them differently
- **forms**: refuse a form address that is neither a web page nor a path on this site
- **records**: link many-to-many values in a batch create
- **api**: answer every missing record or table with one 404 body
- **account**: refuse the last admin's scheduled deletion and sweep outstanding deletion links
- **tables**: join many-to-many lookup values with a comma and a space on SQLite
- **realtime**: a session that ends closes only its own connections
- **realtime**: close live subscriptions at once when a group or organisation membership changes
- **realtime**: end a live subscription with the session it was opened with
- **database**: retire idle pooled PostgreSQL connections before a server cuts them
- **tables**: backfill a formula on the development clock's day on SQLite
- **pages**: draw a sidebar entry badge on a whole pixel
- **pages**: name a drawer's close button in the page language
- **server**: let the development clock reach every server-side now
- **storage**: infer no MIME type from an extension that names an object member
- **pages**: draw no card image from an attached file that is not an image
- **forms**: honour the record-token escape in a form's success text and addresses
- **pages**: honour the record-token escape in event paths, row actions and confirm phrases
- **realtime**: close live subscriptions when an admin resets a password or updates an account
- **realtime**: judge a subscription filter on readable columns and withhold row-gated lookups
- **realtime**: announce every committed row change, and a large write as one resync
- **realtime**: close a live subscription when the subscriber's access changes
- **migrations**: a table renamed in place keeps one set of triggers, constraints and indexes
- **realtime**: refuse a subscription exactly as a missing table
- **pages**: give dialogs a named close button and form dialogs a Cancel
- **forms**: draw form controls at the input component's height
- **pages**: draw badges and table header rows on whole pixels
- **theming**: paint every page in the theme background colour
- **tables**: datetimes and times stored as typed on SQLite are rewritten once at startup
- **migrations**: repair formula columns an earlier version converted to text on PostgreSQL
- **pages**: an escaped record token no longer hides a component from a restricted role
- **admin**: hide the pairing sentence for a colour role that names no pair
- **admin**: print the record tokens in the gallery, kanban and list examples as written
- **account**: order same-instant export entries by id
- **config**: refuse a component: placement naming no template at boot
- **pages**: a backslash before a record token prints the token as written
- **realtime**: never show a row's hidden previous values when an update brings it into view
- **automations**: refuse a digest sort key written as a JSON path at config decode
- **forms**: hold a hidden link or account to the value the server fills in
- **comments**: count per-record assigned roles in a record's mention audience
- **realtime**: deliver each change only to subscribers whose row-level rule shows the row
- **tables**: formulas reach the rows already in a table, and writes return computed values
- **tables**: datetimes store their UTC instant and times read HH:MM:SS on SQLite
- **tables**: a table can link to itself many-to-many, and derived table names are checked
- **migrations**: a table renamed under its id is renamed, not rebuilt
- **records**: an id that cannot be a record key answers 404 on PostgreSQL
- **account**: erasure removes the person's email address from the audit log
- **auth**: a refused admin password reset no longer signs the user out
- **records**: empty values sort last in both directions on both engines
- **tables**: the table list answers in an app with no auth
- **ai**: MCP migration and schema-checksum tools read their stored tables
- **automations**: a ban-user step cannot ban the last admin
- **auth**: the admin role route answers like set-role, including 404 for an unknown account
- **config**: refuse a $ref that names no template, showing how to include a file instead
- **config**: a bare $ref places a component template instead of looking for a file
- **auth**: two simultaneous demotions cannot remove the last admin
- **tables**: enforce a number field's range and precision as a decimal's
- **auth**: a role write names exactly one role, spelled exactly
- **automations**: an assign-role step cannot demote the last admin
- **auth**: a default role must be one the app declares
- **auth**: a role update names a declared role and keeps the last admin
- **migrations**: keep a many-to-many link table's keys when a linked table is rebuilt
- **ai**: ground an agent on a table named with capitals, spaces or hyphens
- **tables**: judge the reserved auth\_ and system\_ prefixes on the stored name
- **ai**: name the tools of a table with a space so AI clients accept them
- **tables**: refuse two table names that are stored as the same table
- **tables**: store a blank date as no date, including one an automation writes
- **tables**: keep a formula's text literals as written, and start every formula PostgreSQL computes through the session
- **pages**: a board card shows the file of an attachment field as its cover or image
- **auth**: changing a user's role no longer hands the admin that user's session
- **ai**: answer chat record questions about tables named with a hyphen or a space
- **cli**: refuse an unknown field type in sovrium validate, naming the known types
- **tables**: give the number field the grid and min/max handling of a decimal
- **tables**: catalogue number as an alias of decimal
- **i18n**: built-in view labels, the clear control, the palette create dialog and automation forms follow the page language
- **tables**: sum number, rating and progress rollups, and read a date rollup as its day
- **tables**: compute formulas that read a date as text with the row trigger on PostgreSQL
- **automations**: log a failed bucket lookup before falling back
- **pages**: a card image draws only a safe address
- **pages**: an AI chat or search box placed in a breakpoint counts at boot
- **pages**: an editable drawer unlocks only once it shows the record
- **forms**: a create form's id names the form itself
- **pages**: a script in the first tab panel binds after load
- **migrations**: carry many-to-many link tables when a table is renamed under its id
- **tables**: refuse a unique constraint naming a field the table does not declare
- **tables**: refuse table names holding whitespace other than a plain space
- **migrations**: rebuild a table with a lookup without colliding on its constraint names
- **tables**: serve records of tables named with capitals, spaces or hyphens
- **automations**: an object with keys is a value, not empty
- **pages**: one rule decides what is empty in visibility and collection pages
- **tables**: a view filter judges an empty value as the records API does, on both databases
- **migrations**: quote table names in lookup views
- **database**: start behind a connection pooler that refuses the JIT setting
- **tables**: a composite foreign key must name a table and fields that exist
- **migrations**: `migrate --dry-run`, `--check` and `--watch` recognise a table renamed under its id
- **pages**: a card click on a board, calendar or gallery only opens a page on this site, and a gallery card can open a record drawer
- **migrations**: refuse a table rebuild that would copy none of a populated table's columns
- **tables**: read a date as its day wherever a raw row is handed on, on PostgreSQL
- **database**: compare view trigger functions, and preview view rebuilds an upgrade performs
- **database**: recreate a volatile formula trigger on a table that already has it
- **server**: refuse to start on an invalid rate-limit window
- **security**: count an IPv6 client by its /64 in every rate limit
- **security**: count MCP and credentialed page requests against the per-address ceiling
- **migrations**: making a field required with a default fills existing empty rows on SQLite
- **migrations**: quote table names in every migration statement, and rename a table only under an id its author wrote
- **tables**: a group grant opens a table with a row-level rule as a role grant does
- **tables**: refuse two tables that look each other up, naming the lookups
- **auth**: draw the social sign-in skeleton as a waiting POST form
- **ai**: draw the chat composer as a POST form
- **auth**: never send an invitation's token and password in the address
- **pages**: never send a guest comment in the page address
- **database**: rebuild lookup views an upgrade writes differently
- **security**: let every in-memory rate limiter forget idle keys
- **security**: cap API requests per address ahead of every session lookup
- **tables**: copy nothing from a trashed record through a link to one record
- **tables**: answer null for an aggregate over no values
- **tables**: read a date field as its day on PostgreSQL
- **pages**: a button that submits a form by selector waits for the form's script like its own submit
- **mcp**: judge a link target with the caller's groups on an MCP write
- **forms**: a hidden relationship field is held to the rows it would offer
- **forms**: a form submission can only link a row the form offers
- **tables**: an upsert keeps the link its matched row already holds
- **pages**: never send a form's values in the address when it is submitted before the page's script runs
- **automations**: refuse an undecided approval timeout inside a branch or a loop
- **tables**: refuse an aggregate naming a field the table does not have
- **tables**: skip trashed records in a lookup through many, and never group or filter on a hidden one
- **tables**: a link to a row the writer cannot read is answered as a link to a missing row
- **pages**: a component template keeps the test id its author gives it
- **pages**: a page keeps out of the page cache when a template or breakpoint makes it depend on the request
- **comments**: the mention picker finds readers however many others sort first
- **comments**: a single comment and an edited comment carry their resolved mentions
- **comments**: a comment thread answers to its record's row-level read rule
- **tables**: hide unreadable rows behind reverse lookups and in the trash
- **api**: cap a comment at 50 mentions
- **automations**: refuse an approval timeout that decides nothing
- **pages**: name a sidebar with groups on its navigation
- **automations**: the depth limit still stops a loop through a field a write changes without naming it
- **automations**: the depth limit refuses only a write that would start a run
- **pages**: a phone's calendar switch offers the agenda in the month's place
- **admin**: every run status reads in the operator's language as a badge
- **automations**: a run a filter stopped reads Skipped, and its filter step Filtered out
- **tables**: a hidden lookup value no longer steers a filter, a sort or an aggregate
- **tables**: a CSV export keeps a column whose first row leaves it out
- **tables**: a many-to-many lookup carries only the linked records its reader may read
- **automations**: only an admin with write authority resolves an approval request
- **automations**: a record automation no longer re-fires on a number its own write did not change
- **tables**: judge a lookup before a field selection or permission drops its key
- **i18n**: an interface-text override written for one language no longer replaces the engine's words in another
- **pages**: name the phone calendar's agenda in its view switch
- **forms**: draw an attachment field's label at the size of every other label
- **tables**: signed-in callers keep their own records budget, and rate-limited widgets offer a retry
- **tables**: leave out a lookup through a link the reader may not read
- **automations**: stop a resumed run before any step when its starter was banned
- **automations**: a copied or moved file keeps its bucket, and a refused speech upload is not retried
- **automations**: a record list output reads as its value in branches, filters and code steps
- **pages**: a board card binds its drawer record only to its own table
- **pages**: an editable record drawer picks a linked record by name instead of showing its id
- **pages**: a sign-out form shows only its button, and a dialog with an opener elsewhere starts closed
- **pages**: a form inside a tab panel keeps its validation, background submit and recorder
- **forms**: an embedded form keeps its field defaults and resolves now and user tokens in its prefill
- **forms**: an in-place create form honours its inline prefill and stores an empty link as empty
- **pages**: translate list empty messages and overlay titles
- **tables**: an upsert answers to the table's row-level rules
- **forms**: style the recorder buttons and size an embedded form title by its heading level
- **forms**: a recorded, dropped or picked file satisfies a required attachment
- **ai**: name a recording after its audio type when sending it to a speech engine
- **automations**: a batch update or upsert writes a many-to-many field
- **automations**: an older approval request can no longer be claimed through a new account
- **tables**: anonymous creates and comments no longer share a form's rate limit
- **tables**: a signed-out visitor's record is authored by the system
- **tables**: a record never names a linked record its reader may not read
- **automations**: an automation can write a many-to-many field
- **automations**: a run whose starter is banned stops acting as them
- **automations**: a hand-started run reads records as the person who started it
- **tables**: check a record write against the row it will actually leave
- **automations**: rows a hand-started run writes carry the person who started it
- **automations**: a run started by hand resumes as that person after an approval
- **automations**: a run stopped by a rejected approval can be read again
- **server**: serve a request that sends no Host header
- **ai**: leave paused automations out of the MCP tool list
- **automations**: an approver named by email is the account that held it when the request was made
- **tables**: let create: all accept records from visitors who are not signed in
- **tables**: hide linked records a reader may not read
- **automations**: a run someone starts by hand writes as that person
- **tables**: check a row-level write rule against the row as it would be written
- **cli**: fail cleanly when sovrium update cannot replace the binary
- **docker**: mark the official image so sovrium update recognises it
- **cli**: detect Homebrew installs from the binary path, not HOMEBREW_PREFIX
- **mcp**: do not list a manual automation switched off in config
- **server**: confine the retired-host redirect's host before printing it
- **server**: refuse a Host that lists several hosts with 400
- **pages**: open an edit form with the record's many-to-many links
- **pages**: name the language switcher once, and give it the attributes in its props
- **pages**: name a form embedded by reference as a form
- **mcp**: list a manual automation to a role exactly when that role may run it
- **mcp**: a caller with no identity is denied by every row-level rule
- **server**: trust X-Forwarded-Host for the retired-host redirect only behind a declared proxy
- **auth**: build the emailed invitation link from this instance's address
- **server**: refuse a request whose Host is not a host name with 400
- **docs**: say which requests trust a forwarding header, and what an unset BASE_URL advertises behind a proxy
- **server**: never print a Host header that is not a host name
- **mcp**: write tools apply every value rule and lock the records API applies
- **api**: a record's history answers to the record's read rules
- **pages**: an $app value never turns text content into markup
- **server**: believe forwarded host and scheme only behind a declared proxy
- **mcp**: write tools answer failures and malformed values as the records API does
- **mcp**: write tools apply the table's row-level rules
- **forms**: save a record's edit form through the same checks and effects as the API
- **pages**: print `$app` values as text inside an HTML template
- **pages**: keep a cached page's sharing image on the host each visitor asked for
- **tables**: fill a `$currentUser` default on the rows an upsert creates
- **pages**: print a date's weekday in list metadata and on gallery cards
- **pages**: a card qr-code's size and error-correction level are validated as a page qr-code's are
- **automations**: a missing key stays missing when it shares a name with a built-in or inherited member
- **forms**: mark a refused field invalid and name it by its label
- **pages**: read a `./` favicon from the root of public/ on nested pages
- **automations**: templates inside a path branch resolve as they do at the top level
- **pages**: a card qr-code honours its size, error-correction level and class
- **cli**: a bare init writes the same public/README.md a template ships
- **pages**: make a navigating gallery card a link and show attachment covers
- **design**: keep a page styled when one class list holds a stray quote
- **api**: answer a record history addressed by its table name
- **api**: read `true` and `false` as booleans in a checkbox filter shorthand
- **tables**: stamp a datetime whose default is `now` with the write time
- **cli**: seed attachment files into the bucket their field declares
- **mcp**: keep a whitelisted record's fields to the fields the whitelist names
- **forms**: keep untouched fields when an edit form is saved with its button
- **pages**: apply a public row rule to anonymous readers of a collection page
- **auth**: a custom role below level 80 is no longer treated as admin
- **pages**: the collections manual says who reads a gated article's Markdown
- **pages**: the data-binding manual states what emptiness and a section's limit mean
- **pages**: a section's pager counts no more rows than its limit
- **tables**: an empty list is empty to every filter, and emptiness reads any column type
- **tables**: a signed-in default fills a field left empty, in a batch create too
- **server**: the page-search index is replaced whole, and a shadowed public copy is reported
- **pages**: an article's own access fails closed, and its Markdown answers the readers its page answers
- **auth**: a built-in role listed for its landing never becomes the app's top role
- **tables**: a lookup can read another lookup
- **pages**: an empty list shows its empty state and a user field can default to the signed-in account
- **pages**: an article can be gated from its front matter, the docs layout names its parts, and a title match comes first
- **automations**: a chained run is finished before the server stops, and a cycle between two automations is refused at boot
- **pages**: a section bound to a table honours its limit anywhere on the page
- **pages**: a calendar opens a drawer on click, reads on a phone and refuses a colour field that is a multi-select
- **automations**: a form submission starts its automations with the stored row
- **tables**: a summary row works on a grid bound to a view
- **pages**: a drawer shows files, edits with the form's controls, opens other drawers and names itself in the address
- **api**: a filter with a malformed relative date is refused instead of forwarded
- **automations**: a status change that leaves its own trigger condition is accepted at boot
- **server**: the page-search index is written beside the database, not into the app folder
- **pages**: dragging an all-day event keeps its start day east of UTC
- **pages**: a form in an overlay the viewer cannot open reads no choices
- **pages**: cards draw the QR code of their record
- **pages**: an aggregated chart takes one series to name and colour it
- **tables**: a lookup through a link to the same table works
- **automations**: a record written by an automation starts the automations of its table, and create returns its id
- **pages**: a drawer title can name the record it opens
- **pages**: a calendar range that ends on a date shows its last day
- **pages**: related lists and list items show names and money as the grid does
- **pages**: cards draw badges, avatars and images of their record
- **pages**: every component names its type, including code blocks, QR codes and static widgets
- **pages**: an overlay opened by a hidden button stays hidden with it
- **forms**: an empty email, link or phone answer is stored as no value

### Performance Improvements

- **automations**: a hand-started batch checks its caller once
- **comments**: the mention picker loads readers' grants one page at a time
- **tables**: look up the reader's email only when a rule names it
- **activity**: judge the activity feed's read rules in the database
- **activity**: judge the activity feed's records a few at a time
- **tables**: keep the SQLite search index by key on every write
- **tables**: partition a grouped record list in one pass
- **auth**: skip the session lookup for a request that carries no credential
- **database**: turn PostgreSQL JIT compilation off on every connection

## [0.29.1](https://github.com/sovrium/sovrium/compare/v0.29.0...v0.29.1) (2026-09-27)

### Bug Fixes

- **cli**: detect the compiled binary on Windows so migrations and assets resolve from the embedded payload

## [0.29.0](https://github.com/sovrium/sovrium/compare/v0.28.0...v0.29.0) (2026-09-27)

### BREAKING CHANGES

- **env**: require env variables declared without `required`
- **buckets**: rename the default bucket to system and list record-linked files there
- **agents**: add the built-in System Agent and rename the default agent to system

### Features

- **cli**: read this binary's release notes with sovrium changelog
- **pages**: search can cover the pages a signed-in reader may open
- **automations**: list pending approvals so a page can resolve them
- **pages**: the sidebar can fold into a drawer behind a menu button on narrow screens
- **pages**: charts keep a select field's option order and colours, and a donut legend names its slices
- **pages**: bind a table component to one of the table's views
- **tables**: let a public view serve its named columns to visitors without an account
- **design**: choose the app's density step, per zone, and apply it to every page
- **pages**: load a grid page by page under one scroll
- **pages**: let a grid column name the field shown for a linked record
- **server**: warn at boot when open sign-up gives new accounts access to tables
- **automations**: default run timeout, kept steps on timeout, a finaliser for crashed runs, and a stuck-run sweep
- **pages**: open a navigate action or a url cell in a new tab
- **admin**: translate the automations page
- **email**: name the app in every subject, sender and greeting; list items and one-decimal sizes
- **app**: the Built with Sovrium badge can sit in a footer line instead of floating over content
- **cli**: seed accounts, user fields, same-table links, authorship and a pinned today
- **forms**: allow links and emphasis in help text and descriptions
- **admin**: weekly operational summary email
- **pages**: a record drawer lists the records related to the one it opened
- **forms**: read a field's choices from a table without a read permission
- **pages**: kanban cards print related records by name, relative dates in the reader's language, a currency footer format, and columns can start folded
- **pages**: let a breadcrumb keep a segment as text when it has no page
- **admin**: open a run on its own page with each step's logs
- **admin**: mark automatic pauses in the automations table
- **automations**: recover interrupted runs, roll up repeated failures, and pause after consecutive failures
- **pages**: let a list repeat inside a list
- **cli**: write each listed record's page and list it in the static sitemap
- **admin**: include each step's logs in the run detail read
- **cli**: refuse to drop a populated table unless migrate runs with --allow-destructive
- **forms**: show and require fields live as the visitor answers
- **admin**: notification preferences on the profile page
- **automations**: make failure alerts actionable and configurable
- **pages**: add a switch control to endpoint-bound forms
- **pages**: list a page's other languages as og:locale:alternate
- **cli**: serve Sovrium's agent skills as MCP prompts
- **cli**: write each article's Markdown twin in sovrium build
- **cli**: add sovrium skills to write agent skills into a project
- **pages**: validate the content-directory structured-data toggle
- **server**: add an operator timezone for every scheduled and displayed time
- **pages**: announce the RSS feed and Markdown twins in the page head
- **pages**: list public collection records in the sitemap
- **library**: add the settings form, guide-with-contents and side-panel form blocks
- **automations**: page through APIs that continue after the last item
- **library**: add the confirmation toast block
- **cli**: install individual API operations from the library
- **library**: add twelve automation recipes
- **library**: add data-bound blocks that read the operator's own tables
- **library**: add application interface blocks
- **library**: add marketing section and page element blocks
- **library**: give the Qonto connection its API root and transaction operations
- **library**: add eighteen ready-made connections
- **library**: add the Slack connection and a new-record-to-Slack recipe
- **library**: add a shared block kit and rebuild the centered hero on it
- **library**: let an entry declare the tables it reads
- **connections**: exchange a stored credential for a short-lived token
- **connections**: exchange and renew Meta long-lived tokens
- **connections**: report reconnect-needed before a non-renewable token lapses
- **ai**: add push-to-talk voice input to the chat component
- **forms**: record audio in the browser on attachment fields
- **automations**: verify Stripe, Slack, Svix and base64 webhook signatures
- **automations**: encode an http action's query object value by value
- **automations**: keep only new items between polling runs with state filterNew
- **automations**: answer the Meta webhook subscription handshake
- **connections**: default the OAuth2 redirect URI and resolve known provider endpoints
- **connections**: keep OAuth2 token response fields and read them as the API root
- **connections**: obtain OAuth2 tokens with the client credentials grant
- **automations**: call a declared connection operation from an automation step
- **cli**: add sovrium library to browse and install ready-made blocks, connections and recipes

### Bug Fixes

- **cli**: print the whole document when changelog, docs or design-system output is piped
- **pages**: keep a navigation menu's authored content after the page loads
- **pages**: render a navigation menu's test id once after hydration
- **pages**: a closing record drawer is named once, not twice, while it animates out
- **pages**: a filter bar narrows a table's own filter instead of replacing it
- **forms**: a user picker masks the address of an account with no name
- **forms**: an empty optional barcode with a format is stored empty
- **tables**: name the refused column of a single-column unique violation on SQLite
- **cli**: stop sovrium update from hanging on a stalled download
- **pages**: every data component on a page follows its filter bar
- **pages**: charts and timelines grouped by a person or a linked record show the name
- **pages**: toggles, scroll areas, navigation menus and menubars become interactive on their own
- **pages**: the record drawer names its type
- **pages**: a read-only drawer shows chips and currency as the grid does
- **pages**: a dialog wrapping a form shows one title
- **forms**: a status column is a select and a user column offers accounts by name
- **forms**: an empty optional answer is stored empty and a refused submission says which field
- **pages**: a page whose children include plain text renders again
- **tables**: formula columns are listed by the SQLite catalog read as on PostgreSQL
- **tables**: bound the account ids one user-label read binds
- **pages**: a dialog embedding a form the visitor may not use hides the page like a bare form
- **ai**: chat failure and not-configured notices follow the page language
- **buckets**: audit entries for browsing and uploading name the bucket touched
- **pages**: user fields show the account's name wherever a value is shown as text
- **pages**: props.className reaches every data component's own element
- **pages**: every component names its type on the element it renders, including islands
- **pages**: a $currentUser filter is resolved for every data component wherever it sits on the page
- **pages**: a referenced form renders its fields inside any dialog or container
- **tables**: adding a column after a formula column no longer fails the migration
- **pages**: the session page search drops any result that is not a same-origin path
- **pages**: search answers vary on the session cookie
- **pages**: page search leaves out a page whose embedded form the reader may not use
- **pages**: the command palette no longer returns pages the caller may not open
- **forms**: show a keyboard focus ring on hosted-form rating ranks
- **automations**: resolve an approval once and bound the approvals list
- **automations**: only a named approver can resolve an approval request
- **forms**: render currency, percentage and rating columns as typed inputs and draw section headings on hosted forms
- **pages**: a search-mode list no longer serialises columns the visitor may not read
- **pages**: collection pages and their prev/next links print only what the visitor may read
- **pages**: a table whose read is "authenticated" is shown only to signed-in visitors
- **pages**: a folded sidebar stays reachable without JavaScript
- **pages**: a page bound to one record answers 404 and prints nothing the visitor may not read
- **pages**: a single-record form carries only the fields its visitor may read
- **pages**: a form that inherits its page's record shows only what the visitor may read
- **pages**: an edit form on a page bound to one record opens with that record's values
- **pages**: the language switcher opens a styled menu and no longer prints its fallback language
- **pages**: previous and next links walk the sidebar's order across sections
- **pages**: the prose markdown layout is styled like the docs layout, and callouts carry their declared type
- **pages**: a series chart's currency axis prints the currency its series share
- **pages**: charts sort category names as displayed, and pies rank slices largest first by default
- **pages**: the timeline's Today marker no longer covers the first bar's label
- **pages**: calendar controls read Today, Month, Week, Day in the page's language
- **pages**: KPI currency and compact values follow the page's language and the field's precision
- **tables**: sort group headers in the page's language and read each group's first row in one pass
- **pages**: keep a nested grid bound to a view readable through the view's own grant
- **tables**: name relationship groups by the related record's display field, not its id
- **design**: a declared dark palette follows the visitor's system scheme by default
- **pages**: keep a load-more grid's rows apart from a numbered grid's in the shared cache
- **tables**: keep the page-language currency symbol in place when a negative format is declared
- **pages**: hide data grids over tables the visitor cannot read, wherever the grid sits
- **api**: the health endpoint tells anonymous callers only that the server is up
- **pages**: key system-bound reads on the whole binding now that islands share a cache
- **api**: the API reference is titled and versioned after the app and drops the vendor's outbound controls
- **api**: records no longer carry an empty deleted_at field
- **pages**: share one query cache between the islands on a page
- **tables**: revalidate record and admin reads with ETag instead of resending them
- **tables**: hide create, import and add-row from visitors who cannot create records, wherever the grid sits
- **tables**: group thousands in whole-number currency amounts and follow the page language
- **pages**: refuse a grid page size above what the records API serves
- **mcp**: tool calls check table and field permissions against the account's real role
- **tables**: resolve relationship labels only from fields the reader may see
- **pages**: filter a hand-written command palette page list by page access
- **server**: the boot banner finds the admin account the environment just created when custom roles are declared
- **mcp**: read tools stay marked read-only whatever the table's annotation override
- **pages**: the command palette offers only the pages the visitor may open
- **pages**: the RSS feed is built only from a page anyone may open
- **mcp**: a tool call cannot create, change or delete a record its caller's role may not touch over the API
- **admin**: answer unknown pages in the account's language, and let any host save the console's languages
- **pages**: format every date in the page's language
- **pages**: visibility gates also reach responsive children and keep tabs aligned
- **design**: give every unchecked control a visible outline
- **auth**: escape names and links in every email, and sanitise names on every write path
- **admin**: keep the weekly summary running past an unreadable snapshot, and summarise error lines
- **pages**: check every navigation address before following it
- **forms**: keep a public choice list away from sensitive or hidden columns reached through computed fields
- **pages**: the llms.txt exports leave out pages that require signing in
- **pages**: a magic-link sign-in form asks for an email only
- **pages**: content limited to a role or to signed-in visitors is left out of the page instead of hidden by style
- **cli**: describe in the migration plan how a table becomes or stops being view-backed
- **cli**: refuse a seed account role the app does not define before creating any account
- **design**: a plain border uses the theme's border colour instead of the text colour
- **pages**: keep two kanban boards on one page from pointing their fold toggles at each other
- **pages**: re-read a drawer's related records on every open
- **pages**: hide a drawer's related sections from signed-out visitors who may not read them
- **api**: refuse a malformed signed-URL token cleanly
- **cli**: seed upsert keeps created_at on update and fills created-by fields
- **pages**: keep typing in a form field while its interactive version loads
- **admin**: keep the run breadcrumb's middle segment as text
- **migrations**: never refuse or report a drop of the SQLite search index
- **cli**: ship the scripts a built site loads and leave dev reload out
- **pages**: render a form field's description as help text
- **email**: head every email with the app's own name
- **pages**: render number, date, currency, percentage, rating and user fields of a table-bound form as their own controls
- **ai**: complete Mistral calls — name the extraction schema and accept a null tool-call list
- **migrations**: never drop the base or junction tables behind config tables
- **pages**: keep auto-saving forms and system grids working with drawer record binding
- **pages**: make drawer forms wait for, bind to and protect the right record
- keep pager summary and comment sort text whole on small screens and short controls
- **forms**: translate the closed form page and honour the chosen language
- **tables**: build the command palette index on the table behind a lookup view
- **forms**: let visitors without an account submit into tables that record who created a row
- **pages**: run forms and islands placed in drawers, popovers and scroll areas
- **forms**: serve hosted form pages in the app's language and text direction
- **tables**: give compact selects a proportionate chevron and keep the pager label on one line
- **pages**: keep restricted Markdown twins out of shared caches
- **pages**: answer 404 for a soft-deleted record page
- **pages**: list only readable, live records in the sitemap and cache it
- **automations**: declare every run-detail field the API returns
- **cli**: refuse to write agent skills through a symlink
- **forms**: keep a select's options readable while its placeholder is chosen
- **forms**: keep the select chevron clear of the value on right-to-left pages
- **pages**: submit forms rendered inside a dialog through their action
- **forms**: draw native selects with the same chrome as text inputs
- **cli**: explain when the data directory cannot hold the encryption key
- **automations**: keep what a code action logs in its run history
- **pages**: read the chat component's options from where the docs say to write them
- **automations**: retry only transient failures and honour Retry-After
- **cli**: locate every validate --json finding by its path
- **pages**: send Vary: Accept on content-negotiated article URLs
- **pages**: mark the Markdown of a noindex page with X-Robots-Tag
- **cli**: drop the SOVRIUM_GENERATE_MANIFEST build variable
- **pages**: write a sitemap lastmod only when the date is known
- **pages**: omit hreflang alternates when no absolute origin is known
- **pages**: stop disallowing noindex pages in robots.txt
- **pages**: lazy-load images by default and fetch the hero first
- **pages**: refuse AVIF sharing images in openGraph and twitter
- **tables**: record the audit trail for writes made by the system actor
- **ai**: refuse a speech timeout too long for a timer, and log speech engine failures
- **ai**: rate-limit anonymous AI requests on apps without authentication
- **ai**: bound transcription requests by the speech timeout and answer 504 or 502 on engine failure
- **auth**: refuse a session presented from another client on pages too
- **buckets**: refuse attachment references to files outside the field's bucket or the writer's reach
- **pages**: read page records over loopback and 404 a declared home page that cannot render
- **pages**: settle a gallery whose records the visitor may not read
- **pages**: keep calendar event text legible in the light palette
- **pages**: draw a dropdown label trigger as tall as the buttons beside it
- **pages**: align data table columns as declared
- **pages**: format list item metadata as each entry declares
- **pages**: format KPI numbers with their declared digits and the page's language
- **pages**: keep drawers closed until opened
- **pages**: pre-fill record forms and derive breadcrumbs wherever they are placed
- **pages**: build the table of contents from headings inside reusable components
- **pages**: show a toast when a toast button is clicked
- **pages**: format data table cells and toolbar captions in the page's language
- **pages**: mount data-bound lists placed through a reusable component
- **automations**: refuse automations that name a table the app does not declare
- **admin**: translate the connections directory and let its status chips hug their label
- **admin**: label and flag connections whose token needs a new authorization
- **cli**: list the speech-to-text variables in the generated .env.example
- **ai**: refuse a cloud speech provider configured without an API key
- **connections**: send Basic credentials with an empty username when a password is set

### Performance Improvements

- **automations**: refuse oversized recordings before downloading them

## [0.28.0](https://github.com/sovrium/sovrium/compare/v0.27.1...v0.28.0) (2026-09-23)

### Features

- **ai**: add speech-to-text transcription action and provider

## [0.27.1](https://github.com/sovrium/sovrium/compare/v0.27.0...v0.27.1) (2026-09-23)

### Bug Fixes

- **build**: write generated import paths with forward slashes on every platform

## [0.27.0](https://github.com/sovrium/sovrium/compare/v0.26.0...v0.27.0) (2026-09-23)

### Features

- **cli**: add sovrium docs --export for documentation sites

### Bug Fixes

- **config**: report excess properties without a regular expression that backtracks on long keys
- **pages**: keep what is typed into a form inside a tab panel
- **build**: build the binary from the committed manual payload when the story corpus is absent

## [0.26.0](https://github.com/sovrium/sovrium/compare/v0.25.0...v0.26.0) (2026-09-23)

### Features

- **cli**: resolve an operator-console page name to the route it serves
- **desktop**: ship Sovrium as a desktop app for macOS, Windows and Linux
- **mcp**: let a local AI edit the config file over stdio
- **cli**: ship the platform manual inside the binary as `sovrium docs`
- **cli**: add `sovrium mcp`, serving the configuration tools over stdio
- **mcp**: expose the configuration to an AI client as four read-only tools
- **cli**: keep a history of every config the server accepted
- **cli**: fork a published config into a new project
- **cli**: let init put the new project under version control
- **cli**: point out field ids that are really just positions
- **cli**: stop the server when its stdin closes, on request
- **cli**: let a managed install decline to update itself
- **cli**: let a supervising process say where the project lives
- **cli**: show a refused save on the page it was made from
- **cli**: add sovrium validate --json
- **cli**: publish a machine-readable status file beside the lock file

### Bug Fixes

- **pages**: a session-bound avatar picture accepts only an http(s) or same-origin address
- **cli**: render the manual from the standalone binary, not only from the source tree
- **admin**: serve the option list for every component type
- **automations**: keep redacting a secret the operator supplied
- **cli**: refuse a reload whose pre-flight cannot reach the database
- **config**: decide every redirect hop, not just the address you gave
- **config**: report the shape of a rejected config value, not the value
- **pages**: serve llms.txt and llms-full.txt per locale instead of every locale at once
- **mcp**: stop hiding a table whose name merely starts with "config"
- **cli**: let `--project` name the project for the `$ref` jail as well
- **config**: stop masking an environment variable name as if it were a secret
- **cli**: stop a failed reload from leaving the server down and saying otherwise
- **cli**: keep watching a config file that is replaced rather than rewritten
- **migrations**: report the refusal a dry-run plan was discarding
- **pages**: keep internal data-source markers off rendered elements

## [0.25.0](https://github.com/sovrium/sovrium/compare/v0.24.0...v0.25.0) (2026-09-22)

### BREAKING CHANGES

- **pages**: refuse a KPI threshold colour the card cannot draw
- **admin-api**: list design-system share links in the standard { items, total } envelope
- **telemetry**: arm metric export only from its own endpoint variable
- **types**: resolve the bare sovrium specifier to src/index.ts; delete packages/

### Features

- **pages**: a form submit can name its visual weight
- **pages**: a form submit can name its weight, and a success can reload the page
- **auth**: remember a person's interface language on their account
- **pages**: an endpoint form can arrive prefilled
- **admin**: name both ends of an access relationship, count what a principal reaches, and narrow the graph to one subject
- **admin**: serve Sovrium's brand mark from the engine
- **admin**: record every boot that changed the configuration, and serve the ledger
- **pages**: draw a toggle menu item with its switch on the right
- **pages**: let a menu item be a toggle
- **design-system**: render a component at a chosen viewport width inside its own frame
- **assets**: serve the embedded design-system sample media
- **admin**: add the organisation access-graph read
- **admin**: resolve every team membership in a single query
- **pages**: a drawer child can render once per element of a record's array
- **admin**: an app can declare the decisions behind its configuration
- **sidebar**: a navigation group can carry no category label
- **pages**: render a component only where a declared capability can actually run
- **ai-chat**: prompt suggestions under the composer
- **admin**: serve the attention aggregate for the console's landing page
- **pages**: let a sidebar parent entry be a toggle rather than a link
- **pages**: expose the running engine version to page templates
- **design**: let a code block declare a dark theme beside its light one
- **tables**: let a row action declare its button variant
- **pages**: let a tab set fill its container so a grid inside it owns the scroll
- **pages**: let a sidebar collapse to an icon rail below a breakpoint
- **tables**: let a data grid fill its container and scroll inside it
- **pages**: a kanban board groups its cards into swimlanes
- **design-system**: let a specimen document its open state
- **pages**: let a kanban board group its cards into swimlanes
- **design-system**: draw breadcrumb, command palette, form and AI chat in the UI kit
- **design-system**: give each component type its own state strip
- **design-system**: describe component states per type, and say what each applies to
- **pages**: show a value from an action's own response in its status message
- **admin-api**: say what is in each design layer, not only how much
- **admin-api**: publish a sample value and a read-only flag per field type
- **admin**: count the two design-system catalogues in the navigation
- **pages**: rule a timeline's time axis at its declared zoom
- **admin**: document the console's own reusable templates
- **tables**: publish a sample value and a read-only flag per field type
- **pages**: honour the item cap declared on a data-bound list
- **admin-api**: give the design catalogue's fixture rows real types and an empty state
- **admin-api**: let a component-type read cap how many routes it returns
- **pages**: search another table and link the row you find
- **pages**: let an app chrome name the caller it is serving
- **admin-api**: let a caller cap a component type's route list and learn the remainder
- **pages**: lay a gallery on one walkable track
- **pages**: declare a step rail over content that is not a form
- **pages**: add a verification-code input type
- **admin-api**: publish a component type's purpose on its detail record too
- **admin-api**: publish the per-category component-type counts keyed by category
- **admin-api**: say what each design-system layer holds, not only how much
- **admin-api**: say what each design layer holds, and count restyled types
- **pages**: add a record picker, a step rail, a carousel and a one-time-code input
- **cli**: open the startup banner with the app's name, version and description
- **pages**: page a data-bound list and offer a Load More control
- **timeline**: draw the today marker and the dependency connectors
- **tables**: searchable record picker on forms, with inline create and a link cap
- **pages**: add filter-bar, rich-text-editor, code-editor and date-range-picker
- **pages**: add avatar, description-list, kbd, input-group and preview component types
- **design-system**: say what each component type is for, and group its options
- **pages**: a third sidebar level, shown only inside its own section
- **tables**: add records from a trailing row at the bottom of the grid
- **tables**: fill a span of cells from the cursor, and announce an editable grid as one
- **tables**: move a cell cursor around the data grid with the keyboard
- **tables**: page through a record picker's candidates
- **design**: let component styling reach a select's inner parts, and keep its focus ring
- **design-system**: serve a type's full option surface, category counts and a coverage tri-state
- **design-system**: read every option a component type accepts, at any depth
- **email**: write undeliverable messages to the development journal
- **cli**: print the admin console address and warn only about features the config uses
- **admin**: per-mount label overrides for the embedded admin console
- **admin**: publish which matrix row exhibits a component type's states
- **admin**: publish a component type's variant matrix as flat cells
- **pages**: resolve a field specimen's subject from the row it sits in
- **admin**: narrow the declared guidance to one subject
- **pages**: resolve $app.basePath to the base a page is served at
- **admin**: lift a type-scale step's size and leading onto the token row
- **pages**: expand a system row template nested inside another
- **pages**: draw an app's own components[] template as a specimen
- **pages**: paint a token swatch from the live custom property
- **pages**: tell an unusable query value apart from an omitted one
- **admin**: document a catalogued type the catalogue will not draw
- **pages**: page.params, a route segment constrained to a supplied set
- **pages**: visibility.query, the URL-state gate
- **admin**: publish the four reads the Developers console pages compose from
- **pages**: compose a code block from a system endpoint's rows
- **pages**: draw a specimen in the axis its row names
- **pages**: resolve a page-level system record on the render path
- **pages**: a tracked sidebar keeps telling the reader where they are
- **pages**: sidebar rows carry attributes display copy cannot move
- **pages**: a sidebar entry expands into authored or fetched sub-entries
- **pages**: render the browser's own control for select.native
- **pages**: sidebar groups subdivide one landmark into headed sections
- **admin**: report whether a declared env default is withheld or released
- **pages**: a $record reference reaches every string leaf, and resolves per row
- **pages**: resolve a form field's select options from a source
- **pages**: let a mounted page gate on the caller's powers
- **pages**: let a config select publish on a shared-filter channel
- **pages**: clone an arbitrary row template over a system read endpoint
- **pages**: mark which item of a set is the current one
- **pages**: alternate a page body on what the host app declares
- **pages**: reserve a data-table action column to a caller capability
- **pages**: resolve a choice control's options from a system endpoint
- **pages**: bind a grid to the table the URL names, and derive its columns
- **pages**: substitute a route segment wherever a page names one
- **pages**: gate a component on the caller's powers, excluding it when unmet
- **pages**: resolve a page's relative window into its five references
- **components**: render easing curves and catalogue-subject specimens
- **admin-console**: read the running design system over five admin endpoints
- **pages**: withhold a page whose host lacks the capability it requires
- **pages**: name, mark and badge a sidebar's navigation groups
- **pages**: give a derived breadcrumb a root crumb and a mount base
- **pages**: let a page print the facts of the app serving it
- **pages**: let a page author its own command palette
- **components**: render design-scope, token-swatch, contrast-badge and specimen
- **pages**: let a page require capabilities of the app serving it
- **pages**: mark the current sidebar entry and badge it
- **pages**: give a derived breadcrumb a root crumb
- **pages**: let a page author place the command palette
- **admin-console**: component-type, provenance and flat-token endpoints
- **admin-console**: component-type, provenance and flat-token use-cases
- **pages**: declarative navigation groups inside a sidebar
- **pages**: answer a bare collection path with its first object
- **components**: design-scope, token-swatch, contrast-badge and specimen
- **pages**: open URL query parameters as declared page inputs
- **pages**: derive a breadcrumb trail from the request path
- **admin-console**: component-type and provenance API schemas
- **pages**: bind a route segment into a component's data source
- **pages**: route-param binding, sidebar groups, first-object redirect, query props and derived breadcrumbs
- **design**: resolve design.components through parts, variants and states
- **design**: apply the non-overridable floor after operator classes
- **design**: accept oklch() colour values
- **design**: design.components styles engine types
- **design**: emit density tokens from design.density
- **design**: density schema
- **design**: validate className lists at decode time
- **api**: hoist named Effect schemas into the OpenAPI components map
- **database**: record applied migrations by name instead of timestamp
- **telemetry**: name transactions by their route template
- **telemetry**: report per-request spans and an honest status with each transaction
- **telemetry**: warn at startup when a telemetry endpoint is not accepting data

### Bug Fixes

- **pages**: stop a kanban board discarding a keyboard move confirmed quickly
- **database**: wait for a briefly-locked SQLite database at startup
- **tables**: stop a slow cell write from closing the next cell's editor
- **pages**: send a reader with a remembered language to its own address
- **tables**: open the code editor in a grid's new-row line
- **pages**: give charts an aspect ratio instead of a fixed height
- **pages**: translate the captions a graph or matrix draws
- **i18n**: recompose the page when a language is chosen without a URL prefix
- **pages**: read an authored per-language title map in either spelling
- **i18n**: declare one spelling of the page language on every path
- **tables**: honour every code-field editor setting in the grid, not just the language
- **pages**: a file-upload trigger speaks the page's language
- **pages**: a successful action can ask the server to recompose the page
- **pages**: a dropdown no longer goes blank when its prefill finds nothing
- **pages**: let an element that hides itself when empty stay hidden
- **pages**: draw every chart's plot area at one height
- **tables**: open a code editor when a code cell is edited in the grid
- **api**: keep the session envelope's language key optional
- **cli**: stop a static build from crawling and emitting the HTTP API
- **pages**: a form lays out as the column it declares
- **pages**: give inline-runtime toasts the dismissal policy every other toast has
- **account**: a profile picture works on an app that declares no storage
- **pages**: show platform chrome in the page's language for regional locales
- **admin**: keep the operator named and the tab titled across console navigation
- **pages**: let a page region wait while a confirmation is open
- **pages**: keep a destructive confirmation open when the list refreshes
- **pages**: let a toast that never expires be closed, and announce a failure urgently
- **pages**: let a chosen language reach the server, so the next page is composed in it
- **pages**: dismiss a toast that declares no duration instead of leaving it on screen
- **pages**: band a matrix column axis by the field it declares
- **pages**: draw an empty-state's declared title and description
- **comments**: name a comment thread and its counter once, on the element the page rendered
- **tables**: draw a grid column at the width its configuration declares
- **pages**: stop a capped list offering Load more once it has drawn its cap
- **tables**: total a grid summary over the whole read endpoint, not one page
- **theme**: paint the focus ring's offset in the page colour
- **server**: a server that pre-renders its pages runs its database startup once, not once per render pass
- **comments**: stop the mounted thread repeating the id of the element it fills
- **comments**: bind a thread to the record a detail page resolves
- **design-system**: keep the excluded-type reason in the exported catalogue
- **admin**: keep the console where it is when you click the entry you are on
- **server**: a server that pre-renders its pages boots its render passes one at a time, and stopping one no longer switches off telemetry
- **admin-dashboard**: stop the search palette input from painting a clipped focus ring
- **overlays**: lay a dropdown menu trigger out as a single row
- **forms**: show field validation errors in the error tone at caption size
- **pages**: keep a tab caption's translation token until the tab id is derived
- **pages**: render the addressed tab panel server-side, and ship it once
- **pages**: resolve translation tokens in component fields no lift reaches
- **admin**: the boot ledger no longer records the internal servers a search-indexed app renders on
- **pages**: resolve translation tokens in typed component fields
- **tables**: let a sortable column be sorted from the keyboard
- **tables**: place the pager where pagination.position asks
- **tables**: keep a filling grid readable when its column runs out of room
- **design-system**: name the component on its own detail page
- **design-system**: stop three drawings claiming what they do not draw
- **design-system**: rule every drawing frame to the console's own type step
- **design-system**: paint the brand page's warnings in the error tone
- **admin**: speak one run-status vocabulary in the grid and the drawer it opens
- **pages**: let a record field carry its class and rule its values
- **design-system**: print a specimen's configuration at the code step
- **forms**: rule a number input's label at the field's step
- **pages**: resolve a record token in a repeated row's data attribute
- **ai-chat**: keep the composer inside the chat's declared height
- **tables**: keep the sort control out of the accessibility tree
- **tables**: give the sort control its own glyph instead of wrapping the column label
- **design-system**: draw each components viewport at its real width
- **tables**: name a column header from its own label, not from what is inside it
- **tables**: keep a sorted column header named after its column
- **pages**: drag a reorderable item with the pointer as well as the keyboard
- **tables**: sort a grid column from its header when the rows are in the browser
- **kanban**: let a card be dragged on a board that cannot save its order
- **design-system**: name each drawing by what it shows, not by its own heading
- **design-system**: give the accordion panels the example text they never rendered
- **design-system**: drop the States strip where no state can be drawn, and hold a specimen at one width
- **pages**: fetch older comments as the reader scrolls instead of behind a button
- **design-system**: show a real picture, clip and sound on the console's media pages
- **design-system**: publish how many states a type can actually draw
- **pages**: centre a comment's first line on its avatar
- **ai**: print a failed reply as plain text above the composer
- **pages**: give a KPI sparkline its full box and an even stroke
- **pages**: keep the gallery's carousel controls off the cards
- **design-system**: let a status badge lay out as a row with a gap
- **design-system**: draw the spinner's mark and announce it as a status
- **pages**: refuse a select that declares both multiple and searchable
- **rich-text**: insert the block a reader picks out of the slash menu
- **rich-text**: print the editor's placeholder in the editing area, not over its toolbar
- **design-system**: draw the mark leading an input at the size an icon is drawn
- **forms**: dismiss a date control by clicking away, and let it fill its column
- **forms**: hold a checkbox still while it is ticked
- **pages**: let a multiple select keep every choice it is given
- **pages**: open a select's menu below its field, at the width of the field
- **design-system**: answer a hover on a link with colour rather than a rule
- **design-system**: lay a colour swatch out as a row with a gap
- **design-system**: stop an empty element overruling the display its own type draws
- **pages**: let a tab set run flush to its container edges
- **tables**: export the selected rows of a grid that has no table behind it
- **pages**: turn the accordion chevron when a panel opens
- **pages**: render the children an author places inside a record drawer
- **pages**: style an endpoint form's submit like every other button
- **tables**: let a row action run when the row itself is clickable
- **admin**: keep the operator menu's account link inside the embedded console
- **design-system**: link only the app's own components from the admin console's Components page
- **pages**: a numbered gallery pager reaches every record
- **pages**: reject a bound table name that no app.tables[] entry declares
- **charts**: honour the value axis on charts bound through series[]
- **charts**: show the hover tooltip on charts bound without an explicit series
- **pages**: draw the line-number gutter a code block asks for
- **tables**: keep one unreadable saved view from breaking the whole list
- **automations**: bound the remote-file download in file actions
- **api**: tell a broken upstream apart from an unavailable one
- **api**: name the real refusal in two error codes
- **schema**: report a missing Better Auth users table as a configuration error
- **automations**: stop reporting a database outage as a missing run
- **admin**: tell the operator when a dashboard tile is a fallback, not a count
- **tables**: refuse an attachment write that storage could not verify
- **automations**: run record-triggered automations with the same services as scheduled ones
- **pages**: keep controls working after a list refreshes itself
- **pages**: re-read a server-rendered list when an action refetches it
- **admin**: disclose what publishing a design system exposes, before it is published
- **tables**: stop a blank or non-numeric cell totalling as a zero in a read-endpoint summary
- **admin-api**: name the zones a zone map declares when it sets no accent budget
- **pages**: leave a KPI metric uncoloured until it meets a threshold
- **charts**: draw a line chart as a line when it is bound to a pair of axes
- **tables**: total a grid's summary footer when its rows come from a read endpoint
- **pages**: signal the rich text character limit, and stop the duplicate extension warning
- **pages**: draw an existing tab at the code editor's declared indent width
- **pages**: honour a sidebar entry's own query when it fetches its children
- **pages**: refuse a KPI trend line that its data binding cannot draw
- **pages**: name a toggle, checkbox or switch by its label
- **pages**: stop the calendar week and day views throwing on an undeclared slot interval
- **pages**: draw pie, donut and scatter charts as the shapes they declare
- **pages**: apply the query declared on a sidebar group's data source
- **pages**: keep a sidebar badge on entries nested inside a disclosure
- **admin**: give the record picker a way into the design system
- **tables**: refuse single-record verbs on a table with no id column
- **tables**: list records of a table whose primary key is composite
- **tables**: tone the empty points of an editable rating column
- **tables**: stop drawing an empty toolbar band above a grid
- **tables**: stop indenting a top-level group header
- **auth**: make social sign-in actually sign the user in
- **pages**: draw a data-bound list placed inside a specimen
- **pages**: render no row when a record's whole template is hidden
- **auth**: make the OAuth sign-in control one element, and paint it
- **pages**: mount a data-bound list nested inside a container
- **design-system**: render relationship fields in the component kit
- **pages**: keep a paged list working when its page size exceeds the server limit
- **pages**: require whole numbers for counts on the new component options
- **pages**: refuse a preview option that would replace the drawn component
- **tables**: enforce a relationship field's maxLinked cap on batch writes
- **charts**: honour every value of a chart legend's position
- **pages**: refuse a preview option the component type does not publish
- **pages**: publish a filter bar's opening conditions in the served page
- **pages**: keep a description list's row action inside its own markup
- **pages**: fit the date-range panel on a phone
- **pages**: keep rich-text emphasis on the same ink as the prose it emphasises
- **pages**: paint the code editor from the colour scheme
- **pages**: keep the two editors legible when the colour scheme flips
- **pages**: preview the badge option that actually paints it
- **tables**: keep a saved filter working after the view is reloaded
- **tables**: order an unsorted record list by id instead of by storage order
- **pages**: agree on a repeated query parameter, server and client
- **pages**: refuse a sidebar showWhen.section that carries a query
- **pages**: key the page cache on the query a visitor sent, not the one it resolved to
- **pages**: mark only the sidebar entry whose query the request carries
- **tables**: keep a navigable grid's cells reporting their native roles
- **design**: make a declared corner radius and elevation reach the components
- **forms**: restore the painted submit button on auth, CRUD and wizard forms
- **admin**: show the type-scale disclosure to the app that needs it most
- **realtime**: stop dropping live updates and show a stalled connection
- **design-system**: a layer the platform supplies no longer reports itself undeclared
- **design-system**: describe a multi-form option with the field's own sentence
- **design-system**: publish a nested option's own row beside its children
- **design-system**: stop labelling a multi-type option with one type's prose
- **pages**: keep the colour-scheme preference under the key it was stored at
- **forms**: keep submitter IP hashes stable across restarts without an extra variable
- **server**: stop cutting server-sent event streams after ten seconds
- **rendering**: keep internal data-source markers out of the rendered HTML
- **rendering**: key the sidebar navigation groups so React stops warning
- **pages**: a route parameter binds $record in an automation button's inputData
- **admin**: merge the operator's templates on the CONFIG branch of the mount
- **admin-console**: print the mount a type page is served at
- **admin**: restore the type-ladder guard pair so the endpoint answers an admin
- **pages**: resolve a record reference in a nested prop, and guard the style it lands in
- **pages**: omit a detail page section its record does not satisfy
- **admin**: an IPv6 loopback origin reports the native application type
- **pages**: a null record field renders as empty text, not the literal "null"
- **pages**: a code block's contentFrom template binds its own $record refs
- **pages**: an explicitly disabled analytics block no longer satisfies its gate
- **pages**: render no rows when a system row template gets an empty list
- **admin**: project a mounted table to the fields its reader may see
- **design-system**: print a colour or dimension token as CSS spells it
- **pages**: scope the route-param binding rule to rows sources
- **cli**: write stderr journal lines without terminal colour escapes
- **cli**: split multi-line --watch failures into stamped journal entries
- **cli**: render one flush-left journal for --watch and development logs
- **components**: inject the specimen's component field instead of importing it
- **design**: keep the card surface flat with a valid suppression
- **design**: restore the keyboard focus ring on buttons and cards
- **cli**: swap most watch-mode reloads into the live server
- **server**: stop leaking signal listeners on every watch reload
- **cli**: make --watch reloads instant, single and quiet
- **islands**: refresh a grid whose first read is still loading
- **build**: generate static HTML from pinned formatting options
- **islands**: keep a file chosen before the page finishes loading
- **database**: keep Postgres int8 aggregates arriving as strings
- **api**: carry the required message field on storage error responses
- **api**: answer 400 instead of 500 when a request body is not JSON
- **api**: accept an explicit undefined on optional and defaulted API fields
- **cli**: make --watch follow every file a split config is made of
- **rendering**: key the timeline body so the rail and its events render without a React list warning
- **rendering**: key the structured-data script when it joins a component's children
- **storage**: make clearing the transform cache from the admin API actually empty it
- **islands**: stop the sidebar's operator and version reads rejecting on their absent value
- **cli**: print a startup failure as a readable sentence, not escaped JSON
- **telemetry**: stop the boot probe filing a junk envelope and polluting collectors
- **admin-dashboard**: honour the requested colour scheme in design-system previews
- **records-api**: probe the deleted_at column once per request, not per transaction
- **records-api**: answer 400 for an out-of-range pagination window
- **automations**: close CodeContext.actions so the documented call compiles
- **telemetry**: stop reporting 4xx responses raised at the HTTP boundary as server errors
- **types**: ship AgentConfig and ActionTemplate in the sovrium declaration
- **api**: stop three listing paths from taking the whole connection pool
- **tables**: bound the record-purge reference sweep
- **cli**: register the inventory template so --template inventory scaffolds

### Performance Improvements

- **pages**: never re-ask the server for a tab panel the page already carries
- **pages**: fetch a tabbed page's unopened panels when the reader opens them
- **ai**: probe Ollama on first use instead of while building the AI service
- **email**: bound the whole SMTP send, and the remote-schema fetch at boot
- **storage**: bound every S3 request and retry the idempotent ones
- **ai**: bound every AI provider request and retry the transient ones
- **ai**: stop paying a 2-second Ollama probe on every AI request
- **storage**: stop re-checking the S3 bucket on every signed-URL request
- **types**: name ComponentStyle in the emitted declaration
- **islands**: keep tailwind-merge out of the kpi mount closure
- **islands**: stop shipping the whole icon set to pages with a KPI or a menu
- **islands**: load the form islands on demand and preload their chunks
- **islands**: stop every page that mounts one island from downloading twelve

## [0.24.0](https://github.com/sovrium/sovrium/compare/v0.23.0...v0.24.0) (2026-09-01)

### BREAKING CHANGES

- **automations**: split record read and list

### Features

- **agents**: let an agent read a filtered set of records
- **cli**: add `sovrium types` for authoring a TypeScript config with no npm
- **automations**: order, paginate and trim the record list operator
- **cli**: add dry-run and check modes to the migrate command
- **cli**: add a migrate command that brings the schema forward without booting
- **automations**: mint, re-point and retire tracked short links from a workflow
- **auth**: let a role invite people into its own tenant without full admin rights
- **account**: let a signed-in user upload and remove their profile picture
- **pages**: render a scannable QR code inline on a page
- **tables**: continue a cursor-paginated data grid with load more
- **admin**: invite people and take invitations back from the console
- **auth**: show a consent screen that names where an app will send you
- **automations**: expose mentioned users' email addresses on comment triggers

### Bug Fixes

- **automations**: refuse a record list that selects a column the table lacks
- **tables**: return the columns a record listing was actually asked for
- **automations**: keep a record's timestamps through a list field trim
- **migrations**: refuse a field type change SQLite would silently mis-store
- **database**: stop printing the DATABASE_URL password in connection errors
- **automations**: accept a code action whose execute() parameter is unannotated
- **cli**: silence an Effect diagnostic the dry-run plan cannot honour
- **cli**: drop a banned separator and record that all three modes ship
- **buckets**: confine every write to the bucket that owns the key
- **storage**: confine a stored file to the bucket it was uploaded to
- **auth**: reject client-supplied profile image URLs
- **tables**: stop losing inline edits to a blip or to a concurrent change
- **kanban**: persist a card drop to the bound table without extra configuration
- **forms**: keep every step's answers when a multi-step form is submitted
- **forms**: let a dropdown express "no answer" instead of preselecting one
- **automations**: honour an app's top custom role in the comment read gate
- **cli**: report a database as unreachable by driver code, not by message text
- **config**: refuse a config carrying a `__proto__` key instead of dropping it
- **auth**: end existing sessions when an admin sets a user's password
- **admin**: show a declared default the config author marked as non-secret
- **records-api**: honor the timezone parameter when reading a single record
- **auth**: keep database errors readable so an auth-enabled app can upgrade
- **pages**: offer grid write affordances to group-granted callers
- **tables**: honour group grants when exporting a table
- **permissions**: honour group grants on the comment and row-level gates

## [0.23.0](https://github.com/sovrium/sovrium/compare/v0.22.2...v0.23.0) (2026-08-28)

### BREAKING CHANGES

- **mcp**: authenticate the MCP server with API keys instead of static tokens
- **migrations**: type relationship columns from the referenced primary key on every migrate path
- **tables**: remove the unread views-level write permission key
- **storage**: hardcode AVIF as the image transform default
- **buckets**: remove the deprecated /api/admin/buckets/quota route
- **automations**: remove the data validate-config action

### Features

- **design**: add the design.zones config key
- **design-system**: preview field types in the design-system console
- **rendering**: add a render-time seam for field specimens
- **auth**: let clients request access tokens bound to the MCP endpoint
- **admin**: publish the design system behind a revocable share link
- **admin**: add the component catalog to the design-system console
- **schema**: add design.typeScale, design.logo and design.imagery
- **agents**: fire scheduled agents on their cron, in-process
- **auth**: scope account identity by issuer and add OAuth resource tables
- **admin**: an API-keys page in the operator console
- **auth**: self-service API keys behind an explicit opt-in
- **analytics**: record clicks on the outbound links a page already has
- **links**: send different visitors to different destinations from one short link
- **links**: admin console for short links
- **links**: persist a target list on a console-minted link
- **analytics**: add the per-target split reader
- **links**: add the operator console for short links
- **links**: serve app.links at /l/{slug} with click tracking and QR codes
- **admin**: add the design-system console with app-themed previews
- **admin**: export the app design system as DTCG JSON and an agent brief
- **links**: add the app.links[] config surface for tracked short links
- **automations**: read and write .xlsx workbooks from an automation
- **connections**: share one OAuth credential across unattended automations
- **admin-dashboard**: browse conversations per agent under Application
- **automations**: run date actions for formatting, parsing and calendar math
- **automations**: complete the add/subtract date helper grid
- **automations**: deliver the 54 missing template helpers and fix date formatting
- **automations**: accept real-world CSV in the parseCsv and generateCsv actions
- **automations**: add timezone- and locale-aware date formatting and parsing
- **auth**: list, resend and revoke pending invitations
- **admin-console**: view the running config and env from the operator console
- **admin**: search automation runs and form submissions server-side
- **admin**: surface saved views, analytics breakdowns, and file delete
- **automations**: pause and resume an automation from the operator console
- **cli**: auto-discover the config file in the working directory
- **cli**: type-check code action bodies in validate and build
- **admin**: add the Footprint console page
- **automations**: add a sovrium action type with a validateConfig operator

### Bug Fixes

- **comments**: scope the comment-author lookup to its table
- **data-table**: honour table update permissions as the inline-edit default
- **data-table**: a failed load explains itself instead of printing a response body
- **data-table**: a refused sort no longer takes the whole grid with it
- **buckets**: the file browser sorts every column it offers, on both engines
- **forms**: apply a page form component's label override to the submit button
- **design-system**: surface per-zone voice overrides in the design system
- **tables**: resolve group grants on the comment and AI-chat read gates
- **data-table**: a grid shows the toolbar controls it declared, and no others
- **design-system**: revoking a share link is confirmed, and a refused revoke says so
- **admin**: the user directory pages, sorts and exports for real
- **tables**: honour group: permission grants on every record write gate
- **admin**: the profile and privacy pages start their outline at a page heading
- **admin**: the records grid says when it is showing only part of a table
- **forms**: a submissions export is a named file with a header row
- **config**: honour `secret: false` when reflecting an environment default
- **buckets**: the file browser accepts the sort spelling its own grid emits
- **admin**: give each console page a top-level heading, and the search dialog one name
- **design-system**: render declared imagery rules in the design-system console
- **permissions**: apply inherited and group grants to chat and record-update writes
- **data-table**: the filter panel can be dismissed, and the confirm prompt speaks English
- **admin-dashboard**: the console search button opens the palette again
- **sitemap**: keep non-public pages out of sitemap.xml
- **mcp**: record and read the tool-call audit trail on SQLite
- **auth**: stop capping every API key at 10 requests per day
- **buckets**: stop the implicit default bucket bypassing declared permissions
- **pages**: keep the redirect `to` description on the node, not on its check
- **ai**: session-gate RAG search and filter hits to readable tables
- **tables**: omit unreadable column names from the CSV export header
- **auth**: gate anonymous OAuth client registration behind an operator opt-in
- **tables**: strip unreadable fields from the PATCH fallback and restore echoes
- **cli**: make stop and restart wait for the server to exit
- **auth**: shed the erased user's id from other people's impersonated sessions
- **server**: exit the process on SIGTERM/SIGINT and bound the shutdown
- **crypto**: stop treating an unreadable encryption key as an absent one
- **pages**: reject a redirect target that resolves to another origin
- **pages**: bind values in the dataSource list and count builders
- **tables**: enforce multi-select options on the MCP and automation writes
- **mcp**: bind the internal-read record id and drop the raw SQL splice
- **schema**: reject a non-finite type-scale lineHeight
- **account**: export the records a custom-named authorship field owns
- **auth**: reference OAuth client and resource by the ids the provider writes
- **pages**: scope command-palette record search by permission and soft-delete
- **activity**: actually delete activity-log rows past their retention window
- **tables**: enforce declared options and the AI baseline on bulk writes
- **automations**: gate the run history on a session, and scrub its captured headers
- **account**: erase the personal data account deletion was leaving behind
- **tables**: compute volatile and chained formula fields on SQLite
- **webhooks**: gate the delivery log on table permissions and redact its secrets
- **ai**: let an agent actually read its knowledge base on SQLite
- **forms**: accept submissions on a capped form when running on SQLite
- **records**: close the ?deleted=true trash bypass, and scope trash by row
- **pages**: run SSR data binding through the composed read plan
- **ai**: scope the chat table tool by the canonical field-read predicate
- **tables**: scope realtime change events by the server column whitelist
- **auth**: stop accepting API keys from a banned account
- **admin**: make the MCP client-registration command the console prints actually work
- **pages**: decide markup-vs-text from the author's template, not the record
- **tables**: resolve group grants and hide the table on the batch create gate
- **pages**: escape the two script-body hazards a JSON escape of `<` leaves open
- **tables**: restrict the row-level access grants table to admin callers
- **tables**: apply inherited create permission on the batch and AI write paths
- **migrations**: create a view declared materialized as a plain view on SQLite
- **pages**: escape JSON emitted into a script block so a value cannot close it
- **pages**: stop a stored record value being rendered as markup
- **audit-log**: keep the audit trail across a restart
- **auth**: stop a caller-supplied header choosing its own rate-limit bucket
- **auth**: treat a wildcard bind as public, not as loopback
- **agents**: enforce the declared trigger permission on every agent surface
- **auth**: set the account issuer when linking an invited user's password
- **admin**: make the design-system foundations tell the truth about itself
- **server**: give each server process its own island bundle directory
- **admin**: correct copy and label defects on the design-system console
- **config**: reject non-finite numbers in configuration values
- **cli**: report the schema error instead of crashing on a page without components
- **links**: let a console-minted link carry a target list, and correct two specs
- **analytics**: stop the reader handlers dropping the event-population filter
- **css**: stop the app theme repainting the admin console
- **storage**: make image transforms work in the compiled binary
- **links**: reconcile schema annotation placement with both published-docs gates
- **ai**: correct a stale route comment on the agent-bound chat turn
- **ai**: record why the agent chat path cannot use a raw provider fetch
- **ai**: route agent chat through the AiService port
- **automations**: let code actions use WebCrypto, and stop accepting browser globals
- **automations**: refuse a record read whose filter names an unknown column
- **automations**: reject a record trigger whose condition names an unknown field
- **records**: demand update permission when an upsert merge field cannot be resolved
- **auth**: admit an app's custom top role on the Better Auth admin plane
- **tables**: check field-read permissions on every filter shape and entry point
- **database**: resolve auth and system tables by dialect in runtime queries
- **automations**: refuse a record filter naming a column that does not exist
- **auth**: let an app's own top admin role reach the admin plane
- **automations**: stop a batch record deletion reporting a success it did not earn
- **automations**: let a loop continue past a failing item when the config says so
- **automations**: honour the timeout and content type declared on an http action
- **admin**: remove the run and submission pagers that reported wrong totals
- **automations**: stop record batchCreate at the first failed item by default
- **automations**: fail an automation step whose action type has no handler
- **automations**: implement the path/branch conditional branching action
- **automations**: implement the record batchUpdate, batchDelete and batchUpsert actions
- **pages**: stop canonicalizing redirects from disclosing non-public pages
- **eco**: reconcile the lever surface with the refusal of unrecognised eco lever values
- **redirects**: compare both the verbatim and canonicalized redirect target
- **cli**: stop auto-discovering app.json as a config candidate
- **pages**: drop the trailing slash from non-root hreflang alternates
- **pages**: resolve trailing-slash and unprefixed URLs to their canonical page
- **redirects**: reject the three redirect shapes that loop the browser
- **cli**: anchor an auto-discovered config the same way a named one is
- **api**: advertise this instance's origin in the served OpenAPI document
- **admin**: print this instance's real address in the API and MCP developer docs
- **server**: grade responses on their real size in the eco-index header
- **search**: stop a record grid from hiding rows the server already matched
- **records**: name the field a rejected record write was about
- **buckets**: report real upload history and declared buckets in the storage overview
- **telemetry**: stop reporting declined writes as server errors
- **forms**: keep an untouched optional barcode from failing the create
- **footprint**: drop the fabricated panels and report the levers in force
- **schema**: refuse a config whose parsed document is not a tree
- **admin**: honour ?q= on three admin list endpoints and stop double-filtering
- **footprint**: measure per-table storage instead of reporting zero
- **eco**: give ECO_MODE the one effect it can actually have
- **automations**: declare Buffer to the code-action startup validator
- **storage**: name the offending variable when the public-access env refuses boot
- **auth**: let a config-declared role outrank the built-in operator alias
- **tables**: recognize custom top roles in realtime subscribe
- **env**: refuse a typo'd ECO_* value instead of silently running the default
- **pages**: honor permission literals and the admin override in CRUD form gates
- **pages**: render a script declared in both external and externalScripts once

### Performance Improvements

- **admin**: stop embedding the app configuration in every admin page

## [0.22.2](https://github.com/sovrium/sovrium/compare/v0.22.1...v0.22.2) (2026-08-11)

### Bug Fixes

- serve the versioned stylesheet route and finish boot before the ready banner
- stop command-palette searches from scanning every table unindexed
- **redirects**: reject protocol-relative redirect targets

### Performance Improvements

- cache rendered pages backed by markdown collections
- bind the server port before running background maintenance tasks
- serve the stylesheet under a content-hashed URL with immutable caching
- let browsers and CDNs briefly cache anonymous pages that skip the render cache
- bound database fan-outs to the shared pool ceiling
- cache the docs content scan so article pages stop re-reading every file
- stop embedding the full translations dictionary twice in every page
- cap the in-memory page cache to protect small-server deployments
- compute the page-cache checksum once per app instead of on every request

## [0.22.1](https://github.com/sovrium/sovrium/compare/v0.22.0...v0.22.1) (2026-08-11)

### Bug Fixes

- **cli**: exclude dev live-reload route from the static build crawl

## [0.22.0](https://github.com/sovrium/sovrium/compare/v0.21.0...v0.22.0) (2026-08-11)

### BREAKING CHANGES

- **ai**: refuse an agent knowledge table the agent cannot read
- **tables**: honour every rung of a view's read permission
- **automations**: resolve every automation template through one engine
- **automations**: serve run history from persisted rows only
- **pages**: always validate the active-assignment cookie against user access
- **tables**: remove the boolean comment-moderation shape
- **pages**: remove the meta.priority and meta.changefreq sitemap fields
- **eco**: remove the off / on / auto ECO_MODE aliases
- **tables**: drop the batch-delete route alias and the permanent query flag
- **storage**: remove the bare S3_* environment variable aliases
- **config**: remove the legacy config-shorthand rewriting pass
- **cli**: remove the short --template aliases
- **automations**: remove the currentDateTime template helper
- **activity**: require a UUID for the activity-detail lookup
- **admin**: remove the /_admin/connect-ai alias
- **tables**: deny table operations a permissions block leaves out
- **config**: a config that validates and does nothing now fails to start
- **config**: unknown config properties now fail validation instead of being silently ignored

### Features

- **cli**: add `sovrium secret adopt` to persist an existing encryption key
- **crypto**: generate an encryption key on first start instead of refusing to boot
- **pages**: open a grid row into its record with one line
- **pages**: group a data grid by up to three fields at once
- **tables**: show when an AI field still holds its locally computed fallback
- **cli**: load relational sample data with a new seed command
- **tables**: name fields for readers, and summarise every group in a grid
- **pages**: populate a select's choices from a table's rows
- **cli**: report unrecognised config properties by name, path and source
- **data-table**: color grid rows by a select field's declared option colors
- **tables**: render kanban, calendar and gallery from the view switcher
- **pages**: edit every field type in place in a data grid
- **pages**: render a purpose-built cell for the eight field types that had none
- **tables**: paint the colour a select option declares
- **records-api**: honour page and q on the record list endpoint

### Bug Fixes

- **pages**: keep type-specific fields when resolving a component reference
- **admin**: gate every admin API route when no auth is configured
- **css**: stop startup overwriting the pre-compiled stylesheet on search-enabled apps
- **auth**: regenerate unreadable JWT signing keys at boot instead of failing every request
- **forms**: stop blanking restricted columns in an admin CSV export
- **tables**: let an admin filter and group by a restricted field it can read
- **tables**: honor the "all" and "authenticated" permission literals on writes
- **connections**: count pre-fingerprint tokens the current key cannot read
- **connections**: report a changed encryption key instead of losing tokens silently
- **cli**: stop claiming success when nothing was stopped
- **server**: refuse to boot without an encryption key
- **cli**: let commands run without an encryption key configured
- **cli**: stop --help from running the command
- **pages**: serve the language the URL asks for
- **migrations**: stop adding a field mid-list from dropping a declared column
- **migrations**: stop adding a table mid-list from moving rows into the wrong table
- **tables**: show names, dates and prose in grid cells
- **charts**: paint chart series from the app theme
- **pages**: show record field values on collection-bound pages
- **cli**: describe the seed directory default as config-relative
- **build**: stop embedding local runtime data and secrets in the binary
- **migrations**: keep SQLite foreign keys intact when a table is rebuilt
- **tables**: let a declared view work on the default database engine
- **tables**: report a view's filter as declared, whatever shape it takes
- **tables**: apply every declared view filter, including bare and nested ones
- **tables**: stop reporting a hand-written AI value as a failed computation
- **tables**: allow MIN/MAX to roll up text and timestamp columns
- **cli**: name the field and value when the database rejects a seeded row
- **tables**: count non-empty values on any column type, not just text
- **tables**: make the ARRAYUNIQUE rollup work on SQLite
- **config**: stop refusing form field names the form itself resolves
- **tables**: refuse unknown rollup aggregations and filter operators
- **pages**: order grouped table headers and count them across the whole view
- **cli**: decode the new config before stopping the running server
- **search**: match %, _ and \ as text, and search a one-column table
- **records**: return a multiple-attachments field as an array on SQLite
- **cli**: reject field names inside arrays that no table column matches
- **buckets**: show the label on the file-upload control in the data console
- **pages**: don't let the record drawer be edited before its record loads
- **ai**: keep a conversation's turns in the order they happened
- **admin**: stop listing AI agents as people in the users console
- **mcp**: show the author's table description on the MCP docs page
- **tables**: render a formula's amount in the currency it declares
- **pages**: resolve translation tokens in data-table view-switcher labels
- **config**: read one config the same way from validate, start and build
- **records**: delete the right file when purging a storeMetadata attachment
- **records**: return an array field as an array on SQLite, not a JSON string
- **records**: stop upsert rejecting a required field that declares a default
- **tables**: match contains/startsWith/endsWith without regard to case
- **pages**: apply one field-reference rule across kanban, calendar and timeline
- **auth**: validate assignable roles, prevent last-admin lockout, block admin impersonation
- **pages**: cross-check data-table field references at validate time
- **forms**: drop the unpopulated antiSpam block from the form response shape
- **automations**: publish every automation action in the JSON Schema
- **pages**: show byte sizes in English units
- **admin**: render the operator console in English
- **pages**: reject row-click and drop actions the handlers never ran
- **pages**: paint declared option colours on kanban, calendar and timeline
- **tables**: actually pin a frozen column when the grid scrolls sideways
- **i18n**: localize the remaining engine-supplied control labels
- **pages**: derive record-drawer fields from its table when none are declared
- **records**: read a metadata attachment back correctly on SQLite
- **pages**: let a grouped grid edit its cells and answer a row click
- **records**: store list-valued fields correctly when updating on PostgreSQL
- **pages**: make a grid's summary, row numbers and toolbar honour what they declare
- **tables**: read a stored duration as the seconds its schema declares
- **records-api**: answer a batch unique collision with 409, like a single write
- **records-api**: answer batch write rejections with the shared error wording
- **records-api**: answer 400 rather than 500 when a write leaves a required value empty
- **records-api**: treat search text as literal rather than as a pattern
- **records-api**: return a usable record id from a batch create on a table with computed fields
- **records-api**: store array values correctly when an upsert updates a record
- **tables**: resolve an array field's item type before it reaches the database
- **tables**: reject a relationship foreign-key override that is not a valid column name
- **records-api**: store array field values correctly on batch create
- **tables**: make soft delete work on tables with computed fields
- **records-api**: stop batch create from silently discarding flat records
- **tables**: infer the foreign key for count and rollup over one-to-many
- **records-api**: answer 400 instead of 500 for a bad record reference
- **tables**: compute formula fields on the SQLite engine

### Performance Improvements

- **islands**: load the rich-text and code editors only where they are used

## [0.21.0](https://github.com/sovrium/sovrium/compare/v0.20.0...v0.21.0) (2026-08-01)

### BREAKING CHANGES

- **schema**: remove eight page-component types that never rendered

### Features

- **pages**: apply a vertical tab set's layout once, and honour its className
- **automations**: record which user triggered each automation run
- **tables**: render a button field as a real button
- **tables**: record who invoked a record button in the audit log
- **tables**: run a record's button field through its named automation
- **tables**: close the button field's action vocabulary and gate it per record
- **pages**: honour debounceMs and minQueryLength on the search input
- **pages**: show which tab is active, and let a tab trigger carry a subtitle
- **pages**: give every code block a header with an icon copy button
- **theme**: apply darkColors to the compiled stylesheet
- **pages**: add a scrolling marquee band and code-block chrome
- **pages**: add a marquee component and code-block frame options

### Bug Fixes

- **database**: repair user foreign keys that leave an assigned account unerasable
- **account**: remove three lingering traces of an erased account
- **account**: allow an account to be erased when its user is assigned on another author's record
- **admin**: record one consistent role for a user across every audit entry
- **tables**: refresh the listing and report the outcome after a record button runs
- **admin**: apply the resource-type filter on the audit log
- **account**: erase and export a user's form submissions
- **automations**: include submission metadata and the submitting user in form-trigger payloads
- **pages**: show the configured toast after a data-table bulk action
- **pages**: apply the search list's own debounce delay
- **tables**: store dynamic-table timestamps as timestamptz
- **tables**: sanitize rich-text fields on bulk record updates
- **tables**: enforce field-level write permissions on bulk record updates
- **tables**: enforce multi-select option and selection limits on record writes
- **records-api**: sanitize rich-text fields on record update, matching create
- **records**: validate email and URL formats when updating a record
- **pages**: localize tab and accordion captions
- **records**: stop batch write errors revealing database internals
- **tables**: enforce delete and field-read permissions on every query path
- **api**: return validation details in the documented response shape
- **auth**: stop rate limits being bypassed via a forged forwarding header
- **tables**: validate email and URL columns on every write path
- **permissions**: stop hiding row-level permission lookup failures
- **records**: allow sorting on system and authorship columns
- **tables**: stop an infrastructure failure looking like a name conflict
- **tables**: remove indexes reliably when a table name contains spaces
- **tables**: store SQLite soft-delete timestamps in ISO-8601 format

## [0.20.0](https://github.com/sovrium/sovrium/compare/v0.19.0...v0.20.0) (2026-07-27)

### BREAKING CHANGES

- **buckets**: bind attachment URLs to the field's declared bucket

### Features

- **pages**: let a redirect target opt out of locale inheritance

### Bug Fixes

- **pages**: read page and collection data through the configured database
- **tables**: translate GREATEST and LEAST formulas for SQLite
- **api**: check every invalid field in a request, not just the first
- **comments**: honour autoApprove.previouslyApproved
- **tables**: store attachment URLs against the field's declared bucket
- **api**: tell the caller why an upload was rejected as too large
- **records-api**: stop discarding a field named user_id
- **buckets**: enforce the declared upload, download and delete permissions
- **database**: repoint the fan-out test and comment after the error-taxonomy rename
- **api**: accept one-character values and show field errors on the form
- **forms**: enforce access and availability on custom form paths
- **tables**: accept deleted-by in the config validator
- **comments**: stop answering a rejected comment with 201 Created
- **tables**: answer database failures with the right status code
- **pages**: create records when constrained fields are left untouched
- **telemetry**: report the full error cause chain to stderr and the error backend
- **admin**: bound tables-overview query fan-out to one query per table

## [0.19.0](https://github.com/sovrium/sovrium/compare/v0.18.1...v0.19.0) (2026-07-25)

### BREAKING CHANGES

- **css**: delete the retired ramps, the humane role and the serif token
- **design**: rewrite the default token layer to the restrained language

### Features

- **admin**: add password recovery to the operator console sign-in
- **pages**: serve configured redirects as live HTTP redirects
- **automations**: reclaim aged temporary files from file actions
- **pages**: add redirects to app configuration

### Bug Fixes

- **auth**: point password-reset emails at a path the app actually serves
- **automations**: redact secrets from step output in run history
- **islands**: use role tokens, not frozen ramp steps, in the admin islands
- **css**: stop click animations colliding with Tailwind's pulse and bounce
- **command-palette**: render from theme tokens instead of inline hex
- **pages**: detokenize the shipped default pages
- **quality**: compare role-token values too, and fix the AA regression it found

## [0.18.1](https://github.com/sovrium/sovrium/compare/v0.18.0...v0.18.1) (2026-07-25)

### Bug Fixes

- **ai**: restore chat record queries and mutations on SQLite
- **admin**: correct record, submission and storage counts on the overview
- **observability**: preserve error status codes and keep secrets out of reports
- **observability**: export debug logs to OTLP when LOG_LEVEL=debug

## [0.18.0](https://github.com/sovrium/sovrium/compare/v0.17.0...v0.18.0) (2026-07-24)

### Features

- **cli**: document the observability-export env vars in .env.example
- **telemetry**: ship a dormant OTLP trace-export layer
- **telemetry**: sampled HTTP performance transactions
- **telemetry**: OTLP-HTTP structured log export (dual-write)
- **telemetry**: Sentry-protocol error reporting and startup banner
- **telemetry**: env-gated, default-off observability configuration

## [0.17.0](https://github.com/sovrium/sovrium/compare/v0.16.0...v0.17.0) (2026-07-21)

### Features

- **pages**: tab-root docs breadcrumb + contribution footer
- **pages**: syntax-highlight the code component via Shiki

### Bug Fixes

- **cli**: debounce watch-mode config reload to avoid partial-file reads
- **pages**: preserve author attributes on syntax-highlighted code blocks
- **db**: boot against existing Postgres data when a CHECK constraint tightens
- **db**: boot against an existing SQLite database on schema changes

## [0.16.0](https://github.com/sovrium/sovrium/compare/v0.15.2...v0.16.0) (2026-07-20)

### BREAKING CHANGES

- remove the cloud feature domain
- remove the agent-templates feature

### Features

- **pages**: name the demo notice and add one-click sign-in prefill
- **pages**: add an opt-in demo notice for instances published as demos
- **forms**: resolve $t: redirect urls, $record.<column> redirect vars, and embedded/hidden $query prefill

### Bug Fixes

- **tables**: build multi-select member CHECK on the option VALUE for object options
- bound admin overview roll-up latency and query cost to stop 504

## [0.15.2](https://github.com/sovrium/sovrium/compare/v0.15.1...v0.15.2) (2026-07-19)

### Bug Fixes

- **css**: emit arbitrary-var popup surfaces in the binary + cache-control policy

## [0.15.1](https://github.com/sovrium/sovrium/compare/v0.15.0...v0.15.1) (2026-07-18)

### Bug Fixes

- **migrations**: make dynamic-table schema re-init idempotent across upgrades

## [0.15.0](https://github.com/sovrium/sovrium/compare/v0.14.0...v0.15.0) (2026-07-18)

### Bug Fixes

- **theming**: mint shadcn-convention alias utilities on the default theme
- **tables**: admit anonymous read of read:all tables
- **i18n**: localize the data-table create-record affordance
- **server**: drop Hono context param from the empty-chunk stub helper
- **pages**: normalize colored status options for kanban group-by
- **build**: pad zero-byte island split chunks that broke production hydration

## [0.14.0](https://github.com/sovrium/sovrium/compare/v0.13.0...v0.14.0) (2026-07-17)

### Features

- navbar hover-to-open, authored trigger override, and child target/rel
- **cli**: scaffold init from remote GitHub template repositories
- **templates**: ship deploy + mirror files with every template
- **ai**: boot AI agents inert when no provider is configured
- navbar badges, dropdown chevron, and inverted popup
- **examples**: add automation-recipes and knowledge-base templates
- **examples**: add the company-os flagship template
- **website**: re-slice docs sub-nav into 8 product tabs + chrome polish
- **examples**: add people, events, assets, and expenses business apps
- **examples**: add projects, helpdesk, and content-calendar business apps
- serve contentDir.index at the collection base path
- **pages**: shared component templates host interactive islands
- **website**: fuse a docs zone sub-nav under the top navbar
- add the "Built with Sovrium" badge with free one-line removal

### Bug Fixes

- navbar chevron inherits currentColor and rotates when the menu is open

## [0.13.0](https://github.com/sovrium/sovrium/compare/v0.12.1...v0.13.0) (2026-07-14)

### Features

- **server**: env-gated legacy-host → canonical-path 301 redirect

### Bug Fixes

- bound the automation email SMTP send so a slow gateway can't stall the request
- dedupe @codemirror/state so schema-editor islands hydrate
- add Better Auth 1.6.23 twoFactor columns (failedVerificationCount, lockedUntil)
- preserve per-route Content-Security-Policy for signed downloads
- **server**: serve public assets with correct Content-Type; enforce structural CSP
- **admin-login**: surface auth errors, fix cramped card padding, restore pointer cursor
- **tables**: split many-to-many fields on record update (CALENDAR-010/011/012)
- **tables**: admin-equivalent roles bypass field-level write permissions (CALENDAR-004/005)
- **database**: support a view-backed table that is also a rollup source
- **forms**: localize embedded forms per host locale + opt-in title heading level
- **pages**: localize the docs last-updated date value per active locale
- **pages**: drive the RSS feed channel identity from the rss page meta
- **automations**: provide PackageResolver to record-event code actions
- attribute record actions to the triggering user via runAs
- **lookup**: preserve an explicit id on view-backed INSTEAD OF INSERT

## [0.12.1](https://github.com/sovrium/sovrium/compare/v0.12.0...v0.12.1) (2026-07-12)

### Bug Fixes

- **db**: restore released 0000 migration identity, undo illegal squash

## [0.12.0](https://github.com/sovrium/sovrium/compare/v0.11.0...v0.12.0) (2026-07-12)

### Features

- **pages**: add contentDir.editUrl + localize docs-article chrome (P13)
- per-page markdown export, copy/view-as-markdown, last-updated stamp
- **pages**: source RSS feed items from a markdown-file page
- render named empty-state region for system-bound charts
- honor chart props[aria-label] as the SVG accessible name
- **data-table**: render query-echoing no-match status distinct from empty state
- **pages**: wire inline-select-edit column action + custom-endpoint form submit
- **pages**: inline-select-edit column action + custom-endpoint form submit
- **file-upload**: wire upload-submission runtime + onSuccess/onError effects
- **pages**: file-upload submission + onSuccess effects (foundation, RED)
- **account**: pending-erasure returns the caller's email
- **gdpr**: pending-erasure read, relative-time column, download onSuccess effects
- **pages**: wire object-form confirm, session-bound text, onSuccess effects
- **pages**: add confirm-object, session-bound text, and action onSuccess status/refetch vocabularies
- **record-drawer**: compose the actions/role/renderAs trio with system bindings
- **record-drawer**: wire actions footer, configurable role/name, structured fields
- **record-drawer**: add actions slot, configurable role/name, structured field renderer
- **button**: wire standalone button fetch-action runtime (download + confirm gate)
- **button**: accept fetch actions + confirm-gate destructive fetches
- **admin**: convert connections directory to config data-table
- **action**: wire mode:oauth runtime in shared action-executor
- **data-table**: wire visibleWhen action gating + valueLabels render runtime
- **data-table**: add visibleWhen action gating and valueLabels column display map
- **admin**: rewire admin chrome to config-native command-palette + dropdown-menu (CAP-5 C3)
- **islands**: convert runs filter bar onto the config shared-filter binding — CAP-5 C2 admin
- **islands**: cross-component shared-filter binding (config sharedFilter/bindTo) — CAP-5 C2 generic
- **pages**: system-source catalog resolution via SSR desugar (CAP-4)
- **admin**: automation-run retry endpoint + config action (CAP-3)
- **islands**: data-users system actions via Better-Auth config fetch actions (CAP-3)
- **islands**: thread row record into data-table fetch-action dispatch
- **islands**: buckets file-row download via config mode:download action
- **islands**: action-executor download + navigate modes + GDPR export download
- **islands**: system operate action — core-mutate executor + GDPR erase/cancel conversion
- **islands**: wire page-level system single-record binding (CAP-2)
- **islands**: wire record-drawer system detail-endpoint binding (CAP-2)
- **islands**: wire CAP-2 system detail/single binding for record-field
- **islands**: wire CAP-1 system-source rows binding for list
- **islands**: wire CAP-1 system-source rows binding for data-timeline
- **islands**: wire CAP-1 system-source rows binding for calendar
- **islands**: wire CAP-1 system-source rows binding for kanban
- **islands**: wire CAP-1 system-source rows binding for gallery
- **chart**: add a system read-endpoint series data source binding
- **kpi**: add a system read-endpoint value-path data source binding
- **admin**: connect / reconnect / disconnect row actions on the connections directory
- **admin**: OAuth2 connect/callback/disconnect admin action endpoints
- **data-table**: add a permission-gated "Nouvel enregistrement" create flow to the data-table toolbar
- **admin**: sidebar global search UI grouped by type + record deep-link drawer
- **admin**: GET /api/admin/search global indexed search endpoint (dual-dialect FTS)
- **admin**: _admin_search_index dual-dialect migrations + SQLite FTS5 DDL
- **admin**: add dashboard overview at /_admin root
- **admin**: account page — identity card + "Mon compte" naming
- **admin**: start a new agent conversation from the Conversations page
- **admin**: admin bucket file-upload endpoint + wire the upload modal
- **admin**: sidebar object toggles + automation/agent run filters
- **admin**: dashboard navigation and affordance polish (sidebar, profile menu, modals)
- **admin**: surface per-form analytics panel on the Soumissions selected-form page
- **admin**: add the App Connections data page to the operational console
- **admin**: add the Agents Conversations data page to the operational console
- **admin**: add the Buckets Files data page to the operational console
- **admin-dashboard**: Data-tab Statistiques page (page analytics)
- **admin-dashboard**: Data-tab Utilisateurs page (account directory)
- **admin**: rich config-list table — metadata columns, row actions, create/rename modals, per-item unpublished state
- **admin**: per-element config metadata, diff, rename-cascade + duplicate
- **admin-dashboard**: Data-tab Soumissions page (form submissions inbox)
- **admin-dashboard**: Data-tab Exécutions page (automation run history)
- **admin-dashboard**: Data-tab Enregistrements page (table records grid)
- **admin-dashboard**: top-level Config/Données sidebar tab + Data routing
- **admin-dashboard**: content-only (SPA) shell navigation
- **admin-dashboard**: cross-cutting a11y + responsive + parity (completes Tier 2)
- **admin-dashboard**: cross-cutting — search palette, operators, MCP connect, GDPR
- **admin-dashboard**: Tier 2f per-domain metrics backends + page edit history
- **admin-dashboard**: Tier 2b Tier-B CRUD + Tier 2d drift watcher/banner
- **admin-dashboard**: Tier 2e sandbox preview TTL + Aperçu lifecycle
- **admin-dashboard**: Tier 2c transport taxonomy + activity feed + versioning
- **admin-dashboard**: Tier 2a Agents dashboard + in-product chat (completes 2a)
- **admin-dashboard**: Tier 2a Theme + Languages + Env + Notifications
- **admin-dashboard**: Tier 2a Connections + Components + Actions + Scripts
- **admin-dashboard**: Tier 2a Forms + Auth + Buckets dashboards
- **admin-dashboard**: Tier 2a Pages + Automations dashboards
- **admin-dashboard**: Tier 2a Tables domain dashboard (tables + tables-data)
- **admin-dashboard**: Tier 2 fidelity foundation + spec reconciliation + fixes
- **admin-dashboard**: Tier 1 editing surfaces — shell, editor, publish, login (MVP)
- **admin-dashboard**: Tier 0 foundations + /_admin/login spec
- **pages**: config-driven docs nav-section icons (contentDir.nav.groupIcons)
- **docs**: redesign docs navigation, Welcome page, and install guide

### Bug Fixes

- **tables**: don't run view-backed id resolution on composite-key tables
- **tables**: correct the many-to-many record field types
- complete m2m-on-create for view-backed tables and the form path
- split many-to-many fields on record create and resolve them on read
- view-backed insert applies base DEFAULTs and returns the real id
- **comments**: opt-in per-user comment read/unread state
- **theme**: raise --sv-fg-subtle to WCAG AA contrast in light and dark
- **pages**: render the default 404/500 pages with theme tokens
- exclude soft-deleted child rows from rollup and count aggregates
- apply admin-equivalent override to field-level read filtering
- enforce permissions.comment server-side
- **pages**: emit absolute hreflang alternates sharing the canonical origin
- hide role-gated embedded form references
- **tables**: resolved top custom role bypasses row-level scoping (GAP #1)
- clamp cron setTimeout delay to avoid 32-bit overflow busy-loop
- **auth**: route every admin-tier guard through one isAdminTier predicate
- **connections**: resolve $env.VAR in oauth2 props before the provider flow
- admit custom top-role operators to OpenAPI docs endpoints
- **tables**: make user-preferences + saved-views repos dialect-aware (SQLite 500)
- **admin**: render typed create-form controls in the record grid
- **ai**: make Ollama agent chat work out of the box (no API key)
- **account**: make GDPR self-service export work on the SQLite default
- **build**: stop license script from double-stamping generated CSS assets
- **auth**: exclude agent service users from admin-bootstrap preconditions
- **admin**: diff against effective baseline (published-else-booted)
- **security**: tolerate attribute/junk HTML end tags in search-index regexes

## [0.11.0](https://github.com/sovrium/sovrium/compare/v0.10.0...v0.11.0) (2026-06-17)

### Features

- RAG: opt-in sqlite-vec ANN + FTS5 hybrid retrieval
- **pages**: alert-dialog confirm dispatches its configured automation action
- **automations**: approval action pauses run, resolves via run-scoped approve/reject
- record-context submit fields for schema-config editors
- hydrate reverse one-to-many collections in record-trigger envelope (GAP-J2)
- docs-article breadcrumb + "View as Markdown" header
- implement tail-logs host effect for host log drain
- icon variant for theme-toggle component
- TOC scroll-spy + prose spacing fixes for docs markdown
- collapsible docs sidebar via contentDir.nav.collapsed
- content-body search with highlighted excerpts in command palette
- add commandPalette opt-out to AppSchema
- **pages,forms,automations**: KPI SSR label, $record prefill, relationship hydration, validate-config (Clusters I+J)
- **docs**: adopt groupLabels, JSON-LD synthesis, generated llms.txt, theme toggle with light mode
- **theming**: theme-toggle component, theme.colorScheme, no-FOUC color-scheme head script
- **seo**: auto-generate /llms.txt and /llms-full.txt from contentDir pages
- **seo**: auto-synthesize TechArticle + BreadcrumbList JSON-LD for contentDir pages
- **pages**: contentDir nav groupLabels + humanize, skip link, code-copy button
- **automations,tables**: comment-thread email recipients + composite row-level predicates (Cluster E)
- **pages**: read-only record-field display + dialog mounts closed (platform gap Cluster D)
- **islands**: structured-form & AI-agent schema-config editors (platform gap B10)
- **automations**: host env-var injection with secret resolution (platform gap B9)
- **automations**: per-app resource-quota registry (platform gap B5)
- **automations**: reverse-proxy ingress + custom-domain TLS (platform gap B4)
- **automations**: multi-version process supervisor registry (platform gap B2)
- **automations**: per-tenant database provisioning registry (platform gap B3)
- **automations**: cloud orchestration action handler (platform gap B1)
- **islands**: JSON & YAML schema-config editors (platform gap B10)
- **auth**: role-aware login landing (onSuccess role-landing)
- **forms**: configurable/localizable CRUD labels + dialog formRef

### Bug Fixes

- resolve ESLint issues from the docs UX-fix campaign
- do not force inline display:inline-block on image elements
- **css**: apply precompiled-file gate in production CSS branch
- **forms**: visibility-gated formRefs don't 404 the page — resolve FORMS-017
- **automations**: hydrated record fields stringify as their FK id
- **pages,forms**: automation/logout buttons + embedded-form runtime (Cluster H)
- **auth**: respect display:none hide-gate on full-width auth-form wrapper
- **seo**: recognize hardcoded-language page paths in sitemap and hreflang alternates
- **automations**: hydrate USER fields in record-event trigger envelope (Cluster G2 / GAP-20)
- **seo**: synthesize canonical, hreflang alternates, and Open Graph meta for contentDir pages
- **seo**: expand contentDir pages in sitemap + index them in command-search
- **automations**: http JSON response body + comment owner-fallback custom created-by (Cluster G1)
- **pages**: 301-redirect bare /:lang and return real 404 for unknown contentDir slugs
- **records,forms**: records-API custom created-by + form-create fires record automations (Cluster F)
- **records**: narrow readonly write-reject to truly-computed types (Cluster B follow-up)
- **automations,tables**: filter OR logic + cron run-now + formula int-division CAST (Cluster C)
- **automations,records**: connection $env. resolution + overridable field defaults (Cluster B)
- **records**: authorship for automation + form record writes (platform gap Cluster A)
- **security**: SSRF-guard file:upload action source resolution (Finding #8)
- **tables**: single-record GET row-level read 404'd users on their own id-scoped record
- remediate 7 security findings (AI-SQL, SVG XSS, NODE_ENV coupling, fail-closed, committed secrets)
- restore app boot and the branded accept-invitation page
- **db**: emit ISO-8601 timestamps for SQLite auto-timestamp defaults
- resolve raw $t: tokens in Twitter card meta tags
- **ui**: correct docs markdown layout and polish the docs site
- **auth**: render auth form full-width to match design-system auth layout
- **docs**: correct markdown locale, empty article body, and frontmatter meta
- **auth**: treat the highest-level role as admin-equivalent
- **css**: honor string-valued flex/grid layout props
- exclude non-FK relationship edges from table-creation dependency sort
- compute view-only-referencing formulas in the VIEW (rollup/lookup/count)
- resolve relationship FK column type from referenced table's primary key

## [0.10.0](https://github.com/sovrium/sovrium/compare/v0.9.0...v0.10.0) (2026-06-02)

### Features

- AI-compute async refinement via real provider on both engines
- AI-compute deterministic baseline on both engines + two-phase scaffolding
- RAG works on SQLite via BLOB embeddings + app-side cosine
- **comments**: filter non-admin comment list to approved-only
- **comments**: persist resolved moderation status on create
- **comments**: surface guest name in comment thread
- **comments**: persist guest identity on comment create

### Bug Fixes

- map numeric precision to SQL scale, not total digits (#15)
- defer FK enforcement during SQLite schema-migration transaction
- align SQLite field-value serialization with Postgres
- emit ISO-8601 timestamps from SQLite updated_at trigger
- **types**: export DeleteViewTarget so @sovrium/types .d.ts emit succeeds
- harden email validation and HTML-tag regexes flagged by CodeQL
- **css**: compile per-app CSS under ECO_DESIGN_LAYER=off (light parity)
- **css**: serve per-app CSS when app adds candidates beyond builtin
- **comments**: persist pending/rejected comments so admin queue lists them

## [0.9.0](https://github.com/sovrium/sovrium/compare/v0.8.1...v0.9.0) (2026-05-31)

### Features

- **infrastructure**: implement user-view + user-table-preferences repository live layers
- **application**: define UserViewRepository + UserTablePreferencesRepository ports
- **api**: add sliding-window rate-limiter for /api/shared-views/*
- **auth**: hydrate SessionInfo.effectiveRoles in session-context resolution
- **domain**: add Zod response schemas for user-views + user-table-preferences
- **application**: extract user-table-preferences use-cases as Effect programs
- **application**: extract user-views use-cases as Effect programs
- **account**: emit account.deletion.scheduled + purged audit events
- **infrastructure**: add Drizzle-backed audit-log store with dual-dialect helpers
- **api**: add audit-log action-catalog entries for account.deletion.scheduled + purged
- **db**: drizzle migrations restoring audit_log for PG + SQLite
- **domain**: add audit-log Drizzle schema for PG + SQLite
- **api**: validate PATCH bodies for user-table-preferences + user-views
- **domain**: add Zod PATCH schemas for user-prefs + user-views
- **design-system**: contract proof — drift gate + smoke tests + ECO_DESIGN_LAYER env var
- **design-system**: add + prestyle read-only cell renderers (user/relational/status/formula/geolocation/count/json/array/code)
- **runtime-views**: 404 for cross-table share
- **design-system**: prestyle field-type affordances (rating/currency/percentage/color/attachments) with var-fallback recipe
- **runtime-views**: URL contract + shared-view lookup
- **design-system**: prestyle specialty + ai surfaces (comments/lang-switcher/reorderable-list/time-picker/ai-chat) with var-fallback recipe
- **runtime-views**: Share button generates view link
- **design-system**: prestyle interactive + content surfaces (link/button-group/icon/image/iframe/audio/video/search) with var-fallback recipe
- **design-system**: prestyle display surfaces (carousel/empty-state/list-item/scroll-area/speech-bubble/static-table/timeline) with var-fallback recipe
- **runtime-views**: drain remaining save-personal-views + cycle-4 deferred fixmes
- **runtime-views**: wire the saved-views surface — save, apply and delete personal views
- **data-table**: runtime group-by picker + collapsible groups
- **design-system**: prestyle typography (heading/paragraph/code/blockquote/list) with var-fallback recipe
- **design-system**: prestyle data surfaces (data-table chrome + kanban + chart shells) with var-fallback recipe
- **pages**: runtime multi-sort + view switcher
- **design-system**: prestyle form surfaces (form-card + file-upload dropzone) with var-fallback recipe
- **design-system**: prestyle layout surfaces (card + divider) with var-fallback recipe
- **pages**: runtime filter builder
- **design-system**: prestyle navigation surfaces (breadcrumb/pagination) with var-fallback recipe
- **design-system**: prestyle feedback surfaces (badge/alert/skeleton/progress) with var-fallback recipe
- **pages**: user table preferences runtime
- **design-system**: prestyle tabs + accordion islands with var-fallback recipe
- **design-system**: prestyle overlay islands (dialog/popover/tooltip/drawer/menu) with var-fallback recipe
- **design-system**: prestyle date-picker islands with var-fallback recipe
- **design-system**: prestyle numeric islands (number-input, slider) with var-fallback recipe
- **design-system**: prestyle toggle/switch/toggle-group islands with var-fallback recipe
- **design-system**: prestyle select island with var-fallback recipe
- **design-system**: prestyle input renderer with state defaults
- **design-system**: prestyle button-renderer with variant/size/state defaults
- **pages**: tabs renders React children + nested forms get collection record
- **design-system**: prestyled-by-default islands contract + css-var helper
- **pages**: drawer save closes + sibling table refreshes
- **pages**: guest-comment storage + inline form runtime
- **pages**: single-level threading — reply UI + collection auto-bind + API depth check
- **pages**: synthesized CRUD update obeys table-update perms
- **data-components**: sort-direction indicator
- **pages**: alert dismissibility via event-delegated toggle
- **data-components**: column-visibility drag-reorder
- **pages**: record-detail composition — tabs / openDrawer dispatch / data-form alias / CRUD synthesis
- **pages**: moderation pipeline — manual queue + autoApprove + PATCH-status + auth-required
- **css**: ship Source Serif 4 italic via inline @font-face
- **pages**: spam guards — rate-limit + link-threshold + blocked-words + guest-comment auth-exemption
- **automations**: wire comment trigger to fire on approved comments
- **pages**: thread session into comment-thread island props
- **pages**: page-search client island — interactive results UX
- **pages**: comment thread + count hydration islands
- **pages**: SSR comment form skeleton + honeypot + schema foundation
- **pages**: pageSearch SSR placeholder + renderer dispatch
- **pages**: pre-boot search-index generation for sovrium start
- **pages**: data-sovrium-search-body marker + indexer narrowing
- **pages**: Sovrium-native search indexer
- **pages**: schema+routes foundation — user_saved_views + user_table_preferences
- **pages**: activation gate predicate + build-path stub
- **forms**: F-04 — admin analytics & responses dashboard + drain 11 specs
- **sovrium**: fix five bugs found while building an app on it
- **pages**: close static-build access leak
- **pages**: pageSearch component schema stub + spec corpus
- **pages**: schema prep — OpenDrawerActionSchema + 10 narrowing fixes
- **forms**: F-03 — anti-spam rate-limit + IP hash-on-write + drain 6 specs
- **buckets**: B-01 — attachment field signed-URL enrichment + drain 6 specs
- **schema**: schema_prune retention resolver + REST handler + MCP tool
- **automations**: AU-03 — auth-event dispatch bridge + drain 3 specs
- **automations**: AU-02 — concurrency scheduler + cancel-mid-flight + drain 2 specs
- **cli**: quiet better-auth verifier + admin display in banner
- **cli**: record a config version on reload, with drift detection
- **admin**: ADM-1 — GET /api/admin/users/overview endpoint + drain 6 specs
- **pages**: P-05 — text component markdown rendering + drain 6 specs
- **pages**: P-06 — TOC renderer (auto-anchor headings, sticky nav) + drain 5 specs
- **pages**: P-07 — add FetchActionSchema + drain 6 toast specs
- **cli**: scaffold public/ in init for web-facing templates
- **infra**: harden setupPublicDirRoute with realpath + secret-blocklist
- **cli**: default --publicDir to <app.yaml dir>/public with opt-out flag
- **pages**: add appUrl deep-link metadata to TwitterCardSchema
- **automations**: RUNS-004 filter halts surface as run.status='skipped' (+ remove fossilized RUNS-011)

### Bug Fixes

- **comments**: return genuine 404 for missing records instead of synthesized envelopes
- **comments**: strip commenter email from comment + record-history APIs
- **islands**: make data-table skeleton rows inert during loading
- **cli**: init scaffolding is additive — never clobbers existing public/ files
- **islands**: restore canonical primary/overlay tokens on form-control + scroll-area islands
- **theme**: destructive button/badge use destructive token, not primary
- **design-system**: F7 hover-card locator + F12 comment-thread Q1/Q2a chrome
- **specs**: APP_SCHEMA_FILE env var for schemas exceeding ARG_MAX
- **css**: safelist runtime-template-literal arbitrary classes (bg-[var(--sv-*,…)])
- **database**: reset getDb() memo to isolate DATABASE_URL-pinning tests
- **audit-log**: silence expected missing-table warning on boot reset
- **auth**: guard set-role update hook against null user for non-existent target
- **cli**: stop sovrium build aborting on a missing publicDir + restore CSS-path log
- **rendering**: guard TOC resolver walkers against string children
- **design-system**: break --sv-bg* cycle so light-mode primary buttons render readable text
- **design-system**: wire V1_ALIAS_BRIDGE for prestyled override channel + document layer-off outlier
- **islands**: generalise operator-vocabulary bridge in evaluatePredicate
- **islands**: bridge UI/API/domain operator vocabularies for is-any-of/is-none-of
- **css**: boost dark cascade specificity to defeat trailing :root rules
- **css**: safelist font-serif so the v1 grace-note utility survives
- **css**: switch Source Serif @font-face to format('woff2')
- **css**: use :is() instead of :where() for dark-mode root cascade
- **css,design-system**: safelist dynamic Tailwind patterns + theme-aware section backgrounds
- **automations**: AU-01 — single-encode jsonb state writes + drain 4 specs
- **cli**: admin create works bare; bootstrap token in startup banner

## [0.8.1](https://github.com/sovrium/sovrium/compare/v0.8.0...v0.8.1) (2026-05-25)

### Bug Fixes

- **database**: preserve auto-generated lookup views across boots

## [0.8.0](https://github.com/sovrium/sovrium/compare/v0.7.2...v0.8.0) (2026-05-25)

### Features

- **database**: emit SQLite INSTEAD OF triggers for view-backed tables
- **database**: align SQLite dynamic-table default id to INTEGER
- **pages-social**: add comments + commentCount page components (SSR scaffolding tier)
- **admin-automations**: drain overview.spec.ts (8 fixmes → GREEN)
- **data-components**: accessible labels on the runtime sort-direction indicator
- **data-components**: accessible toggles in the runtime column-visibility menu
- **data-components**: navigate on a data-table row click, with row-field tokens in the path
- **data-components**: top-level label and confirm on the button component
- **data-components**: render select columns as a select in standalone forms
- **pages-layout**: drain divider-spacer specs — divider + spacer renderer bodies
- **pages-layout**: drain divider-spacer — add divider + spacer renderers (HR with style/label, sized div spacer); rename structural-components.ts to .tsx for JSX
- **pages-layout**: drain basic-app-shell + app-shell-sidebar — honor navigation-menu className for vertical layout
- **pages-layout**: drain sidebar-navigation-items + blockquote — add renderBlockquote + use aside-element for sidebar
- **admin-forms**: drain admin/forms — list/detail + submissions list/detail/bulk
- **ecoconception**: drain low-data-mode — operator-controlled render variant
- **ecoconception**: drain dashboard-overview — GET /api/admin/eco/overview
- **admin-buckets**: drain ADMIN-BUCKETS-LIST + OVERVIEW (16 of 17 GREEN)
- **form-controls**: drain field-composed-form-field specs
- **form-controls**: drain date-picker specs
- **form-controls**: drain slider + switch + checkbox + radio-group specs
- **form-controls**: drain combobox specs
- **form-controls**: drain time-picker + number-input specs
- **form-controls**: drain dropzone-file-upload + label specs
- **cli**: an add alias and dedicated help for the agents command
- **cli**: reject an unknown flag by name instead of falling through to start
- **admin**: drain ADMIN-CONFIG-VERSION + ADMIN-TABLES-OVERVIEW
- **forms**: partner role, defaultValue, formRef gates
- **forms**: availability.closedPage schema
- **pages-overlays**: add hover-card island + drain OVERLAY-029..034 + REGRESSION
- **pages-overlays**: wire drawer island hydration + drain DRAWER-001..004 + REGRESSION
- **pages-navigation**: drain dropdown-menu — render icons + fix top-level schema field pickup
- **pages-navigation**: drain split-button — register dropdown-menu/context-menu as island types
- **bootstrap**: skip the environment admin bootstrap once a user exists, and purge stale bootstrap tokens

### Bug Fixes

- **realtime**: dedup presence-sync by user.id, make leave connection-aware
- **cli**: honor --help on update command
- **forms**: coerce scalar values to arrays for multi-select column inserts
- **cli**: short-circuit start --help to prevent watch-mode hang
- **server**: make SIGUSR1 reload atomic with readFileSync
- **tables**: resolve FK column via reciprocalField in rollup and count generators
- **admin**: consolidate audit-log store — route bucket emits through emitAuditEvent
- **admin**: tighten audit-log schema + emit nextCursor: null
- **admin**: reconcile two versions of the audit-log foundation
- **pages-overlays**: import pickCompField, missing after a merge

## [0.7.2](https://github.com/sovrium/sovrium/compare/v0.7.1...v0.7.2) (2026-05-24)

### Features

- **i18n**: resolve translated page titles before they reach the command palette
- **ai**: do not persist a chat turn whose stream closed before its end marker
- **api**: drain mcp-schema-tools.spec — wire 7 MCP parity tools + family catalog (partial)
- **api**: opt-in boot-time seeding of the config version history (SOVRIUM_BOOT_SEED_VERSION)

### Bug Fixes

- **islands**: set data-island-ready after Suspense resolves so spec gates see hydrated DOM

## [0.7.1](https://github.com/sovrium/sovrium/compare/v0.7.0...v0.7.1) (2026-05-24)

### Bug Fixes

- **database**: close schema-persistence + lookup-VIEW + webhook-log + ILIKE + JSONB-increment + user_access + CSS-resolver dialect leaks on SQLite
- **database**: close CHECK-constraint + DROP-CASCADE dialect leaks on SQLite
- **database**: make user-field FK constraint dialect-aware (auth.user vs auth_user)

## [0.7.0](https://github.com/sovrium/sovrium/compare/v0.6.2...v0.7.0) (2026-05-24)

### BREAKING CHANGES

- **admin**: remove audit-log feature

### Features

- **pages/navigation**: add triggerLabel to dropdown-menu schema + island
- **pages/overlays**: dialog component-type + alert-dialog branch
- **pages/display**: badge status-indicator variant
- **pages**: code-block component + landmine rest of layout (CONTENT-006..009)
- **pages**: activate skeleton + progress specs (OVERLAY-035..042, OVERLAY-043..049)
- **pages**: button-group + pagination components
- **pages**: implement breadcrumb component
- **pages**: wire tooltip island hydration
- link global stylesheet from form-page <head> + landmine markers for embedding specs
- schema diff + export admin endpoints
- SSR honeypot rendering + spam isolation
- X-Sovrium-Config header surfaces driftStatus
- **automations**: protect standard OAuth2 params from extraAuthParams/extraTokenParams override
- form access control gate + submitter id capture
- **automations**: implement record/upsert action operator
- surface driftStatus + source in schema status
- **pages**: wire popover island hydration + trigger/content
- draft rebase endpoint (REST + MCP)
- **automations**: implement record/delete action operator
- embed route gating + frame-ancestors CSP
- **pages**: video embed auto-conversion, track subtitles, autoplay mapping
- **automations**: HMAC-sign outgoing webhook payloads with props.secret
- form availability windows, atomic submission cap, honeypot anti-spam
- expose draftStale in schema status envelope
- **automations**: expose step outputs under .result alias for chaining
- **pages**: implement list search-first display
- single-page form field groups
- per-form display overrides
- implement calendar + kanban component search bars
- standalone form prefill resolution
- implement progress + skeleton feedback components
- runtime /sitemap.xml + /robots.txt
- form $t: resolution against app catalog
- signed URL API endpoint auth + Content-Disposition

### Bug Fixes

- **account**: complete audit_log writer + protection removal (post a76f3608c)
- **observability**: emit namespaced [<domain>] console.error on 500 paths across 12 api/routes files
- **database**: add 7 Better-Auth dialect-schema selectors + 3 aggregate-cast helpers; sweep 18+4 PG-only call sites
- **theming**: finish bg/fg → background/foreground token rename in 3 missed files
- **analytics**: wrap event properties in jsonbLiteral to restore JSONB object storage
- **observability**: namespace-log 500 paths in webhook + analytics + activity routes
- **database**: close analytics + activity-log PG-isms via dialect-aware SQL helpers
- **automations**: embed TypeScript lib.d.ts in compiled binary for runTypescript validator
- **database**: route 21 repositories through dialect-aware schema resolver
- **pages**: tooltip island registry reads tooltipContent from rawProps fallback

## [0.6.2](https://github.com/sovrium/sovrium/compare/v0.6.1...v0.6.2) (2026-05-23)

_No user-facing changes in this release._

## [0.6.1](https://github.com/sovrium/sovrium/compare/v0.6.0...v0.6.1) (2026-05-23)

_No user-facing changes in this release._

## [0.6.0](https://github.com/sovrium/sovrium/compare/v0.5.3...v0.6.0) (2026-05-22)

### Features

- **cli**: add 3 starter templates + auto-install paired agent on init
- **cli**: array-element $ref resolves full-object-per-file
- **markdown-pages**: emit code-block theme name in compiled CSS (cluster 6)
- **markdown-pages**: collection nav + docs prev/next + 'none' layout (cluster 5)
- **markdown-pages**: $t: i18n interpolation in body (cluster 4)
- **markdown-pages**: :::container::: directives -> SSR components (cluster 3)
- **markdown-pages**: Shiki SSR code highlighting (cluster 2)
- **markdown-pages**: GFM rendering via markdown-it (cluster 1)
- **markdown-pages**: scaffold schema + RED specs for rich markdown website
- **cli**: add 'admin create' + 'secret generate', document env in --help, scaffold .env.example
- **cli**: support TypeScript config files in build/schema loading
- **cli**: scaffold .gitignore + Sovrium-guide CLAUDE.md in `sovrium init`
- **server**: consolidate runtime artifacts under ./.sovrium/ data dir
- **cli**: serve static-asset directory + live SEO routes from `sovrium start`
- **dev**: inject dev live-reload script, absent in production
- **dev**: GET /__sovrium_dev/reload SSE endpoint
- **dev**: rebuild client + island bundles in dev (skip memo)
- **dev**: SOVRIUM_DEV_NO_CACHE bypass for CSS + page caches

### Bug Fixes

- **palette**: close the navigate-then-reopen race in the command palette
- **theme**: de-cycle --sv-fg fallback chain so zero-config tooltip renders
- **database**: make Better Auth validators dialect-aware (SQLite + Postgres)
- **markdown-pages**: preserve javascript:/data: links as href="#" sentinel
- **server**: warn about disabled email only when the config needs it
- **server**: stop NODE_ENV=development leaking dev behavior into test servers
- **cli**: gate dev-mode security warnings + quiet migration logs + add Mode banner phase
- **server**: keep the same port on watch reload, never silent port-0
- **cli**: clear CSS + page caches on watch reload
- **css**: include className candidate set in CSS cache key
- **cli**: qualify Homebrew formula as sovrium/tap/sovrium in update command
- **cli**: qualify Homebrew formula as sovrium/tap/sovrium in update command

### Performance Improvements

- **markdown**: extract content-dir filter helper + skip render probe in filter path

## [0.5.3](https://github.com/sovrium/sovrium/compare/v0.5.2...v0.5.3) (2026-05-22)

### Bug Fixes

- **assets**: exclude .ts examples from the embedded manifest
- **types**: fix declaration-emit errors blocking the release build
- **cli**: serve agents + init examples from embedded manifest
- **assets**: embed client/island/script bundles in the compiled binary
- **migrations**: embed drizzle migrations in the compiled binary
- **openapi**: resolve Sovrium version from build-time define in binaries

## [0.5.2](https://github.com/sovrium/sovrium/compare/v0.5.1...v0.5.2) (2026-05-21)

_No user-facing changes in this release._

## [0.5.1](https://github.com/sovrium/sovrium/compare/v0.5.0...v0.5.1) (2026-05-21)

### BREAKING CHANGES

- configure SQLite path via DATABASE_URL file: scheme, remove SQLITE_PATH

### Features

- **cli**: make `sovrium update` work regardless of install source

### Bug Fixes

- **cli**: repair Linux Homebrew/curl install + Scoop checksum

## [0.5.0](https://github.com/sovrium/sovrium/compare/v0.4.10...v0.5.0) (2026-05-21)

### Features

- **eslint**: ban literal palette colors in islands (design-system token guardrail)
- **css**: add mode-invariant scrim token for modal backdrops
- **api**: apply additive schema migrations live on publish (no restart)
- **islands**: add cn() class-merge primitive with canonical token groups
- **css**: inject design-system v1 as default token layer
- **eco**: wire ECO_IMAGE_FORMAT env var per standing rule R1
- **presentation**: add Effect.Stream → SSE bridge utility
- **pages,ai**: activate toast actions, agent tool-calling, agent RAG memory
- **automations**: activate file-action handlers (compress/extract-text/transform-image/generatePdf)
- add static page-output cache (ECO_PAGE_CACHE)
- **records-api**: real-time connection-status indicator
- **records-api**: real-time presence awareness
- **records-api**: real-time conflict detection + reconciliation
- **database**: close sqlite records-api + form + version + bootstrap gaps
- **records-api**: WebSocket transport for real-time subscriptions
- **records-api**: live SSE change-event delivery + subscription filtering
- **records-api**: data-table poll-mode auto-refresh
- **server**: boot with sqlite as default database
- **auth**: support sqlite provider in better-auth
- **database**: graceful degradation for sqlite mode
- **database**: sqlite dynamic-table ddl executor
- **database**: dialect-aware records crud callsite migration
- **records-api**: extend realtime API schemas for change/conflict/presence/transport
- **database**: dialect-aware ddl type mapping and literals
- **database**: dialect-aware raw-sql executor and introspection
- **database**: dual-dialect drizzle client
- **database**: dialect-aware drizzle-kit config
- **database**: add sqlite-core schema mirror
- **database**: add database dialect resolver

### Bug Fixes

- enforce S1 anti-enumeration + close RAG/validation/form gaps
- **css**: resolve zero-config island theming rendering unstyled surfaces
- **css**: emit hardcoded red palette via @theme static for dev/binary parity
- **css**: stop CSS compiler OOM from self-amplifying candidate scan
- **islands**: hydrate dialog/alert-dialog on standalone pages
- **css**: satisfy lint on default-theme-layer size + cn() test
- **autosave**: preserve pre-hydration form values + relax debounce wait
- **s1**: refine Better Auth 403→404 rewrite + align legacy specs
- **schema**: include source + fileChecksum in get-version projection
- **s1**: collapse remaining 403 sites in delete/read/comment handlers
- **auth**: collapse Better Auth admin/org 403 to 404 (S1)
- **s1**: return 404 for all unauthorized access — anti-enumeration
- **merge**: resolve post-merge ESLint nits
- **database**: close residual sqlite boot-path + schema-checksum gaps
- **pages**: repair post-merge regressions from drain branch merges

## [0.4.10](https://github.com/sovrium/sovrium/compare/v0.4.9...v0.4.10) (2026-05-18)

### Bug Fixes

- **server**: use a tagged error in validateStoragePublicAccessEnv

## [0.4.9](https://github.com/sovrium/sovrium/compare/v0.4.8...v0.4.9) (2026-05-18)

### Features

- **pages**: data-timeline component basic view
- **pages**: command palette quick actions
- **buckets**: public/private file access toggle
- **pages**: global command palette activation
- **buckets**: signed upload URLs with PUT serve path
- **records-api**: subscription handshake route alias
- **pages**: KPI grid layout with sparklines and thresholds
- **records-api**: real-time connection management specs
- **pages**: KPI card data component
- **pages**: cross-table search in command palette
- **records-api**: poll-mode interval validation
- **pages**: paste spreadsheet rows with type-mismatch flagging + undo
- **buckets**: single signed-URL endpoint with bucket RBAC
- **records-api**: data-source refreshMode configuration
- **pages**: form successPage onSuccess response
- **pages**: clipboard paste preview with column mapping
- **buckets**: batch signed-URL generation
- **pages**: copy data-table rows/cells to clipboard
- **buckets**: image transform LRU cache with ETag/304 support
- **tables**: real-time subscription SSE endpoint
- **pages**: auto-save status indicator (inline/toast/toolbar positions)
- **buckets**: named thumbnail preset transforms
- **buckets**: image quality (compression) transform parameter
- **tables**: webhook payload customization
- **pages**: file-upload form fields with thumbnails, limits, storage refs
- **pages**: auto-save saveMode configuration (auto/onBlur/manual)
- **tables**: webhook test endpoint with sample payload
- **pages**: form validation feedback — inline errors, summary banner, toasts
- **pages**: favorites + recent items in command palette
- **buckets**: original image preservation guarantees
- **tables**: webhook automatic retry policy with backoff
- **pages**: inline multi-step wizard layout with per-step validation
- **pages**: per-user favorite records with auto-injected star toggle
- **buckets**: on-the-fly image resize with dimension range validation
- **tables**: webhook delivery logs with history, filter, retry
- **pages**: form reset-after-success with preserveFields + wizard reset
- **pages**: reorderable-list component with keyboard reorder
- **buckets**: image format conversion + Accept-header negotiation
- **buckets**: image-transform crop modes
- **tables**: webhook authentication
- **buckets**: advanced bucket features + storage env validation
- **tables**: per-table outgoing webhooks
- **pages**: data-chart series styling
- **pages**: form auto-save
- **tables**: advanced table features
- **pages**: data-chart legend + tooltip
- **pages**: data-chart axis labels
- **pages**: data-table auto-save debounce timing
- **records-api**: optimistic-lock conflict detection on record update
- **pages**: implement data-chart aggregate functions
- **pages**: implement data-table inline auto-save

### Bug Fixes

- **buckets**: evict transform cache on file delete

## [0.4.8](https://github.com/sovrium/sovrium/compare/v0.4.7...v0.4.8) (2026-05-18)

_No user-facing changes in this release._

## [0.4.7](https://github.com/sovrium/sovrium/compare/v0.4.6...v0.4.7) (2026-05-18)

_No user-facing changes in this release._

## [0.4.6](https://github.com/sovrium/sovrium/compare/v0.4.5...v0.4.6) (2026-05-18)

### Bug Fixes

- compile theme-aware CSS in the standalone binary without native addons

## [0.4.5](https://github.com/sovrium/sovrium/compare/v0.4.4...v0.4.5) (2026-05-18)

_No user-facing changes in this release._

## [0.4.4](https://github.com/sovrium/sovrium/compare/v0.4.3...v0.4.4) (2026-05-18)

_No user-facing changes in this release._

## [0.4.3](https://github.com/sovrium/sovrium/compare/v0.4.2...v0.4.3) (2026-05-18)

_No user-facing changes in this release._

## [0.4.2](https://github.com/sovrium/sovrium/compare/v0.4.1...v0.4.2) (2026-05-18)

_No user-facing changes in this release._

## [0.4.1](https://github.com/sovrium/sovrium/compare/v0.4.0...v0.4.1) (2026-05-18)

### Features

- **automations**: implement digest/release automation action
- **automations**: implement digest/collect automation action
- **automations**: implement crypto/hash and crypto/hmac automation actions
- **automations**: implement auth/unbanUser automation action
- **automations**: implement auth/createUser automation action
- **automations**: implement auth/banUser automation action
- **automations**: implement auth/assignRole automation action
- **automations**: implement approval/request automation action
- **automations**: implement analytics/track automation action
- **automations**: tool-call validation for ai/agent action
- **automations**: implement ai/agent automation action
- **auth**: enforce group maxMembers capacity
- **auth**: implement group-based table permissions
- **auth**: implement group-based page access control
- **auth**: implement group-aware permission evaluation
- **auth**: implement admin API for group management
- **api**: implement schema-management version restore
- **api**: implement schema-management draft publish
- **security**: GDPR account export & deletion endpoints
- **api**: implement schema-management draft preview
- **api**: implement schema-management status endpoint + enablement gate
- **api**: implement schema-management draft lifecycle
- **api**: implement schema-management draft REST resources
- **api**: implement MCP schema-management tools
- **ai**: implement ai-tag compute trigger + model override
- **ai**: require AI_MODEL for openai-compatible provider
- **ai**: implement base-URL config for Ollama / local AI providers
- **ai**: propagate field-level maxTokens to AI compute calls
- **ai-chat**: implement automation triggering from chat
- **ai-chat**: implement AI chat tool calling
- **ai-chat**: implement AI chat record queries
- **ai**: enforce RBAC on knowledge-table embedding
- **ai**: document knowledge ingestion
- **ai**: learned-facts memory and agent-bound chat persistence
- **ai**: interactive ai-chat island
- **ai**: retrieval-augmented generation (RAG)
- **ai**: persist chat conversations to PostgreSQL
- **ai-chat**: field-level write enforcement for chat mutations
- **ai-chat**: implement AI chat record mutations
- **ai-chat**: implement AI chat rate limiting
- **ai-chat**: implement AI chat error handling
- **ai-chat**: implement AI chat cross-cutting concerns
- **ai-chat**: implement AI chat context block
- **ai-agents**: implement agent tools
- **ai-agents**: implement agent system prompts
- **ai-agents**: implement agent scheduling
- **ai-agents**: implement agent permissions
- **ai-agents**: implement agent limits
- **ai-agents**: implement agent definition
- **ai-agents**: implement agent cross-cutting rules
- **ai-agents**: implement human-in-the-loop agent approval

### Bug Fixes

- **forms**: bypass rich-text sanitizer for synthesized formRef markup
- replace regex HTML sanitizer with parser-based sanitize-html
- **security**: gate purge-due endpoint and wire the erasure scheduler
- **ai-chat**: correct escapeRegExp back-reference in shared NL parser

## [0.4.0](https://github.com/sovrium/sovrium/compare/v0.3.0...v0.4.0) (2026-05-14)

### Features

- **automations**: replay a run from the runs API, and count attempts per run
- **automations**: email the platform admin when an automation fails
- **automations**: deduplicate webhook deliveries, expose the attempt number to steps, and mark steps skipped on retry
- **automations**: report skipped steps, replay a run, and mark runs completed-with-errors
- **automations**: report exhausted runs, keep per-attempt history, and surface failure-handler details
- **automations**: enforce per-action and per-run timeouts, with a new 'timed-out' run status
- **automations**: detect infinite loops, limit concurrency, and rate-limit runs
- **automations**: automation-level retry with exponential backoff
- **automations**: file actions — list, get metadata, move, copy, delete, and sign a URL
- **automations**: file actions — parse CSV, download, and upload
- **automations**: a flow:stop action, plus HTTP PUT, PATCH and DELETE verbs
- **automations**: call another automation as a sub-automation, and trigger on its call or failure
- **automations**: delay and loop actions — wait, webhook, queue, and for-each
- **automations**: data actions — set, aggregate, sort, limit, deduplicate, merge, split, compare and lookup
- **tables**: ai-generate computed field type
- **tables**: ai-sentiment computed field type
- **tables**: ai-categorize computed field type
- **tables**: ai-summary computed field type
- **tables**: ai-extract computed field type
- **tables**: ai-translate computed field type
- **ai**: route AI requests by provider precedence via ECO_AI_PROVIDER_PRECEDENCE
- **automations**: a runtime-error contract for AI actions
- **automations**: ai:extract action
- **automations**: ai:classify action
- **automations**: ai:generate action
- **ai**: fail startup clearly when AI_PROVIDER is set but its API key is missing
- **ai**: honor temperature and maxTokens uniformly, and validate their range at startup
- **ai**: configure Anthropic Claude through environment variables
- **ai**: validate AI_MODEL at startup and warn on cross-provider mismatches
- **ai**: disable AI cleanly when AI_PROVIDER is unset
- **automations**: per-action retry and continueOnError, plus cross-step template resolution
- **automations**: reusable action templates in a top-level actions[] via $ref
- **tables**: ai-summary compute trigger + per-kind dispatch
- **ai**: add streaming completion to AiService port
- **ai**: add AiService port + Live layer + POST /api/ai/chat
- **pages**: D-4 basic-chart — visx bar chart island [FINAL DRAIN SPEC]
- **notifications**: N-3 email-digests — record-created → email channel
- **pages**: D-3 content-directory-collection — directory-of-md-files generator
- **pages**: D-2 file-based-markdown-content — page.source.file shortcut
- **pages**: D-1 markdown-page-mode — pages[].mode markdown primitive
- **pages**: G-2 gallery-options — masonry/grid + pagination + hover-overlay
- **pages**: G-1 gallery-card-grid — responsive card-grid island
- **pages**: L-3 calendar-interaction — eventClick / dateClick / drag-resize
- **pages**: L-2 event-display — colorField + maxEventsPerDay
- **pages**: L-1 basic-calendar — FullCalendar via React island
- **pages**: E-4 rss-feed-generation — RSS 2.0 feed at /feed.xml
- **pages**: E-3 category-tag-patterns — \$record.* substitution into dataSource.filter
- **pages**: E-2 slug-management — table.unique sugar + auto-slug derivation
- **pages**: E-1 draft-published-status — preview mode + auto-published_at
- **pages**: B-4 dynamic-seo-for-collections — generic deep $record substitution
- **pages**: B-3 collection-pagination-prevnext — adjacency tokens
- **pages**: B-1 collection-page-definition — pages[].mode collection resolver
- **forms**: F-14 one-question-at-a-time — Typeform-style sequential rendering
- **forms**: F-13 multi-step — server-mediated step navigation + draft store
- **forms**: F-12 conditional-logic — visibleWhen/requiredWhen/disabledWhen evaluator
- **forms**: F-11 file-uploads — bucket-backed multipart submit
- **forms**: F-10 onsuccess-and-onerror — runtime IIFE for SSR-only forms
- **forms**: F-9 submission-storage — dual-write transactional ledger lifecycle
- **mcp**: row #38 X-2 client — Sovrium agents as MCP consumers
- **mcp**: row #37 X-1 cross-cutting — independence guarantees
- **mcp**: row #36 M-14 server-internals — full admin metadata surface
- **mcp**: row #35 M-13 server-audit — system.ai_tool_calls audit log
- **mcp**: row #34 M-12 server-rate-limit — sliding-window per-token enforcement
- **mcp**: row #31 M-9 server-actions — action templates as MCP tools
- **mcp**: row #30 M-8 server-automations — manual triggers as MCP tools
- **mcp**: row #29 M-7 server-tables — fieldExposure modes + per-field JSON Schema
- **mcp**: row #28 M-6 server-rbac — RBAC + Z-3 row-level enforcement
- **mcp**: row #27 M-5 server-auth-oauth — Better Auth OAuth bearer
- **mcp**: row #25 M-3 server-transport — stdio + streamable-http
- **mcp**: row #24 M-2 server-discovery — tool annotations + role filtering
- **mcp**: row #23 M-1 keystone — mount /mcp from MCP_ENABLED env var
- **automations**: row #21 record/read action — id-shorthand + filter
- **auth**: add no-config bootstrap-token flow for first-admin claim

### Bug Fixes

- implement file type validation for attachment fields
- **forms**: use immutable conditional spread for formAttributes

## [0.3.0](https://github.com/sovrium/sovrium/compare/v0.2.11...v0.3.0) (2026-05-09)

_No user-facing changes in this release._

## [0.2.11](https://github.com/sovrium/sovrium/compare/v0.2.10...v0.2.11) (2026-03-17)

### Bug Fixes

- preserve runtime NODE_ENV detection in production bundle

## [0.2.10](https://github.com/sovrium/sovrium/compare/v0.2.9...v0.2.10) (2026-03-17)

_No user-facing changes in this release._

## [0.2.9](https://github.com/sovrium/sovrium/compare/v0.2.8...v0.2.9) (2026-03-17)

### Features

- add pagination with numbered nav and load-more styles
- add single-record 404 handling and filter/sort query engine
- add session visibility, OAuth social login, and password reset

### Bug Fixes

- resolve CSS compilation deadlock from bundler NODE_ENV inlining

## [0.2.8](https://github.com/sovrium/sovrium/compare/v0.2.7...v0.2.8) (2026-03-17)

### Features

- add production CSS pre-compilation via build command

### Bug Fixes

- suppress CodeQL XSS false positive and fix nodemailer ESLint errors
- defer email config resolution to prevent SMTP error on CLI startup

## [0.2.7](https://github.com/sovrium/sovrium/compare/v0.2.6...v0.2.7) (2026-03-16)

### Features

- wire allowSignUp to Better Auth disableSignUp option
- restrict OpenAPI documentation endpoints to admin users only
- implement page access control for 14 E2E specs (public, auth, role-based)
- implement auth form rendering for login and signup E2E specs (10 tests)
- implement data-table island features for 5 E2E spec files (27 tests)

### Bug Fixes

- resolve 30 broken E2E tests with static build layer and session-aware access control
- resolve sovrium --help failing with "No configuration provided"
- prevent CSS compilation hang on Linux from missing native binaries
- resolve 3 CodeQL security alerts (XSS, open redirect, URL sanitization)

## [0.2.6](https://github.com/sovrium/sovrium/compare/v0.2.5...v0.2.6) (2026-03-16)

_No user-facing changes in this release._

## [0.2.5](https://github.com/sovrium/sovrium/compare/v0.2.4...v0.2.5) (2026-03-16)

### Features

- implement actual DB querying for table data source binding
- implement table data source binding for page sections

### Bug Fixes

- resolve package paths correctly when running as npm dependency

## [0.2.4](https://github.com/sovrium/sovrium/compare/v0.2.3...v0.2.4) (2026-03-13)

### Bug Fixes

- resolve drizzle migrations folder relative to package root

## [0.2.3](https://github.com/sovrium/sovrium/compare/v0.2.2...v0.2.3) (2026-03-13)

_No user-facing changes in this release._

## [0.2.2](https://github.com/sovrium/sovrium/compare/v0.2.1...v0.2.2) (2026-03-04)

### Bug Fixes

- resolve Sovrium package version from package root instead of CWD

## [0.2.1](https://github.com/sovrium/sovrium/compare/v0.2.0...v0.2.1) (2026-03-04)

### Bug Fixes

- support the shorthand auth strategy format
- import z from @hono/zod-openapi for .openapi() method support
- resolve internal asset paths relative to package root

## [0.2.0](https://github.com/sovrium/sovrium/compare/v0.1.1...v0.2.0) (2026-03-04)

### Bug Fixes

- resolve quality pipeline failures (unit test, knip)

## [0.1.1](https://github.com/sovrium/sovrium/compare/v0.1.0...v0.1.1) (2026-03-04)

### Features

- **api**: expand OpenAPI schema with full REST API routes

### Bug Fixes

- preserve CSS custom properties in style parser
- **website**: strip Prettier whitespace from code blocks in static build

## [0.1.0](https://github.com/sovrium/sovrium/compare/v0.0.2...v0.1.0) (2026-03-03)

_No user-facing changes in this release._

## [0.0.2](https://github.com/sovrium/sovrium/compare/v0.0.1...v0.0.2) (2026-03-03)

_No user-facing changes in this release._
