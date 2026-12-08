# Plan: Firestore storage with real-time collaboration

- Spec: `docs/dietpowers/2026-12-07-firestore-realtime-spec.md` @ d298203
- Base: main
- Commits: approved

**Goal:** move board storage from localStorage to Firestore so a small team can share a board at `/b/<id>` and edit it together live, with edits to different fields never overwriting each other.

**Architecture:** a new ES module `store.js` is the only code that talks to Firestore (Firebase JS SDK 13.4.0 from gstatic, database `shoe-test` on localhost and `shoe-prod` elsewhere). `app.js` becomes an ES module that imports it; it keeps the in-memory `schema` and `records` and all rendering, fills them from two `onSnapshot` listeners, and sends every edit to `store.js` as a field-level write or a batch. Per-person view settings stay in localStorage. Tests are Playwright Test specs in `tests/`, run against the Hosting emulator on port 8888 and the real `shoe-test` database.

## Global constraints

Copied verbatim from the spec's Constraints section.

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

## References

- R1. CDN ES module URLs for 13.4.0 (above). Exports checked on 2026-12-07 in the downloaded files: `firebase-firestore.js` exports `onSnapshot`, `writeBatch`, `deleteField`, `updateDoc`, `setDoc`, `deleteDoc`, `doc`, `collection`, `getDocs`, `getFirestore`, `initializeFirestore`, `connectFirestoreEmulator`, `memoryLocalCache`; `firebase-app.js` exports `initializeApp`. `getDoc` and `serverTimestamp` are standard modular exports; Task 1's test confirms them. Source: https://firebase.google.com/docs/web/alt-setup
- R2. Unverified: `initializeFirestore(app, settings, databaseId)` accepts a named database ID in this build. Task 1's first test confirms it.
- R3. Rules: `read` = `get` + `list`; rules apply only at the matched path; rules are not filters. https://firebase.google.com/docs/firestore/security/rules-structure, https://firebase.google.com/docs/firestore/security/rules-query
- R4. Dot-path `updateDoc` updates one nested field without overwriting siblings; writing a whole map replaces it. https://firebase.google.com/docs/firestore/manage-data/add-data
- R5. `deleteField()`; deleting a document does not delete its subcollections. https://firebase.google.com/docs/firestore/manage-data/delete-data
- R6. Batched writes are atomic across documents; transactions fail offline. https://firebase.google.com/docs/firestore/manage-data/transactions
- R7. `onSnapshot`: local writes fire listeners immediately; `metadata.hasPendingWrites`; `metadata.fromCache`; metadata-only changes are delivered only with `{ includeMetadataChanges: true }`; `docChanges()`. https://firebase.google.com/docs/firestore/query-data/listen
- R8. Quotas: 10 MiB request size; 500 field transforms per document per commit. https://firebase.google.com/docs/firestore/quotas
- R9. Existing code in `app.js` (line numbers at commit 2efba5d): `init` 17, `loadFromStorage` 41, `saveToStorage` 65, `exportToJSON` 72, `createTitleProperty` 84, `addProperty` 95, `deleteProperty` 111, `updateProperty` 122, `convertPropertyType` 135, `createRecord` 182, `updateRecord` 202, `deleteRecord` 209, `setRecordPropertyValue` 218, `columnKeyToValue` ~312, `coerceTypedValues` ~53, `refreshCardModal` 364, `createSimpleInput` 401, `createSelectButtons` 422, `renderBoard` 597, `openCardModal` 753, `createPropertyFieldElement` 777, `openPropertyEditorModal` 820, `applyOptionChanges` 866, `setupEventListeners` 948, `updateGroupByDropdown` 1191, `showImportConfirmation` 1207, `loadFromFile` 1261, `setupDragAndDrop` 1285, `setupSortables` 1337, `generateId` 1402, `downloadJSON` 1418, `validateImportData`, `normalizeImportedData`. `index.html` inline helpers `qs`, `qsa`, `ready`, `el`; `icons.js` `icon()` and `data-icon`.
- R10. Project facts: Firebase project `shoe-slowernet`, web app `shoe` (`1:1008354912854:web:bb6a9ca0e2f5c1c61829f7`); databases `shoe-test` and `shoe-prod` exist in `nam5` with closed default rules until `firestore.rules` is deployed. The Firebase CLI (15.38.1) is logged in. Port 8888 may be held by an old browser-sync process; stop it before starting the Hosting emulator.

## Shared test setup (used by all tasks)

- `tests/playwright.config.js`: `baseURL: 'http://localhost:8888'`; `webServer: { command: 'firebase emulators:start --only hosting --project shoe-slowernet', url: 'http://localhost:8888', reuseExistingServer: true, cwd: '..', timeout: 120000 }`; one Chromium project; `workers: 1` (tests share one database and some read board counts); `timeout: 60000`.
- `tests/helpers.js` (created in Task 1, extended later), the only place tests touch Firestore directly:
    - `firestoreClient(page)`: in `page.evaluate`, imports the R1 URLs, `initializeApp(config, 'test-client')` with the `firebase-config.js` values (imported from `/firebase-config.js`), `initializeFirestore(app, {}, 'shoe-test')`, and stores the handle on `window.__testDb`. Returns nothing; later helpers use `window.__testDb`.
    - `createTestBoard(page, { properties, cards })` -> boardId: creates the board through the page with `import('/store.js')` and `createBoard`, records the ID in a per-test list.
    - `readBoard(page, id)` -> `{ exists, properties }` and `readCards(page, id)` -> array, via `window.__testDb`; each first calls `firestoreClient(page)` if `window.__testDb` is unset (a full page load such as `location.assign` discards it).
    - `trackBoard(id)`: adds an ID to the per-test list; used by tests that create boards through the UI (the ID is parsed from the URL).
    - `cleanupBoards(page)`: calls `firestoreClient(page)` if needed, then deletes all cards and the board document for each recorded ID; called from `test.afterEach`.
