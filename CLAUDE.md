# Agent instructions

A single-page Kanban board in plain HTML, CSS and JavaScript. Cards are records with user-defined properties, grouped into columns by one property. Boards live in Firestore (project `shoe-slowernet`; database `shoe-test` on localhost, `shoe-prod` elsewhere) and open at `/b/<id>`. People sign in with Google (Firebase Authentication); a board is private to its owner and the email addresses the owner invites. No build step and no package.json for the app; Playwright tests live in `tests/` with their own `package.json`.

## Project layout

| File | Contents |
|---|---|
| `public/` | Everything Firebase Hosting serves; nothing outside it is deployed |
| `public/index.html` | Markup for the screens (sign-in, start, loading, not found, no access, board), toolbar menu and drawers. An inline script in `<head>` defines the DOM helpers `qs`, `qsa`, `ready` and `el` |
| `public/app.js` | ES module with the `KanbanApp` class: start-up, routing and screens, snapshots, `write()`, banners, online state, view settings, theme, drawers (`setupDrawers`, one right drawer at a time), the property visibility drawer, event wiring. Attaches the method groups below with `Object.assign(KanbanApp.prototype, ...)` |
| `public/board.js` | `boardMethods`: columns, board rendering, cards, pills, drag and drop |
| `public/card-modal.js` | `cardModalMethods`: opening, refreshing and closing the card drawer, property fields |
| `public/sharing.js` | `sharingMethods`: board name in the toolbar, owner-only controls, Share drawer (invite and remove members) |
| `public/property-editor.js` | `propertyEditorMethods`: property editor, options, `applyOptionChanges`, `convertPropertyType`, `saveProperty`, add and delete property |
| `public/import-export.js` | `importExportMethods`: validate, normalize and coerce imports, export, legacy download, file drop; `LEGACY_KEYS` |
| `public/utils.js` | Plain helpers (dates, colours, `deepEqual`, `downloadJSON`, IDs) and `utilMethods` exposing them on the app |
| `public/store.js` | ES module; the only code that talks to Firestore (Firebase JS SDK 13.4.0 from gstatic): board IDs, board list, claim, subscriptions, writes |
| `public/auth.js` | ES module; the only code that talks to Firebase Auth: Google popup sign-in, sign-out, `onUserChange`, `currentEmail()` (lowercased) |
| `public/firebase-config.js` | Public Firebase web config (not secret) |
| `public/icons.js` | Lucide icon path data and `icon(name, size)`. Elements with `data-icon="name"` get their icon on page load |
| `public/style.css` | All styles. Colors and spacing come from CSS variables in `:root`, overridden under `[data-theme="dark"]` |
| `firestore.rules`, `firebase.json`, `.firebaserc` | Security rules (deployed to both databases): access by verified, lowercased email; members read and edit, only the owner changes members or deletes; an ownerless board can be claimed. Hosting config with the `/b/**` rewrite |
| `tests/` | Playwright Test specs and helpers; `package.json` for test tooling only |
| `tests/fixtures/roadmap.json` | 32 roadmap cards with 10 custom properties, in the app's import format; test data |
| `docs/` | Plans, notes and specs (`docs/dietpowers/` holds dietpowers specs and plans) |

SortableJS loads from a CDN with `defer`.

### Data model

- Board document `boards/{id}`: `version`, `createdAt`, `name`, `ownerEmail`, `memberEmails` (lowercased, always including the owner) and `properties`; cards live in the `boards/{id}/cards` subcollection. A board without `ownerEmail` predates sign-in: the first signed-in person to open it is asked to claim it and, on accepting, becomes its sole owner and member. Anyone holding an old link can do this; the spec accepts that risk.
- `schema`: the in-memory array of property definitions `{ id, name, type, visible, order, options, optionColors, columnOrder }`, built from `boards/{id}.properties` (a map keyed by id) and sorted by `order`. `visible` is not stored on the board: it comes from the person's hidden list in `kanban_view_<boardId>`. The first is the built-in Title property (`isTitle: true`).
- `records`: cards `{ id, title, description, values: { [propertyId]: value }, position }`. Empty values are `null`.
- `viewState`: `{ groupBy: propertyId }`.
- Property types: `text`, `number`, `select`, `multi-select` (array value), `date` (`YYYY-MM-DD` string), `checkbox` (boolean).
- localStorage keys: `kanban_view_<boardId>` (grouping and hidden properties, per person), `kanban_theme`. `kanban_schema`, `kanban_records` and `kanban_view` hold pre-Firestore boards, offered for download (`LEGACY_KEYS`).
- Column keys on the board are strings. Convert them back to typed values with `columnKeyToValue`.

## Running and verifying

