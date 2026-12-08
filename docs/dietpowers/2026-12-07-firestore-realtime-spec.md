# Spec: Firestore storage with real-time collaboration

Date: 2026-12-07. Brainstorm tracker: `.dietpowers/trackers/2026-12-07-firestore-realtime-brainstorm.md`.

## Goal

Move board storage from the browser's localStorage to Google Cloud Firestore so a small team can share a board by link and edit it together. In the partner's words: "move storage to firestore and support realtime collaborative editing. We don't need security beyond a long URL per project." Use case settled as **small team**: a handful of people open the same board link and sometimes edit at the same time; card moves and field changes show up live for everyone; two people editing different fields never overwrite each other.

## Constraints

- No build step and no `package.json` for the app. Test tooling lives in `tests/package.json` (dev only, never deployed). Firebase JS SDK **13.4.0**, loaded as ES modules from:
    - `https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js`
    - `https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js`
- Firestore default memory cache only. No `persistentLocalCache` (partner chose **online only**).
- Hosting: Firebase Hosting; site and security rules deploy together with `firebase deploy`.
- Board route: `/b/<boardId>`. Start screen: `/`.
- Board ID: 20 characters from `[a-z0-9]`, shown and stored as four groups of 5 joined by hyphens, e.g. `k3x9q-2m7p0-a8w5r-1t6zc` (23 characters). Canonical pattern: `^[a-z0-9]{5}(-[a-z0-9]{5}){3}$`. Space 36^20 ≈ 1.3 × 10^31.
- Firestore paths: `boards/{boardId}` and `boards/{boardId}/cards/{cardId}`.
- localStorage keys: `kanban_view_<boardId>` (per-person view settings), `kanban_theme` (global theme, unchanged). Legacy keys read only for download: `kanban_schema`, `kanban_records`, `kanban_view`.
- Batch size: at most 500 operations per `writeBatch` commit.
- Firebase project `shoe-slowernet` (Blaze plan) with two Firestore databases in `nam5`: `shoe-test`, used when `location.hostname` is `localhost` or `127.0.0.1`, and `shoe-prod`, used on all other hosts. No Firestore emulator. Local serving: Firebase Hosting emulator on port 8888.
- Remote changes appear in other open windows within 2 seconds on a normal connection.
- UI text, exact:
    - Offline banner: `Offline, editing paused`
    - Listener error banner: `Can't reach the board: <message>. Reload to try again.`
    - Property editor alerts: `Someone else deleted "<name>".` and `Someone else changed "<name>". Reopen it to see their changes.`
    - Write error banner: `Couldn't save your last change: <message>`
    - SDK load failure: `Couldn't load the app. Check your connection and reload.`
    - Loading: `Loading board...`
    - Missing board: `Board not found`
    - Start screen buttons: `New board`, `Download old board`
    - Menu item: `Copy link`; the existing `Delete database...` item becomes `Delete board...`
- Code follows `CLAUDE.md`: no semicolons, `el()`/`qs()` helpers, user text never in `innerHTML`, 4-space indentation in JS and CSS. One exception: the SDK-failure timer and the module script's `onerror` handler in `index.html` run outside `DOMContentLoaded`, because `DOMContentLoaded` waits for the module graph (see Errors).

> **Changed 2026-12-07:** development and tests use real Firestore instead of the emulator (from the Firestore emulator with project `demo-shoe` to project `shoe-slowernet` with databases `shoe-test` and `shoe-prod` in `nam5`, Blaze plan), and test tooling lives in `tests/package.json` (from no `package.json` anywhere). Why: Java is not installed, so the Firestore emulator cannot run; the partner said "npm modules are ok for testing", chose "remote" Firestore with "separate test and prod databases", and enabled billing after Spark refused a second database. Approved by the partner ("apply").

## Design

### Files