- Run all tests: `npm --prefix tests test`. Run one file: `npm --prefix tests test -- <file>`.

## Tasks

### - [x] Task 1: Firebase project files, rules, `store.js` setup, test harness

Departure: `firebase-config.js` keeps the six SDK options from `firebase apps:sdkconfig` and drops its `projectNumber` and `version` fields, which are not `initializeApp` options.
Departure: the three rules tests ran green before `store.js` existed for the two denial cases, because the rules were deployed during setup; the allowed-read test failed until `createBoard` existed.

**Files:** create `firebase.json`, `.firebaserc`, `firestore.rules`, `firebase-config.js`, `store.js`, `tests/package.json`, `tests/playwright.config.js`, `tests/helpers.js`, `tests/store-setup.spec.js`, `tests/rules.spec.js`; modify `.gitignore`, `CLAUDE.md`.

**Interfaces produced (`store.js`):**
- `export const databaseId` -> `'shoe-test'` when `location.hostname` is `localhost` or `127.0.0.1`, else `'shoe-prod'`.
- `export const db` -> the Firestore instance from `initializeFirestore(initializeApp(config), {}, databaseId)`.
- `export function newBoardId()` -> string matching `^[a-z0-9]{5}(-[a-z0-9]{5}){3}$`.
- `export function normalizeBoardId(raw)` -> `{ id }` when `raw` is canonical; `{ redirect: id }` when lowercasing `raw` and keeping only `[a-z0-9]` leaves exactly 20 characters (`id` hyphenated); `{ notFound: true }` otherwise.
- `export async function createBoard(properties, cards = [])` -> boardId. `properties` is the stored map (`{ [propertyId]: storedProperty }`); `cards` is a list of `{ id, ...storedCard }`.

**Context:** R1, R2, R3, R10. Imitate `icons.js` for module layout (one file, top-level constants, small exported functions). `firebase-config.js` gets the real public config: run `firebase apps:sdkconfig web 1:1008354912854:web:bb6a9ca0e2f5c1c61829f7 -P shoe-slowernet` and copy the printed object into `export default { ... }`.

**Behavior:**
- `firebase.json`: `hosting.public` is `"."`; `hosting.ignore` is exactly `firebase.json`, `.firebaserc`, `firestore.rules`, `docs/**`, `samples/**`, `tests/**`, `tmp/**`, `.dietpowers/**`, `.playwright-mcp/**`, `CLAUDE.md`, `*-debug.log`, `**/.*`, `**/node_modules/**`; `hosting.rewrites` is `[{ "source": "/b/**", "destination": "/index.html" }]`; `firestore` is `[{ "database": "shoe-test", "rules": "firestore.rules" }, { "database": "shoe-prod", "rules": "firestore.rules" }]`; `emulators.hosting.port` is `8888`.
- `.firebaserc`: `{ "projects": { "default": "shoe-slowernet" } }`.
- `firestore.rules`: exactly the spec's Security rules block.
- `.gitignore` adds `*-debug.log`, `tests/node_modules/`, `tests/test-results/`, `tests/playwright-report/`.
- `tests/package.json`: `"private": true`, `"type": "module"`, `"scripts": { "test": "playwright test" }`, dev dependency `@playwright/test` at the latest 1.x version at install time, pinned exactly. Run `npm --prefix tests install` and `npx --prefix tests playwright install chromium`.
- `newBoardId` uses `crypto.getRandomValues` on a `Uint8Array`, discards bytes ≥ 252, maps `byte % 36` into `abcdefghijklmnopqrstuvwxyz0123456789`, draws more bytes until 20 characters, then joins groups of 5 with `-`.
- `createBoard` writes `boards/<id>` with `setDoc` as `{ version: 1, createdAt: serverTimestamp(), properties }`, then writes cards in `writeBatch` chunks produced by `chunk(cards, 500)` (the helper from Task 2; define it in this task and export it) (`setDoc` per card at `boards/<id>/cards/<card.id>`, without the `id` field).
- Deploy the rules before running tests: `firebase deploy --only firestore --project shoe-slowernet` (publishes to both databases).
- `CLAUDE.md` Running and verifying section: dev server is `firebase emulators:start --only hosting` at `http://localhost:8888` using database `shoe-test`; rules deploy with `firebase deploy --only firestore`; tests run with `npm --prefix tests test`; remove the browser-sync command and the Node `vm` testing note (app.js becomes a module in Task 3). Project layout table gains `store.js`, `firebase-config.js`, `firestore.rules`, `firebase.json`, `tests/`.