- Start the dev server from the project root: `firebase emulators:start --only hosting`. The app runs at `http://localhost:8888` and reads and writes the real `shoe-test` database.
- Deploy rule changes to `shoe-test` only with `firebase deploy --only firestore:shoe-test --project shoe-slowernet`. `firebase deploy --only firestore` publishes `firestore.rules` to both `shoe-test` and `shoe-prod`; deploying to `shoe-prod` or deploying the site (`firebase deploy`) is outward-facing; ask first.
- Tests: `npm --prefix tests install` once, then `npm --prefix tests test` (starts the Hosting emulator if it is not running). Tests create boards in `shoe-test` through the Firebase Admin SDK and delete them afterwards.
- Tests read the service-account key from `.secrets/service-account.json` (gitignored), or from `GOOGLE_APPLICATION_CREDENTIALS` if set. Test users are the fixed `USERS` emails in `tests/helpers.js`, kept in the real `shoe-slowernet` Auth project and reused across runs.
- Test a change by running it in the browser (Playwright), never by reading the code alone. Report what you observed: screenshots, console output, stored values. Say plainly what you did not check.
- The Playwright browser window may be the one the user is looking at, signed in to their own Google account. Ask before creating, importing into, deleting or resetting boards in it.
- For test data, import `tests/fixtures/roadmap.json` through the app (`app.loadFromFile`) so it goes through validation and normalization.

## Priority when instructions conflict

1. Working code over perfect code
2. Conciseness over comprehensiveness
3. Standards compliance over personal preference

## Development workflow

### Git operations

- Use git commands for file operations: `git rm` instead of `rm`, `git mv` instead of `mv`, so history follows the file. New files can be created normally, then `git add`.
- No git state changes (commit, push, checkout, reset, rebase, merge, stash) without explicit approval.

### Documentation

- When I say "store this" after you produce an extended plan or summary, store it in `docs/`
- Ideas go in `docs/ideas.md`
- When you update a documentation file, update its table of contents

## Code standards

### Coding approach

- Avoid rewriting or restructuring working code unnecessarily
- Make only the changes needed for the stated goal; flag other problems instead of fixing them
- Ask when unsure about existing patterns

### All code

- Favor simplicity, fewer dependencies, concise code
- Naming: PascalCase classes, camelCase methods and variables, kebab-case CSS classes
- Indentation: 4 spaces in JS and CSS; tabs in `index.html`
- Comments: one line, only when the code cannot say it itself
- Error handling: `try`/`catch` around parsing and file reads, `alert` for user-facing errors, graceful degradation
- No emojis in code, UI or Markdown (unicode ✓ and ✗ are acceptable in Markdown). Use Lucide icons via `icon()` or `data-icon` in the UI
- Sentence case for Markdown headings and UI labels

### JavaScript

- No frameworks or heavy libraries
- No semicolons except when required (line starts with `[`, `(`, `` ` ``, `+`, `-`, `/`); use a leading semicolon for IIFEs: `;(() => {})()`
- Load external JS with `defer`
- Wrap inline JS that touches the DOM in `ready()` (DOMContentLoaded)
- Arrow functions, `const`/`let` (never `var`), template literals for interpolation, single quotes otherwise
- Prefer destructuring, spread, optional chaining (`?.`), nullish coalescing (`??`)
- Ternaries and guard clauses over nested if/else
- `async`/`await` over `.then()` chains

### Consistency checks

Before finishing a change, check that it matches the existing patterns:

- DOM: build elements with `el()` and look them up with `qs`/`qsa`. Put user text in with `text:` or `textContent`, never `innerHTML`
- Data: read through `getProperty`/`getRecord`. Write cards through `setRecordPropertyValue`/`updateRecord`/`deleteRecord`, and properties through `saveProperty` or `store.updateBoard` with `properties.<id>` paths (stored shape from `toStoredProperty`). All writes go to Firestore through `write()`, which refuses while offline; the screen updates from the snapshot that follows
- After schema changes, call `updateGroupByDropdown()` and re-render the board
- Use `isSelectType(type)` rather than comparing to `'select'` and `'multi-select'` separately
- Colors and spacing: use the CSS variables, so dark mode works

When you notice an inconsistency, mention it and ask if I want it fixed, even if it's outside the immediate task.

## Communication style

- Be polite, friendly and direct
- Limit cheerleading phrases like "that's absolutely right" or "great question"
- Tell me when ideas are flawed, incomplete or poorly thought through
- Focus on practical problems and realistic solutions

### Writing style

These rules apply to chat replies, docs in `docs/`, commit messages and reports.

- Write for a smart non-specialist. Short, plain sentences.
- Say who did what, with the verb visible ("the import overwrites the schema"), not a nominalised chain ("schema overwrite dynamics").
- Never coin a term. Use names that already exist in the code or docs; if a label is needed, say what it refers to.
- No language tricks that make an observation sound like an insight: no catchy names, no gratuitous counterintuitive framing, no mic-drop sentences.
- No throat-clearing ("Great question", "Let's dive in"), no meta-commentary ("It's worth noting", "Here's the thing", "The key insight is"), no negation frames ("Not X, but Y"), no "load-bearing".
- No em dashes; use commas, colons, semicolons or full stops.
- Prefer concrete nouns and numbers ("12 cards in 3 columns") over abstractions ("the dataset").

### Reports and plans

For longer write-ups stored in `docs/`:

- Open with the short answer in a few plain sentences, then a table of contents.
- Sentence-case headings.
- Tables where they help comparison; short numbered lists over long paragraphs.
- State gaps plainly: what was not found, not checked, or uncertain.