| File | Change |
|---|---|
| `store.js` (new, ES module) | The only file that talks to Firestore. Initializes the app from `firebase-config.js`, picks the database ID by hostname and calls `initializeFirestore(app, {}, databaseId)`, generates board IDs, subscribes, writes. |
| `firebase-config.js` (new, ES module) | `export default { apiKey, authDomain, projectId, appId, ... }`, the public web config of project `shoe-slowernet` (web app `shoe`), as printed by `firebase apps:sdkconfig web -P shoe-slowernet`. Committed. |
| `app.js` | Loaded as `<script type="module">`, imports `store.js`. Keeps in-memory `schema` and `records` and all rendering. Replaces `saveToStorage()` and direct `localStorage` board writes with `store.js` calls. Adds the start screen, loading, not-found, banners, and per-person view settings. |
| `index.html` | Root-absolute asset paths (`/style.css`, `/icons.js`, `/app.js`); `type="module"` on `app.js` with an `onerror` handler (see Errors); start screen and banner markup; `Copy link` menu item; `Delete board...` label. |
| `style.css` | Start screen, banners, `body.offline` styles. |
| `firebase.json` (new) | Hosting serves the repo root, ignores `firebase.json`, `.firebaserc`, `firestore.rules`, `docs/**`, `samples/**`, `tests/**`, `tmp/**`, `.dietpowers/**`, `.playwright-mcp/**`, `CLAUDE.md`, `*-debug.log`, `**/.*`. Rewrite `/b/**` to `/index.html`. `firestore` is a list with one entry per database, `{ "database": "shoe-test", "rules": "firestore.rules" }` and `{ "database": "shoe-prod", "rules": "firestore.rules" }`, so `firebase deploy --only firestore` publishes the same rules to both. Emulators: hosting only, port 8888 (port 5000 is held by macOS AirPlay Receiver on the partner's machine). |
| `.firebaserc` (new) | Default project `shoe-slowernet`; equals `projectId` in `firebase-config.js`. |
| `.gitignore` | Adds `*-debug.log` (emulator logs), `tests/node_modules/`, `tests/test-results/`, `tests/playwright-report/`. |
| `tests/` (new) | `package.json` with `@playwright/test` as a dev dependency and a `test` script; `playwright.config.js` (base URL `http://localhost:8888`); one spec file per area. Run with `npm --prefix tests install` once, then `npm --prefix tests test`. |
| `firestore.rules` (new) | See Security rules. |
| `CLAUDE.md` | Running section: dev server becomes `firebase emulators:start --only hosting` at `http://localhost:8888` (replacing browser-sync on the same port), using database `shoe-test`; testing notes updated. |

> **Changed 2026-12-07:** remote Firestore and `tests/package.json`; see the note under Constraints.

### Data model

- `boards/{boardId}`:
    ```
    {
        version: 1,
        createdAt: <serverTimestamp>,
        properties: {
            [propertyId]: { name, type, order, isTitle?, options, optionColors, columnOrder }
        }
    }
    ```
    `visible` is not stored on the board.
- `toStoredProperty(property, index)` in `app.js` converts an in-memory schema entry to the stored object: `name` (default `''`), `type` (default `'text'`), `order` (default `index`); `options` (default `[]`), `optionColors` (default `{}`), `columnOrder` (default `[]`); `isTitle: true` only for the title property; drops `id`, `visible` and any other key. Every board write of a property goes through it, so no `undefined` value reaches Firestore.
- `toStoredCard(record)` in `app.js` converts an in-memory record to the stored card: `title` (default `''`), `description` (default `''`), `position` (default `0`), `values` (default `{}`, with `undefined` entries dropped); drops `id`. Every `setCard`, including import, goes through it.
- `boards/{boardId}/cards/{cardId}`: `{ title, description, position, values: { [propertyId]: value } }`. Value types as today: `null` for empty, boolean (checkbox), number, string (text, date `YYYY-MM-DD`, select), array of strings (multi-select).
- In memory, `app.js` keeps `schema` as today's array (built from `properties`, sorted by `order`, with `visible` filled from per-person settings) and `records` as today's array (built from card documents, `id` = document ID).
- Per-person settings in `kanban_view_<boardId>`: `{ groupBy: propertyId | null, hidden: [propertyId] }`. Default `{ groupBy: null, hidden: [] }`, so new properties start visible.

### Board IDs and routing

- `store.newBoardId()`: draw bytes with `crypto.getRandomValues`, discard bytes ≥ 252, map the rest with `byte % 36` into `abcdefghijklmnopqrstuvwxyz0123456789` until 20 characters, then insert a hyphen after characters 5, 10 and 15.
- On page load, `app.js` reads `location.pathname`:
    - `/` (or anything without the `/b/` prefix): start screen.
    - `/b/<raw>`: if `<raw>` matches the canonical pattern, open that board. Otherwise lowercase it and keep only `[a-z0-9]`; if exactly 20 characters remain, `location.replace('/b/' + hyphenated)`; otherwise show `Board not found`.
- Moving between the start screen and a board uses full page loads (`location.assign`).

### store.js interface

- `newBoardId()` -> string.
- `createBoard(properties, cards = [])` -> Promise<boardId>: `setDoc(boards/<id>, { version: 1, createdAt: serverTimestamp(), properties })`, then card writes in batches.
- `subscribe(boardId, { onBoard, onCards, onStatus, onError })` -> unsubscribe function.
    - Both listeners are registered with `{ includeMetadataChanges: true }`.
    - `onBoard(properties)` on each board snapshot whose data changed; `onBoard(null)` only when the snapshot has `exists() === false` and `metadata.fromCache === false` (the server confirms the board is missing). A missing board reported only from the cache is not passed on.
    - `onCards(cards)` on each cards snapshot whose data changed (`docChanges().length > 0` or the first snapshot), with the full list `[{ id, title, description, position, values }]`.
    - Snapshots that change only metadata call `onStatus` and nothing else.
    - `onStatus({ source: 'board' | 'cards', fromCache })` on every snapshot of either listener, with that snapshot's `metadata.fromCache`. `app.js` keeps the latest `fromCache` per source and derives online/offline and the end of loading from it (see Online only).
    - `onError(error)` when either listener fails.
- `updateBoard(boardId, fields)`: `updateDoc` with dot paths, e.g. `{ 'properties.p_x.name': 'Stage' }`; removal uses `deleteField()`.
- `setCard(boardId, card)`, `updateCard(boardId, cardId, fields)` (dot paths, e.g. `{ 'values.p_status': 'Shipped' }`), `deleteCard(boardId, cardId)`.
- `commitBatch(boardId, ops)`: `ops` is a list of `{ kind: 'setBoard' | 'updateBoard' | 'setCard' | 'updateCard' | 'deleteCard', cardId?, data? }`, committed in chunks of at most 500. Chunks are not atomic as a whole: if a chunk fails, earlier chunks stay applied and `commitBatch` rejects with the error. `setBoard` writes the full board document `{ version: 1, createdAt: serverTimestamp(), properties }` with `batch.set` and no merge, replacing any existing properties.
- All write functions return the Firestore promise; `app.js` catches rejections (see Errors).

> **Changed 2026-12-07:** `onStatus` reports its source and raw `fromCache` (from `onStatus('online' | 'offline')` to `onStatus({ source: 'board' | 'cards', fromCache })`). Why: loading must wait for a server snapshot from both listeners, and the `online` rule checks the latest snapshot from either listener, which an anonymous online/offline signal cannot express (plan review finding). Approved by the partner ("take").

### How existing actions map to writes

| Action | Write |
|---|---|
| Edit a card field, title or description | `updateCard` with one dot path (`values.<id>`, `title` or `description`) |
| New card (toolbar or column) | `setCard` |
| Delete card | `deleteCard` |
| Drag card | `commitBatch`: the moved card's group-by value (via `columnKeyToValue`) and `position` updates for cards in the destination column whose position changed |
| Reorder columns | `updateBoard` `properties.<id>.columnOrder` |
| Add property | `updateBoard` `properties.<newId>` |
| Duplicate property | `updateBoard` `properties.<newId>` (copies options, colours, column order) |
| Save property editor | `commitBatch`: `updateBoard` for the property's changed fields, plus `updateCard` (`values.<id>`) for each card whose value changed through `applyOptionChanges` or `convertPropertyType` |
| Delete property | `commitBatch`: `updateBoard` `properties.<id>` = `deleteField()`, plus `updateCard` `values.<id>` = `deleteField()` for cards that have a value |
| Delete all cards | `commitBatch` of `deleteCard` |
| Delete board | `commitBatch` of `deleteCard` for all cards, then delete `boards/<id>`, then `location.assign('/')` |
| Import JSON | after `validateImportData` (extended: record `id`s and property `id`s must be strings matching `^[A-Za-z0-9_-]+$`, not matching `^__.*__$` (reserved by Firestore), and unique within the file; otherwise the existing error alert shows and nothing is written), `normalizeImportedData` and `coerceTypedValues`: `commitBatch` with `setBoard` (properties from the file's schema), `deleteCard` for existing cards, `setCard` for imported cards. The file's `viewState.groupBy` goes into this person's `kanban_view_<boardId>` |
| Export JSON | unchanged; built from memory in today's format |
| Toggle property visibility, Hide all, Show all, Group by | per-person localStorage only; no Firestore write |
| Theme | `kanban_theme` only, unchanged |

Multi-select values are written as the whole array for that field, so the last write to that field wins.

### Rendering remote changes

- Each `onBoard`/`onCards` call rebuilds `schema`/`records`, refreshes the group-by dropdown, and calls `renderBoard()`.
- Card modal open: fields are updated in place from the new record (title input, description textarea, each property field's value or selected buttons). A property's field is rebuilt when that property's stored definition (`name`, `type`, `options`, `optionColors`) changed. The property container is rebuilt when the set or order of properties changed. Only a focused text-entry element (title input, description textarea, text, number or date property input) is skipped, keeping the user's text; select buttons and checkboxes are always refreshed, focused or not. A field or container update skipped for focus runs when that element loses focus. If the open card no longer exists, the modal closes.
- Card modal event handlers (select buttons, inputs) read the card with `this.getRecord(id)` when the event fires, never a record captured when the field was built.
- Property editor open: the editor keeps a copy of the property as it was when opened. If a board snapshot shows the property deleted, the editor closes with `alert('Someone else deleted "<name>".')`. If the property's `name`, `type`, `options` or `optionColors` differ from that copy by deep comparison (arrays by order and value, maps by key and value, ignoring key order; `columnOrder` is ignored), the editor closes with `alert('Someone else changed "<name>". Reopen it to see their changes.')`. Unsaved draft edits are discarded in both cases. On Save, `columnOrder` comes from the current property (after `applyOptionChanges` maps it), never from the copy.
- A drag in progress is not interrupted: while a Sortable drag is active, renders are deferred until it ends, then one render runs.

### Start screen

- Shows `New board`, disabled while `navigator.onLine` is false. Clicking it calls `createBoard({ [titleId]: title property }, [])` and then `location.assign('/b/' + id)`.
- If legacy `kanban_schema` or `kanban_records` exist in localStorage, also shows `Download old board`, which downloads them as JSON in the current export format (`version`, `schema`, `records`, `viewState`, `exportedAt`). Legacy keys are never deleted.

### Online only

- `app.js` listens for the `window` `offline` and `online` events.
- The app treats the connection as offline after an `offline` event, or when any snapshot arrives with `metadata.fromCache === true` (including before the first server snapshot, so a cache-only load shows the banner).
- It treats the connection as online again when a snapshot arrives with `metadata.fromCache === false`, or on the `online` event unless the latest snapshot from either listener had `metadata.fromCache === true`. (A short drop can fire `offline` and `online` without Firestore ever reporting `fromCache: true`; then no `fromCache: false` snapshot follows.)
- Offline: banner `Offline, editing paused`; `body.offline` class sets `pointer-events: none` on the board and toolbar actions, and disables inputs, textareas, selects and buttons inside open modals except close buttons.
- No writes while offline: every `app.js` function that calls a `store.js` write returns early while offline. This covers keyboard activation and the body-level JSON drop handler (`setupDragAndDrop`), which the CSS does not.
- Loading: `Loading board...` shows until the first snapshot with `metadata.fromCache === false` has arrived for both the board and the cards. While loading and offline, the offline banner shows too.

> **Changed 2026-12-07:** status per listener source; see the note under store.js interface.

### Errors

- Listener error: banner `Can't reach the board: <message>. Reload to try again.`, editing paused as when offline. The app does not resubscribe on its own.
- Write rejected: `console.error(error)` and banner `Couldn't save your last change: <message>`. Firestore's next snapshot restores the server state; the banner hides after 5 seconds.
- Firebase SDK import fails (CDN unreachable): the `<script type="module" src="/app.js">` element's `onerror` handler (fires when any module in the graph fails to load) shows `Couldn't load the app. Check your connection and reload.` A classic inline script also starts a 10-second timer as soon as it runs (not on `DOMContentLoaded`) and shows the same message if `window.appStarted` (set at the end of `KanbanApp.init()`) is still unset, for a CDN that hangs instead of failing. If the app loads after the message appeared, the message is removed.
- `createBoard` fails: `alert('Couldn't create the board: <message>')`, stay on the start screen. If it has not settled after 10 seconds (Firestore holds offline writes without settling), `alert('Couldn't create the board: no connection.')`, stay on the start screen, and ignore a later settlement.

> **Changed 2026-12-08:** the load-failure timer checks `window.appStarted` (from `window.app`). Why: `<div id="app">` makes `window.app` the element through named access on `window`, so the check never fired; the code has used `window.appStarted` since Task 3 (`425db7a`) and this note follows that commit. Approved by the partner ("update the spec").

### Security rules (`firestore.rules`)

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /boards/{boardId} {
      allow get, create, update, delete: if boardId.matches('^[a-z0-9]{5}(-[a-z0-9]{5}){3}$');
      match /cards/{cardId} {
        allow read, write: if boardId.matches('^[a-z0-9]{5}(-[a-z0-9]{5}){3}$');
      }
    }
  }
}
```

No `list` rule on `boards`, so board IDs cannot be discovered. Anyone who has a board ID can read and edit that board and list its cards.

### Development and testing

- Local: `firebase emulators:start --only hosting`, app at `http://localhost:8888`, reading and writing the real `shoe-test` database. `store.js` never calls `connectFirestoreEmulator`.
- Rules: `firebase deploy --only firestore` publishes `firestore.rules` to `shoe-test` and `shoe-prod`; it runs before the first test run and after any rules change.
- Tests: Playwright Test from `tests/`, against `http://localhost:8888` and `shoe-test`, using two browser contexts on the same board (see Success criteria). Each test deletes the boards it created (cards, then the board document) in its cleanup step, through the page. Tests that call Firestore directly (criterion 7) do so inside `page.evaluate` by importing the gstatic SDK URLs and initializing their own app with the `firebase-config.js` values and database `shoe-test`; `store.js` exposes no test hook.
- Deploy: `firebase deploy` publishes the site and rules to project `shoe-slowernet`; the deployed site uses `shoe-prod`.

> **Changed 2026-12-07:** remote Firestore and `tests/package.json`; see the note under Constraints.

## Inputs and failure behavior

| Input | Allowed values | When invalid or failing |
|---|---|---|
| URL path | `/`, `/b/<id>` | Non-canonical ID normalized and redirected if 20 `[a-z0-9]` remain, else `Board not found` |
| Board document | exists / missing | Missing as confirmed by the server: `Board not found` with `New board`. Missing only in the cache: keep `Loading board...` and the offline banner |
| Card document fields | as Data model | Unknown property IDs in `values` are ignored when rendering; missing `title` renders as empty (`?? ''`) |
| `kanban_view_<boardId>` | JSON `{ groupBy, hidden }` | Unparseable or missing: defaults; a `groupBy` naming a property that no longer exists falls back to `null` in memory only, checked only after the first board snapshot, and never written back |
| Imported JSON | today's export format, with unique string IDs matching `^[A-Za-z0-9_-]+$` and not `^__.*__$` | Invalid file: error alert as today; nothing is written. A write chunk fails partway: banner `Import stopped partway: <message>. Import the file again to finish.`; re-importing replaces the board and completes it |
| Firestore listener | snapshots | Error banner with `Reload to try again.`; editing paused until reload |
| Firestore write | promise | Rejection: error banner; server state restored by next snapshot |
| Network | online / offline | Offline banner; editing paused; resumes automatically |
| Rerun | Reloading a board page resubscribes; `New board` always creates a fresh ID; importing twice replaces the board twice with the same result |

## Success criteria

Each is checked by a Playwright test against `http://localhost:8888` and database `shoe-test` unless noted.

> **Changed 2026-12-07:** remote Firestore and `tests/package.json`; see the note under Constraints.

1. Visiting `/` shows `New board`; clicking it loads `/b/<id>` where `<id>` matches `^[a-z0-9]{5}(-[a-z0-9]{5}){3}$`, and `boards/<id>` exists with exactly one property, `isTitle: true`.
2. Visiting `/b/K3X9Q2M7P0A8W5R1T6ZC` (uppercase, no hyphens) redirects to `/b/k3x9q-2m7p0-a8w5r-1t6zc`. Visiting `/b/abc` shows `Board not found`.
3. With two contexts on one board, context A sets a card's Status while context B sets the same card's Priority at the same time; after both settle, both contexts and the Firestore document show both new values.
4. A card dragged to another column in context A appears in that column in context B within 2 seconds, and its stored group-by value has the property's type (boolean for checkbox, number for number, array for multi-select).
5. Renaming a select option in context A's property editor updates that value on all affected cards in context B, and no card holds the old value.
6. Changing Group by or hiding a property in context A does not change context B's grouping or visible properties.
7. In `page.evaluate`, a Firestore client initialized from the gstatic SDK with the `firebase-config.js` values and database `shoe-test`, after `firebase deploy --only firestore`, gets `permission-denied` for `getDocs(collection(db, 'boards'))` and for `getDoc(doc(db, 'boards', 'not-a-valid-id'))`.
8. With context A set offline (`context.setOffline(true)`), the banner `Offline, editing paused` appears within 5 seconds and clicking a card does not open the modal; after `setOffline(false)` the banner disappears and editing works.
9. Importing `samples/roadmap.json` into a new board results in 32 card documents and 10 non-title properties; Export from that board produces JSON whose `records` and `schema` match the file's apart from `exportedAt` and `visible` flags, after the file's properties are given the stored defaults `options: []`, `optionColors: {}` and `columnOrder: []` where they lack them.
10. With legacy `kanban_schema`/`kanban_records` set in localStorage, the start screen shows `Download old board`, and the downloaded file passes `validateImportData`.
11. While context B has unsaved text in a focused card description textarea, and separately in a focused text property input (Success metric), context A changes the same card's Status; B's focused field keeps its text and B's Status buttons show A's new value.
12. With the Status property editor open in context B, context A renames a Status option and saves; B's editor closes with the "Someone else changed" alert, and no card's Status value changes as a result of B's editor.
13. With requests to Firestore blocked in context A (Playwright `page.route` aborting `https://firestore.googleapis.com/**`), opening an existing board's link shows `Loading board...` and never `Board not found` within 15 seconds.
14. Importing a JSON file with two records sharing an `id`, or a property `id` containing `.`, shows the error alert and leaves the board's documents unchanged.
15. With context A offline, dropping `samples/roadmap.json` on the page writes nothing: after `setOffline(false)` the board's documents are unchanged.
16. In context A, dispatching `offline` then `online` window events within 1 second, with Firestore still connected, leaves no offline banner after the `online` event.
17. With the card modal open in context B, context A renames a Status option; B's Status buttons show the new name without B closing the modal.
18. With the Status editor open in context B, context A adds an unrelated property; B's editor stays open.
19. Importing a JSON file whose records lack `description` and `position` succeeds, and the card documents hold `description: ''` and `position: 0`.

> **Changed 2026-12-07:** criterion 9 compares after applying stored defaults (from exact equality with the file's schema). Why: `toStoredProperty` adds empty `options`, `optionColors` and `columnOrder`, which `p_title`, `p_target`, `p_metric` and `p_external` in `samples/roadmap.json` lack, so exact equality fails on a correct implementation (plan review finding). Approved by the partner ("take").

## Assumptions

- Project `shoe-slowernet` is on the Blaze plan, so usage past the free quota is billed rather than shut off, and budget alerts do not cap charges. A small team stays well below 50,000 reads and 20,000 writes a day (loading a 32-card board costs about 33 reads per person); a full test run costs a few thousand operations (measured on 2026-12-07 at about 5,000 reads, 3,500 writes and 3,500 deletes per run before the large tests were cut to 600 cards), which is cents a day under heavy development. **Unverified:** whether the free quota applies to named databases; Google's pricing page says named databases do not qualify (https://cloud.google.com/firestore/pricing).

> **Changed 2026-12-08:** test-cost estimate corrected (from "a few hundred operations" to measured figures) and the free-quota note updated. Why: the Firestore console showed 33K reads, 25K writes and 25K deletes in an hour of about 7 test runs. Approved by the partner ("Yes I think so").
- **Unverified:** that `initializeFirestore(app, settings, databaseId)` in the 13.4.0 CDN build accepts a named database ID; the first implementation task's test confirms it.
- Tests share `shoe-test` with local development; test boards have random IDs and are deleted after each test, so a crashed run can leave a few unreachable boards.

> **Changed 2026-12-07:** remote Firestore and `tests/package.json`; see the note under Constraints.
- **Unverified:** the maximum number of operations per batch is not stated in current docs; 500 per commit is assumed safe.
- **Unverified by research (from general Firebase knowledge):** `includeMetadataChanges` delivers a `fromCache: false` snapshot when the connection returns with no data change.
- Browsers in use support ES modules and `crypto.getRandomValues` (all current browsers do).
- Card `position` and property `columnOrder` are shared board data, not per-person settings (my call during the brainstorm).
- Abuse protection (App Check, rate limits) is out of scope per "no security beyond a long URL"; tracked as an open item.

## References

- Firebase alternative setup (CDN ES modules, version 13.4.0 URLs; npm recommended over CDN): https://firebase.google.com/docs/web/alt-setup
- Firebase JS SDK release notes (13.4.0, 2026-11-16; no breaking Firestore changes in recent releases): https://firebase.google.com/support/release-notes/js
- CDN build exports, checked directly on 2026-12-07 by downloading `https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js` and `firebase-app.js`: `onSnapshot`, `writeBatch`, `deleteField`, `updateDoc`, `setDoc`, `deleteDoc`, `doc`, `collection`, `getDocs`, `getFirestore`, `initializeFirestore`, `connectFirestoreEmulator`, `memoryLocalCache`; `initializeApp`.
- Security rules structure (`read` = `get` + `list`; rules apply only at the matched path; `{document=**}`): https://firebase.google.com/docs/firestore/security/rules-structure
- Rules are not filters; `list` governs queries: https://firebase.google.com/docs/firestore/security/rules-query
- Quotas (50k reads, 20k writes, 20k deletes per day; 1 GiB; 10 MiB request size; 500 field transforms per document per commit): https://firebase.google.com/docs/firestore/quotas
- Spark plan shuts a product off when over quota (pricing page says "for the remainder of that month"): https://firebase.google.com/docs/projects/billing/firebase-pricing-plans
- Dot-path `updateDoc` updates a nested field without overwriting siblings; whole-map writes replace the map: https://firebase.google.com/docs/firestore/manage-data/add-data
- `deleteField()`; deleting a document does not delete its subcollections: https://firebase.google.com/docs/firestore/manage-data/delete-data
- Batched writes are atomic across documents and run offline; transactions fail offline: https://firebase.google.com/docs/firestore/manage-data/transactions
- `onSnapshot` latency compensation, `metadata.hasPendingWrites`, `metadata.fromCache`, `includeMetadataChanges`: https://firebase.google.com/docs/firestore/query-data/listen
- Existing code: `app.js` `saveToStorage`, `loadFromStorage`, `applyOptionChanges`, `convertPropertyType`, `columnKeyToValue`, `coerceTypedValues`, `validateImportData`, `normalizeImportedData`, `loadFromFile`, `exportToJSON`, `setupSortables`; `index.html` inline helpers `qs`, `qsa`, `ready`, `el`.

## Out of scope

- Live co-typing in the same text field (Yjs or similar).
- Offline editing and the persistent cache.
- Authentication, read-only links, App Check, rate limiting.
- A list of previously opened boards on the start screen (offered, not requested).
- Automatic migration of localStorage boards (partner chose export and import).
- Moving the modals to `<dialog>` and the other Phase 2 refactors.
- Pinning SortableJS and MicroModal CDN versions.