**Tests:**
- `tests/store-setup.spec.js`
    - `uses shoe-test on localhost`: in the page, `(await import('/store.js')).databaseId === 'shoe-test'`. Fails if the hostname check is wrong.
    - `named database accepted by initializeFirestore` (R2): `createBoard` resolves, and `readBoard` through `window.__testDb` (database `shoe-test`) sees the board. Fails if `initializeFirestore` ignores the database ID (the write would go elsewhere or throw).
    - `newBoardId format and spread`: 1000 IDs all match the canonical pattern and are unique; across them each of the 36 characters appears at least once. Fails if the alphabet, length, grouping or rejection step is wrong.
    - `normalizeBoardId`: `'k3x9q-2m7p0-a8w5r-1t6zc'` -> `{ id }`; `'K3X9Q2M7P0A8W5R1T6ZC'` -> `{ redirect: 'k3x9q-2m7p0-a8w5r-1t6zc' }`; `'abc'` -> `{ notFound: true }`. Fails if normalization changes.
    - `createBoard writes all cards`: `createBoard` with 1200 cards; `readCards` returns 1200. Fails if cards are dropped across chunks. (Firestore accepts batches over 500, so this test cannot detect a missing split; the Behavior requirement to split with `chunk(cards, 500)` is checked in code review.)
- `tests/rules.spec.js` (criterion 7): with `firestoreClient`, `getDocs(collection(__testDb, 'boards'))` rejects with code `permission-denied`; `getDoc(doc(__testDb, 'boards', 'not-a-valid-id'))` rejects with `permission-denied`; `getDoc` of a board created by `createTestBoard` succeeds. Fails if a `list` rule is added or the ID pattern loosens.
- Command: `npm --prefix tests test -- store-setup.spec.js rules.spec.js`

### - [x] Task 2: `store.js` subscriptions and writes

**Files:** modify `store.js`; create `tests/store-sync.spec.js`.

**Interfaces produced (`store.js`):**
- `export function subscribe(boardId, { onBoard, onCards, onStatus, onError })` -> unsubscribe function (stops both listeners).
    - `onBoard(properties | null)`, `onCards(cards)` where `cards` is `[{ id, title, description, position, values }]`, `onStatus({ source, fromCache })` where `source` is `'board'` or `'cards'` and `fromCache` is that snapshot's `metadata.fromCache` (the app tracks the latest value per source), `onError(error)`.
- `export function updateBoard(boardId, fields)` -> Promise.
- `export function setCard(boardId, card)` -> Promise (`card.id` is the document ID; the stored data excludes `id`).
- `export function updateCard(boardId, cardId, fields)` -> Promise.
- `export function deleteCard(boardId, cardId)` -> Promise.
- `export function deleteBoardDoc(boardId)` -> Promise.
- `export async function commitBatch(boardId, ops)`; `ops` items: `{ kind: 'setBoard', data: { properties } }`, `{ kind: 'updateBoard', data: fields }`, `{ kind: 'setCard', cardId, data }`, `{ kind: 'updateCard', cardId, data: fields }`, `{ kind: 'deleteCard', cardId }`.
- `chunk(list, size)` (exported in Task 1) -> array of arrays, each at most `size` long, order kept; `commitBatch` uses it.
- `export { deleteField }` re-exported for `app.js`.

**Context:** R4, R5, R6, R7. Task 1's `store.js`.

**Behavior:**
- Both listeners use `onSnapshot(ref, { includeMetadataChanges: true }, next, error)`.
- Board listener: if `snapshot.exists()`, call `onBoard(snapshot.data().properties ?? {})` when the data changed since the last call (compare with the previous `JSON.stringify` of the data, or skip when `metadata` alone changed per R7); if `!snapshot.exists() && !snapshot.metadata.fromCache`, call `onBoard(null)`; if `!exists && fromCache`, do not call `onBoard`. Always call `onStatus({ source: 'board', fromCache: snapshot.metadata.fromCache })`.
- Cards listener: on the first snapshot, or when `snapshot.docChanges().length > 0`, call `onCards` with all documents mapped to `{ id: doc.id, ...doc.data() }`. Always call `onStatus({ source: 'cards', fromCache: snapshot.metadata.fromCache })`.
- `setBoard` op: `batch.set(boardRef, { version: 1, createdAt: serverTimestamp(), properties: data.properties })` with no merge option.
- `commitBatch` splits `ops` with `chunk(ops, 500)`, commits chunks in order, awaits each, and rejects with the first error; earlier chunks stay committed.
- All writes return the Firestore promise unchanged.

