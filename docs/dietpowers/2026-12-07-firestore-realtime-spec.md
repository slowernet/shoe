# Spec: Firestore storage with real-time collaboration

Date: 2026-12-07. Brainstorm tracker: `.dietpowers/trackers/2026-12-07-firestore-realtime-brainstorm.md`.

## Goal

Move board storage from the browser's localStorage to Google Cloud Firestore so a small team can share a board by link and edit it together. In the partner's words: "move storage to firestore and support realtime collaborative editing. We don't need security beyond a long URL per project." Use case settled as **small team**: a handful of people open the same board link and sometimes edit at the same time; card moves and field changes show up live for everyone; two people editing different fields never overwrite each other.

## Constraints

- No build step and no `package.json`. Firebase JS SDK **13.4.0**, loaded as ES modules from:
    - `https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js`
    - `https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js`
- Firestore default memory cache only. No `persistentLocalCache` (partner chose **online only**).
- Hosting: Firebase Hosting; site and security rules deploy together with `firebase deploy`.
- Board route: `/b/<boardId>`. Start screen: `/`.
- Board ID: 20 characters from `[a-z0-9]`, shown and stored as four groups of 5 joined by hyphens, e.g. `k3x9q-2m7p0-a8w5r-1t6zc` (23 characters). Canonical pattern: `^[a-z0-9]{5}(-[a-z0-9]{5}){3}$`. Space 36^20 ≈ 1.3 × 10^31.
- Firestore paths: `boards/{boardId}` and `boards/{boardId}/cards/{cardId}`.
- localStorage keys: `kanban_view_<boardId>` (per-person view settings), `kanban_theme` (global theme, unchanged). Legacy keys read only for download: `kanban_schema`, `kanban_records`, `kanban_view`.
- Batch size: at most 500 operations per `writeBatch` commit.
- Remote changes appear in other open windows within 2 seconds on a normal connection.
- UI text, exact:
    - Offline banner: `Offline, editing paused`
    - Listener error banner: `Can't reach the board: <message>`
    - Write error banner: `Couldn't save your last change: <message>`
    - SDK load failure: `Couldn't load the app. Check your connection and reload.`
    - Loading: `Loading board...`
    - Missing board: `Board not found`
    - Start screen buttons: `New board`, `Download old board`
    - Menu item: `Copy link`; the existing `Delete database...` item becomes `Delete board...`
- Code follows `CLAUDE.md`: no semicolons, `el()`/`qs()` helpers, user text never in `innerHTML`, 4-space indentation in JS and CSS.

## Design

### Files

| File | Change |
|---|---|
| `store.js` (new, ES module) | The only file that talks to Firestore. Initializes the app from `firebase-config.js`, connects to the emulator on `localhost`, generates board IDs, subscribes, writes. |
| `firebase-config.js` (new, ES module) | `export default { apiKey, authDomain, projectId, appId, ... }`, the public web config. Committed. |
| `app.js` | Loaded as `<script type="module">`, imports `store.js`. Keeps in-memory `schema` and `records` and all rendering. Replaces `saveToStorage()` and direct `localStorage` board writes with `store.js` calls. Adds the start screen, loading, not-found, banners, and per-person view settings. |
| `index.html` | Root-absolute asset paths (`/style.css`, `/icons.js`, `/app.js`); `type="module"` on `app.js`; start screen and banner markup; `Copy link` menu item; `Delete board...` label. |
| `style.css` | Start screen, banners, `body.offline` styles. |
| `firebase.json` (new) | Hosting serves the repo root, ignores `firebase.json`, `.firebaserc`, `firestore.rules`, `docs/**`, `samples/**`, `.dietpowers/**`, `.playwright-mcp/**`, `CLAUDE.md`, `**/.*`. Rewrite `/b/**` to `/index.html`. Points Firestore rules at `firestore.rules`. Emulator ports: hosting 5000, firestore 8080. |
| `.firebaserc` (new) | Default project ID (supplied by the partner). |
| `firestore.rules` (new) | See Security rules. |
| `CLAUDE.md` | Running section: dev server becomes `firebase emulators:start --only hosting,firestore`; testing notes updated. |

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
    - `onBoard(properties)` on each board snapshot; `onBoard(null)` when the board document does not exist.
    - `onCards(cards)` on each cards snapshot, with the full list `[{ id, title, description, position, values }]`.
    - `onStatus('online' | 'offline')` when connection state changes (see Online only).
    - `onError(error)` when either listener fails.