**Tests (`tests/store-sync.spec.js`, two pages A and B on `/`, each importing `/store.js`):**
- `field-level writes do not overwrite` (criterion 3 at store level): A `updateCard(id, c1, { 'values.p_status': 'Shipped' })` and B `updateCard(id, c1, { 'values.p_priority': 'P0' })` started together; after both resolve, `readCards` shows both. Fails if a write replaces the whole `values` map.
- `remote change reaches subscriber within 2 seconds`: B subscribes; A `updateCard`; B's `onCards` receives the new value within 2000 ms. Fails if the cards listener misses `docChanges`.
- `onBoard(null) only when the server confirms`: subscribe to a valid but never-created ID; `onBoard(null)` is called once. Then, in a fresh page with `page.route('https://firestore.googleapis.com/**', r => r.abort())`, subscribe to an existing board; within 15 seconds `onBoard` is never called with `null`. Fails if the `fromCache` condition is dropped.
- `status arrives from both sources`: after subscribing, `onStatus` has been called with `source: 'board'` and with `source: 'cards'`, each with `fromCache: false` once loaded. Fails if either listener omits its source.
- `metadata-only snapshots call onStatus only`: after the first data, toggle `context.setOffline(true)` then `false`; `onStatus` receives `fromCache: true` then `fromCache: false` for the cards source, and `onCards` is not called again. Fails without `includeMetadataChanges` or if metadata snapshots call `onCards`.
- `setBoard replaces properties`: board with properties `{ a, b }`; `commitBatch([{ kind: 'setBoard', data: { properties: { c } } }])`; `readBoard` shows only `c`, plus `version: 1`. Fails if `merge: true` is used.
- `commitBatch keeps order across chunks`: 1100 `setCard` ops followed by 1 `deleteCard` of the first card; all but the first card exist afterwards. Fails if ops are reordered across chunks.
- `chunk splits at the size`: `chunk([1..1100], 500)` lengths are `[500, 500, 100]` and order is kept. Fails if `chunk` changes. (A missing split inside `commitBatch` is not detectable by Firestore; code review checks that `commitBatch` uses `chunk(ops, 500)`.)
- Command: `npm --prefix tests test -- store-sync.spec.js`

### - [x] Task 3: Module conversion, routing, start screen, loading and not-found, SDK failure

Departure: the load-failure timer checks `window.appStarted`, set at the end of `init()`, instead of `window.app`. `<div id="app">` makes `window.app` the element (named access on `window`), so `!window.app` was never true. Same behavior as the spec intends; added test `no load failure message when the app loads`.
Departure: the `Delete database...` handler still clears legacy localStorage keys until Task 4 replaces it with Delete board.

**Files:** modify `index.html`, `app.js`, `style.css`; create `tests/routing.spec.js`.

**Interfaces produced (`app.js`):**
- `app.js` is an ES module: `import * as store from '/store.js'`; `window.app = new KanbanApp()` stays (set inside `ready()` as today).
- `KanbanApp.route()` -> reads `location.pathname`, calls `store.normalizeBoardId` on the part after `/b/`, and either shows the start screen, calls `location.replace('/b/' + redirect)`, shows not-found, or starts the board (`this.boardId = id`, then `this.startBoard()`; `startBoard` is completed in Task 4; in this task it shows `Loading board...`).
- `KanbanApp.showScreen(name)` where `name` is `'start' | 'loading' | 'notFound' | 'board'`: shows exactly one of `#startScreen`, `#loadingScreen`, `#notFoundScreen`, `#app` board area.
- `KanbanApp.downloadLegacyBoard()`: builds the export JSON from the legacy keys and calls `downloadJSON`.

**Context:** R1, R9; spec sections Board IDs and routing, Start screen, Errors (SDK failure, `createBoard` fails). Current `index.html` loads `icons.js` and `app.js` with `defer`; module scripts are deferred too and run in document order after `icons.js`, so the global `icon()`, `qs`, `el`, `ready` remain available.

**Behavior:**
- `index.html`: all asset paths root-absolute (`/style.css`, `/icons.js`, `/app.js`); `<script type="module" src="/app.js" onerror="showLoadFailure()">`; an inline classic script, placed before the module script and not wrapped in `ready()`, defines `showLoadFailure()` (shows `#loadFailure` with `Couldn't load the app. Check your connection and reload.`) and starts `setTimeout(() => { if (!window.app) showLoadFailure() }, 10000)`. When the app constructor finishes it removes `#loadFailure` if shown.
- New markup: `#startScreen` with a `New board` button (`#newBoardBtn`) and a `Download old board` button (`#downloadOldBoardBtn`, hidden unless `localStorage` has `kanban_schema` or `kanban_records`); `#loadingScreen` with `Loading board...`; `#notFoundScreen` with `Board not found` and a `New board` button; `#loadFailure`. The toolbar and board area show only on the board screen.
- `New board`: builds the title property with `createTitleProperty()`, converts it with `toStoredProperty` (added here as a method; full use in Task 4), calls `store.createBoard({ [id]: stored })`, then `location.assign('/b/' + boardId)`. While pending, the button is disabled. If the promise rejects: `alert('Couldn't create the board: <message>')`. If it has not settled after 10 seconds: `alert('Couldn't create the board: no connection.')`, re-enable the button, and ignore any later settlement. Disabled while `navigator.onLine` is false (listen for `online`/`offline` to update).
- `toStoredProperty(property, index)` exactly as the spec's Data model bullet.
- `downloadLegacyBoard()`: `{ version: '1.0', schema: JSON.parse(kanban_schema ?? '[]'), records: JSON.parse(kanban_records ?? '[]'), viewState: JSON.parse(kanban_view ?? '{"groupBy":null}'), exportedAt: new Date().toISOString() }`, file name `kanban-legacy-<timestamp>.json`. Legacy keys are not removed.
- `loadFromStorage`/`saveToStorage` stop reading or writing board data; `theme` keeps using `kanban_theme`.

**Tests (`tests/routing.spec.js`):**
- `start screen creates a board` (criterion 1): `/` shows `New board`; click; URL becomes `/b/<id>` matching the pattern; `trackBoard(id)`; `readBoard` shows exactly one property with `isTitle: true`. Fails if `createBoard` or navigation breaks.
- `non-canonical link redirects` (criterion 2): `/b/K3X9Q2M7P0A8W5R1T6ZC` ends at `/b/k3x9q-2m7p0-a8w5r-1t6zc`; `/b/abc` shows `Board not found`. Fails if `normalizeBoardId` is not used.
- `legacy board download` (criterion 10): set `kanban_schema`/`kanban_records` from `samples/roadmap.json` via `addInitScript`; `/` shows `Download old board`; the download's JSON passes `app.validateImportData`. Without legacy keys the button is hidden. Fails if the button logic or export format changes.
- `SDK load failure message`: `page.route('https://www.gstatic.com/firebasejs/**', r => r.abort())`; `/` shows `Couldn't load the app. Check your connection and reload.` within 2 seconds. Fails if `onerror` is missing.
- `SDK hang message`: route gstatic to never respond (`route` handler that does not call `continue`/`fulfill`); open the page with `page.goto('/', { waitUntil: 'commit' })` (the `load` event never fires); the message appears after 10 seconds (assert within 12). Fails if the timer waits for `DOMContentLoaded`.
- `new board offline`: `context.setOffline(true)` after load; `New board` is disabled. Fails if the `navigator.onLine` check is missing.
- Command: `npm --prefix tests test -- routing.spec.js`

### - [x] Task 4: Board data from Firestore, writes for every action, per-person view settings

Departure: `loadFromFile` is `async` and reads with `file.text()` instead of `FileReader`, so callers and tests can await the import.
Departure: a shared `#banner` element and `showBanner(text, hideAfter)` were added now (write errors, import-partial, `Link copied`); `handleListenerError` shows its banner only. Task 6 adds offline styling and `listenerFailed`.
Departure: `Copy link` confirms with the banner (`Link copied`, 2 seconds) instead of the card modal's saved indicator, which is not visible on the board.
Departure: `updateProperty` was removed; the property editor's Save calls a new `saveProperty(propertyId, name, type, draft)` that builds the batch.
Departure: `addProperty` sets `order` to the highest existing `order` plus one instead of `schema.length`, so orders stay unique after deletions.
Departure: the Delete board confirmation text says "Delete this board for everyone?" and no longer mentions settings.
Departure: board-level test helpers (`createSampleBoard`, `openBoard`, `setGroup`, `field`, `openCard`, `openEditor`, `record`, `importJSON`) live in `tests/board-helpers.js`.

**Files:** modify `app.js`, `index.html`; create `tests/sync.spec.js`, `tests/import.spec.js`.

**Interfaces produced (`app.js`):**
- `startBoard()`: loads view settings, calls `store.subscribe(this.boardId, { onBoard: p => this.applyRemoteBoard(p), onCards: c => this.applyRemoteCards(c), onStatus: s => this.applyStatus(s), onError: e => this.handleListenerError(e) })`.
- `applyRemoteBoard(properties | null)`: `null` shows not-found; otherwise rebuilds `this.schema` from the map (array of `{ id, ...property, visible: !hidden.includes(id) }` sorted by `order`), calls `updateGroupByDropdown()`, then renders.
- `applyRemoteCards(cards)`: rebuilds `this.records` (`{ id, title, description, position, values }`), renders, and calls `refreshCardModal()` if the card modal is open (Task 5 replaces this with `updateCardModal`).
- `applyStatus({ source, fromCache })`: stores `this.latestFromCache[source] = fromCache` and `this.serverSeen[source] ||= !fromCache`; in this task it only ends loading (shows the board once `serverSeen.board && serverSeen.cards`); Task 6 adds offline handling.
- `toStoredCard(record)` exactly as the spec's Data model bullet.
- `loadViewSettings()` / `saveViewSettings()` for `kanban_view_<boardId>` = `{ groupBy, hidden }`.
- `write(fn)`: calls `fn()` (which returns a store promise), attaches a separate handler `promise.catch(e => this.handleWriteError(e))` for the banner, and returns the original `promise`, which still rejects. Every store write goes through it; callers pass a function so Task 6 can add the offline guard without changing call sites. Multi-step callers (import, Delete board) check the return value before awaiting, because a successful write also resolves to `undefined`: `const p = this.write(fn); if (!p) return; try { await p } catch { return }` (import shows its own banner in the `catch`).
- `createRecord(values = {})`: returns the new card ID; writes one `setCard` including `values`.
- `applyOptionChanges(property, draft, records)` -> `{ options, optionColors, columnOrder, changedValues }` and `convertPropertyType(propertyId, oldType, newType, records)` -> `changedValues`, where `records` are deep copies and `changedValues` is a list of `{ cardId, value }`; neither reads or mutates `this.records` or the live schema entry.
- `handleWriteError(error)`: `console.error(error)`; banner `Couldn't save your last change: <message>`, hidden after 5 seconds.

**Context:** R4, R5, R9; spec sections Data model, How existing actions map to writes, Inputs and failure behavior. Tasks 1 to 3.