- `updateBoard(boardId, fields)`: `updateDoc` with dot paths, e.g. `{ 'properties.p_x.name': 'Stage' }`; removal uses `deleteField()`.
- `setCard(boardId, card)`, `updateCard(boardId, cardId, fields)` (dot paths, e.g. `{ 'values.p_status': 'Shipped' }`), `deleteCard(boardId, cardId)`.
- `commitBatch(boardId, ops)`: `ops` is a list of `{ kind: 'setBoard' | 'updateBoard' | 'setCard' | 'updateCard' | 'deleteCard', cardId?, data? }`, committed in chunks of at most 500.
- All write functions return the Firestore promise; `app.js` catches rejections (see Errors).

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
| Import JSON | after `validateImportData`, `normalizeImportedData` and `coerceTypedValues`: `commitBatch` with `setBoard` (properties from the file's schema), `deleteCard` for existing cards, `setCard` for imported cards. The file's `viewState.groupBy` goes into this person's `kanban_view_<boardId>` |
| Export JSON | unchanged; built from memory in today's format |
| Toggle property visibility, Hide all, Show all, Group by | per-person localStorage only; no Firestore write |
| Theme | `kanban_theme` only, unchanged |

Multi-select values are written as the whole array for that field, so the last write to that field wins.

### Rendering remote changes

- Each `onBoard`/`onCards` call rebuilds `schema`/`records`, refreshes the group-by dropdown, and calls `renderBoard()`.
- Card modal open: its fields refresh from the new record, except the element that has focus, which keeps the user's text. If the open card no longer exists, the modal closes.
- Property editor open: if its property no longer exists, the editor closes and an `alert` says the property was deleted by someone else.
- A drag in progress is not interrupted: while a Sortable drag is active, renders are deferred until it ends, then one render runs.

### Start screen

- Shows `New board`. Clicking it calls `createBoard({ [titleId]: title property }, [])` and then `location.assign('/b/' + id)`.
- If legacy `kanban_schema` or `kanban_records` exist in localStorage, also shows `Download old board`, which downloads them as JSON in the current export format (`version`, `schema`, `records`, `viewState`, `exportedAt`). Legacy keys are never deleted.

### Online only

- The app treats the connection as offline when `navigator.onLine` is false, or when a snapshot arrives with `metadata.fromCache === true` after the first snapshot from the server.
- It treats the connection as online again after the `online` event and the next snapshot with `metadata.fromCache === false`.
- Offline: banner `Offline, editing paused`; `body.offline` class sets `pointer-events: none` on the board and toolbar actions, and disables inputs, textareas, selects and buttons inside open modals except close buttons. No writes are attempted while offline.

### Errors

- Listener error: banner `Can't reach the board: <message>`, editing paused as when offline.
- Write rejected: `console.error(error)` and banner `Couldn't save your last change: <message>`. Firestore's next snapshot restores the server state; the banner hides after 5 seconds.
- Firebase SDK import fails (CDN unreachable): the module fails to load; a classic inline script in `index.html` shows `Couldn't load the app. Check your connection and reload.` if `window.app` is not set 10 seconds after `DOMContentLoaded`.
- `createBoard` fails: `alert('Couldn't create the board: <message>')`, stay on the start screen.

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

- Local: `firebase emulators:start --only hosting,firestore`, app at `http://localhost:5000`. `store.js` calls `connectFirestoreEmulator(db, 'localhost', 8080)` when `location.hostname` is `localhost` or `127.0.0.1`.
- Tests: Playwright against the emulators, using two browser contexts on the same board (see Success criteria).

## Inputs and failure behavior

| Input | Allowed values | When invalid or failing |
|---|---|---|
| URL path | `/`, `/b/<id>` | Non-canonical ID normalized and redirected if 20 `[a-z0-9]` remain, else `Board not found` |
| Board document | exists / missing | Missing: `Board not found` with `New board` |
| Card document fields | as Data model | Unknown property IDs in `values` are ignored when rendering; missing `title` renders as empty (`?? ''`) |
| `kanban_view_<boardId>` | JSON `{ groupBy, hidden }` | Unparseable or missing: defaults; a `groupBy` naming a property that no longer exists falls back to `null` |
| Imported JSON | today's export format | Existing `validateImportData` errors alert as today; nothing is written |
| Firestore listener | snapshots | Error banner; editing paused |
| Firestore write | promise | Rejection: error banner; server state restored by next snapshot |
| Network | online / offline | Offline banner; editing paused; resumes automatically |
| Rerun | Reloading a board page resubscribes; `New board` always creates a fresh ID; importing twice replaces the board twice with the same result |

## Success criteria

Each is checked by a Playwright test against the emulators unless noted.

1. Visiting `/` shows `New board`; clicking it loads `/b/<id>` where `<id>` matches `^[a-z0-9]{5}(-[a-z0-9]{5}){3}$`, and `boards/<id>` exists with exactly one property, `isTitle: true`.
2. Visiting `/b/K3X9Q2M7P0A8W5R1T6ZC` (uppercase, no hyphens) redirects to `/b/k3x9q-2m7p0-a8w5r-1t6zc`. Visiting `/b/abc` shows `Board not found`.
3. With two contexts on one board, context A sets a card's Status while context B sets the same card's Priority at the same time; after both settle, both contexts and the Firestore document show both new values.
4. A card dragged to another column in context A appears in that column in context B within 2 seconds, and its stored group-by value has the property's type (boolean for checkbox, number for number, array for multi-select).
5. Renaming a select option in context A's property editor updates that value on all affected cards in context B, and no card holds the old value.
6. Changing Group by or hiding a property in context A does not change context B's grouping or visible properties.
7. From the page, `getDocs(collection(db, 'boards'))` is rejected with `permission-denied`; `getDoc(doc(db, 'boards', 'not-a-valid-id'))` is rejected with `permission-denied`.
8. With context A set offline (`context.setOffline(true)`), the banner `Offline, editing paused` appears within 5 seconds and clicking a card does not open the modal; after `setOffline(false)` the banner disappears and editing works.
9. Importing `samples/roadmap.json` into a new board results in 32 card documents and 10 non-title properties; Export from that board produces JSON whose `records` and `schema` match the file's apart from `exportedAt` and `visible` flags.
10. With legacy `kanban_schema`/`kanban_records` set in localStorage, the start screen shows `Download old board`, and the downloaded file passes `validateImportData`.
11. Editing a card's description in context B while context A changes the same card's Status does not change the text in B's focused textarea.

## Assumptions

- The partner creates a Firebase project on the Spark (free) plan and supplies the web config and project ID. Until then, `firebase-config.js` holds placeholders and development uses the emulators.
- Quota: a small team stays well below 50,000 reads and 20,000 writes a day (loading a 32-card board costs about 33 reads per person). **Unverified:** whether exceeding a Spark quota shuts Firestore off for the rest of the day or the rest of the month; sources disagree (see References).
- **Unverified:** the maximum number of operations per batch is not stated in current docs; 500 per commit is assumed safe.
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