**Behavior:**
- Every row of the spec's "How existing actions map to writes" table is implemented as stated. Existing methods change from mutate-and-`saveToStorage` to building the write and calling `store.*` through `write()`; the in-memory arrays are updated by the snapshot, not by the action (latency compensation per R7 makes it immediate).
    - `updateRecord`, `setRecordPropertyValue`: `updateCard` with dot paths (`title`, `description`, `values.<propertyId>`).
    - `createRecord(values)`: new ID from `generateId()`, one `setCard` with `toStoredCard({ id, title: '', values })`; returns the ID so callers can open the modal once the record arrives (open the modal from `applyRemoteCards` when `this.pendingOpenCardId` appears). The column "New card" button passes `{ [groupBy]: columnKeyToValue(groupProperty, columnKey) }` (nothing for `__empty__`) instead of calling `setRecordPropertyValue` afterwards.
    - Drag (`setupSortables` `onEnd`): one `commitBatch` with the group-by update and only the `position` values that changed.
    - Column reorder: `updateBoard({ ['properties.<id>.columnOrder']: newOrder })`.
    - `addProperty`, duplicate: `updateBoard({ ['properties.<newId>']: toStoredProperty(p, schema.length) })`.
    - Save property editor: deep-copy `this.records`, call `applyOptionChanges(property, draft, copies)` and, if the type changed, `convertPropertyType(id, oldType, newType, copies)`; then one `commitBatch` with an `updateBoard` op holding each property field (`name`, `type`, `options`, `optionColors`, `columnOrder`) whose new value differs from the stored property, and an `updateCard` op (`values.<id>`) per entry in `changedValues`.
    - `deleteProperty`: `commitBatch` with `updateBoard({ ['properties.<id>']: deleteField() })` and `updateCard({ ['values.<id>']: deleteField() })` for cards with a value.
    - Delete all cards: `commitBatch` of `deleteCard`. Delete board (menu label `Delete board...`): `write(() => commitBatch(deletes))`, then `write(() => deleteBoardDoc(id))`, then `location.assign('/')`, using the check-then-await pattern above for each step; if a step's `write` returns no promise or the promise rejects, stop without navigating.
    - Import (`loadFromFile`): `validateImportData` (extended per the spec: string IDs matching `^[A-Za-z0-9_-]+$`, not `^__.*__$`, unique within the file; throws with a message that names the bad ID), `normalizeImportedData`, `coerceTypedValues`, then `commitBatch` with `setBoard` (properties map from `toStoredProperty`), `deleteCard` for current records, `setCard` for imported records via `toStoredCard`. Stores the file's `viewState.groupBy` in view settings. If `await write(() => commitBatch(ops))` rejects, banner `Import stopped partway: <message>. Import the file again to finish.` (this replaces the generic write-error banner for this case).
    - Group by, visibility toggles, Hide all, Show all: update view settings and re-render only.
    - `Copy link` menu item: `navigator.clipboard.writeText(location.href)`, then `showSavedIndicator`-style confirmation text `Link copied`.
- Group-by fallback: after the first board snapshot, if `groupBy` names no property, use `null` in memory without saving.
- `saveToStorage` keeps writing only `kanban_theme`; no board data in localStorage.

**Tests:**
- `tests/sync.spec.js` (two contexts A and B on one board created by `createTestBoard` from `samples/roadmap.json`'s schema and 5 cards):
    - `edits to different fields both survive` (criterion 3): A sets Status, B sets Priority on the same card through the card modal at the same time; both contexts and `readCards` show both. Fails if any write sends the whole `values` map.
    - `drag appears in the other window with typed value` (criterion 4): group by Customer-facing in both; A drags a card from `true` to `false`; within 2 seconds B shows it in `false`; `readCards` stores boolean `false`. Repeat for Team (multi-select: stored array) and a number property added for the test (stored number). Fails if `columnKeyToValue` is bypassed.
    - `option rename updates cards everywhere` (criterion 5): A renames `Shipped` to `Done` in the Status editor and saves; B shows `Done`; no card in `readCards` holds `Shipped`. Fails if card updates are missing from the batch.
    - `view settings are per person` (criterion 6): A changes Group by and hides Theme; B's group-by select and visible properties are unchanged. Fails if view settings are written to Firestore.
    - `delete property clears values`: A deletes Effort; `readBoard` lacks it and no card has `values.p_effort`. Fails if `deleteField` is not applied to cards.
    - `write error banner`: in A, `app.write(() => Promise.reject(new Error('boom')))` shows `Couldn't save your last change: boom`, gone after 6 seconds, and the returned promise rejects. Fails if `handleWriteError` is missing or `write` swallows the rejection.
    - `column New card keeps the column value`: grouped by Status, A clicks "New card" under `Blocked`; `readCards` has a new card with `values.p_status === 'Blocked'`; grouped by Customer-facing, a card created under `false` stores boolean `false`. Fails if the value is set after `createRecord` instead of inside it.
    - `option rename keeps custom column order`: A drags the Status columns into a custom order, renames `Shipped` to `Done`; `readBoard` `columnOrder` contains `Done` at `Shipped`'s position. Fails if `columnOrder` is left out of the batch.
- `tests/import.spec.js`:
    - `import sample roadmap` (criterion 9): new board; import `samples/roadmap.json`; `readCards` length 32; `readBoard` has 10 non-title properties and one title; Export JSON's `records` and `schema` equal the file's apart from `exportedAt` and `visible`, after giving the file's properties `options: []`, `optionColors: {}`, `columnOrder: []` where missing. Fails if `setBoard` merges or `toStoredCard` drops fields.
    - `import stopped partway banner`: on a new board (title property only, no cards), import a file of 1200 cards in which the card at index 700 has a `description` longer than 1,100,000 characters; Firestore rejects that commit (document over 1 MiB, `invalid-argument`), so the first chunk (the `setBoard` op plus 499 cards) stays and later chunks do not run. Assert the banner `Import stopped partway:` appears and `readCards` length is 499. Fails if `write` swallows the rejection or the import ignores it. (Aborting network requests is not used: the SDK retries them and the promise never settles.)
    - `delete board removes it and goes home`: on a test board with 3 cards, choose `Delete board...` and accept the confirmation; the URL becomes `/`; `readBoard` shows `exists: false` and `readCards` is empty. Fails if the check after `await` stops a successful delete.
    - `invalid IDs rejected` (criterion 14): files with duplicate record IDs, a property ID containing `.`, and a record ID `__x__` each show the error alert, and `readBoard`/`readCards` are unchanged. Fails if validation is not extended.
    - `missing description and position default` (criterion 19): import a file whose records lack both; card documents hold `description: ''`, `position: 0`. Fails if `toStoredCard` defaults are missing.
- Command: `npm --prefix tests test -- sync.spec.js import.spec.js`

### - [x] Task 5: Rendering remote changes in open modals and during drags

Departure: when a property's definition is unchanged, `updateCardModal` sets text, number and date inputs in place but rebuilds select and checkbox fields (`replaceWith`); the spec allows those to refresh while focused, and rebuilding keeps button styling in one place.
Departure: `saveCardAndRender` now only shows the saved indicator; the board and modal re-render from the snapshot (latency compensation makes it immediate).
Departure: tests `stale button click uses current record`, `option rename refreshes open modal`, `own save shows no alert` and `editor stays open on unrelated change` passed before implementation, because the old code rebuilt the whole modal on every snapshot and had no editor check; they stay as guards for the in-place design.
Departure: a field label opens the editor with `getProperty(id)` at click time, so the editor's base copy is the current property.

**Files:** modify `app.js`; create `tests/realtime.spec.js`.

**Interfaces produced (`app.js`):**
- `refreshCardModal()` replaced by `updateCardModal(record)`: in-place update per the spec; tracks per-field the property definition it was built from (`name`, `type`, `options`, `optionColors`) to decide rebuilds.
- `propertyEditorBase`: the property copy taken in `openPropertyEditorModal`, set to `null` whenever the editor closes, saves, duplicates or deletes (before the write is sent); `checkPropertyEditor()` called from `applyRemoteBoard` and returns at once when `propertyEditorBase` is `null`.
- `deepEqual(a, b)`: arrays by order and value, plain objects by key and value ignoring key order.
- `dragActive` flag set in Sortable `onStart`, cleared in `onEnd`; `renderBoard` requests made while it is set run once after `onEnd`.

**Context:** spec section Rendering remote changes; R9 (`refreshCardModal`, `createSimpleInput`, `createSelectButtons`, `openPropertyEditorModal`, `setupSortables`). Tasks 1 to 4.

**Behavior:**
- Card modal: on each `applyRemoteCards`/`applyRemoteBoard`, if the modal is open: if its card is gone, close the modal; otherwise update the title input, description textarea and each property field in place. Rebuild a field when its property definition changed; rebuild the property container when the set or order of properties changed. Skip only a focused text-entry element (title input, description textarea, text, number or date property input); select buttons and checkboxes always refresh. A skipped update runs on that element's `blur`.
- All modal handlers read the record with `this.getRecord(this.currentCardId)` when the event fires (`createSimpleInput` `onchange`, `createSelectButtons` `onclick`).
- Property editor: on `applyRemoteBoard`, if the edited property is missing, close the editor and `alert('Someone else deleted "<name>".')`; if `deepEqual` finds a difference in `name`, `type`, `options` or `optionColors` versus `propertyEditorBase`, close and `alert('Someone else changed "<name>". Reopen it to see their changes.')`. On Save, `columnOrder` comes from the current property after `applyOptionChanges` maps it.
- Drag: no board re-render while `dragActive`; one render after `onEnd`.

**Tests (`tests/realtime.spec.js`, two contexts on one test board):**
- `focused fields keep unsaved text` (criterion 11): B opens a card, types into the description without blurring; A changes the card's Status; B's textarea keeps its text and B's Status buttons show A's value. Repeat with B typing in the Success metric input. Fails if the container is rebuilt with `innerHTML = ''`.
- `stale button click uses current record`: B opens a card, clicks the `Platform` Team button (focus stays on it); A adds `Data` to Team; B clicks `Mobile`; `readCards` Team is `['Platform', 'Data', 'Mobile']` in any order. Fails if the handler reads a captured record.
- `option rename refreshes open modal` (criterion 17): B has the card modal open; A renames a Status option; B's Status buttons show the new name. Fails if fields are not rebuilt on definition change.
- `editor closes on remote change` (criterion 12): B opens the Status editor; A renames an option and saves; B sees the "Someone else changed" alert (accept via `page.on('dialog')`), the editor is hidden, and no Status value changed after B's editor closed. Fails if `checkPropertyEditor` is missing.
- `own save shows no alert`: B opens the Status editor, renames an option and saves, and separately deletes another property from its editor; `page.on('dialog')` fails the test if any dialog other than the delete confirmation appears. Fails if `propertyEditorBase` is not cleared.
- `editor stays open on unrelated change` (criterion 18): B opens the Status editor; A adds a property; B's editor stays open. Fails if comparison is by reference or includes `columnOrder`.
- `open card deleted remotely closes modal`: B opens a card; A deletes it; B's modal closes. Fails if the missing-card check is absent.
- `remote change during drag waits`: B starts a drag (mouse down and move on a card handle, no mouse up); A edits another card's title; B's board DOM is unchanged until mouse up, then shows A's change. Fails if renders are not deferred.
- Command: `npm --prefix tests test -- realtime.spec.js`

### - [x] Task 6: Online only: offline detection, banners, write guards

Departure: added test `open modal controls disabled while offline` for the modal-disabling behavior, which the listed tests did not cover.
Departure: `showBanner(text, hideAfter, kind)` records the banner kind; when a timed write-error or import banner hides, the offline or listener-error banner comes back if that state still holds.
Departure: `body.offline` also dims the board and toolbar actions (`opacity: 0.6`) besides `pointer-events: none`.
Departure: the board page's `online`/`offline` listeners are registered in `startBoard`; the start screen keeps its own listeners for the New board button.

**Files:** modify `app.js`, `style.css`, `index.html`; create `tests/offline.spec.js`.

**Interfaces produced (`app.js`):**
- `this.online` boolean; `applyStatus({ source, fromCache })` and `window` `online`/`offline` listeners update it per the spec's Online only rules, using `this.latestFromCache.board` and `.cards` from Task 4 ("either listener" means either value is `true`); `setOnline(value)` toggles `body.offline` and the banner.
- `canWrite()` -> `this.online && !this.listenerFailed`.
- `write(fn)` from Task 4 gains a guard: returns `undefined` without calling `fn` when `!canWrite()`. Call sites are unchanged.
- `handleListenerError(error)`: sets `listenerFailed`, shows `Can't reach the board: <message>. Reload to try again.`, applies the offline styling.

**Context:** spec sections Online only and Errors; R7. Tasks 1 to 5.

**Behavior:**
- Offline after an `offline` event or any `fromCache: true` status (including during loading). Online after a `fromCache: false` status, or on the `online` event unless the latest status had `fromCache: true`.
- Offline: banner `Offline, editing paused`; `body.offline` sets `pointer-events: none` on the board and toolbar actions and disables inputs, textareas, selects and buttons inside open modals except close buttons; re-enabled when online.
- Every write path, including keyboard-triggered buttons, goes through `write(fn)`. The body-level JSON drop handler (`setupDragAndDrop`) and the import file input return early when `!canWrite()`, before showing the import confirmation.
- The banner element is shared: offline, listener error, write error and import-partial messages use one `#banner` with a `kind` so a later message replaces an earlier one; offline and listener-error banners stay until cleared; write-error and import messages hide after 5 seconds.

**Tests (`tests/offline.spec.js`):**
- `offline banner and blocked editing` (criterion 8): `context.setOffline(true)`; banner appears within 5 seconds; a card's computed `pointer-events` is `none`, and `click({ force: true })` on it does not open the modal; `setOffline(false)`; banner disappears; a card opens and an edit saves (`readCards`). Fails if offline handling or the `body.offline` styling is missing. (Criterion 13's test covers `fromCache`.)
- `cache-only load stays loading` (criterion 13): route-abort `https://firestore.googleapis.com/**`; open an existing board's link; `Loading board...` and the offline banner show; `Board not found` never appears within 15 seconds. Fails if loading treats a cache miss as missing.
- `offline drop writes nothing` (criterion 15): offline; dispatch a drop of `samples/roadmap.json` on `document.body`; no import confirmation appears; back online; `readBoard`/`readCards` unchanged. Fails if the drop handler does not check `canWrite()`.
- `short drop clears banner` (criterion 16): with Firestore connected, `page.evaluate(() => { dispatchEvent(new Event('offline')); setTimeout(() => dispatchEvent(new Event('online')), 500) })`; after 1 second no banner. Fails if the `online` event cannot clear offline.
- `listener error banner`: `app.handleListenerError(new Error('boom'))` shows `Can't reach the board: boom. Reload to try again.`; then `page.evaluate(() => app.updateRecord(<cardId>, { title: 'x' }))`; `app.getRecord(<cardId>).title` is unchanged (latency compensation would change it at once if a write went out), and polling `readCards` for 3 seconds never shows `x`. Fails if `canWrite` ignores `listenerFailed`.
- Command: `npm --prefix tests test -- offline.spec.js`, then the full suite: `npm --prefix tests test`

## After the last task

Production deploy (`firebase deploy --project shoe-slowernet`) publishes the site to Firebase Hosting for project `shoe-slowernet` (the deployed site uses database `shoe-prod`) and the rules to both databases; it is outward-facing and happens only with the partner's approval during finish-branch, not as a task.
