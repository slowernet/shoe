# Plan: Private boards with Google sign-in

- Spec: `docs/dietpowers/2026-12-08-google-sign-in-spec.md` @ 5f3e693
- Base: main
- Commits: approved

**Goal:** make boards private: Google sign-in through Firebase Authentication, with each board visible and editable only to its owner and the email addresses the owner invites.

**Architecture:** a new `public/auth.js` is the only code that talks to Firebase Auth and shares the Firebase app that `public/store.js` now exports. `store.js` gains board ownership fields, a board list query, a claim write and a one-off board read; `app.js` waits for the first auth state, routes signed-out visitors to a sign-in screen, reads a board before subscribing to it, and reloads on any later auth change. A new `public/sharing.js` method group holds the Share drawer and board-name editing. `firestore.rules` enforces membership by verified, lowercased email. Tests move their setup, reads and cleanup to the Firebase Admin SDK in Node and sign pages in with custom tokens.

## Global constraints

Copied verbatim from the spec's Constraints section.

- Firebase JS SDK **13.4.0** from gstatic, ES modules, no build step: `https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js`, `.../firebase-firestore.js`, `.../firebase-auth.js`.
- Sign-in uses `signInWithPopup(auth, new GoogleAuthProvider())`. No redirect flow; `authDomain` stays `shoe-slowernet.firebaseapp.com`.
- Emails are compared lowercased everywhere (client writes and rules).
- Board document fields added: `name` (string), `ownerEmail` (lowercased string), `memberEmails` (array of lowercased strings, always containing `ownerEmail`). Default name: `Untitled - YYYY-MM-DD HH:MM`, from the board's creation time in the creator's local timezone, 24-hour, zero-padded (for example `Untitled - 2026-12-08 17:32`). A board without a stored `name` displays that text computed from its `createdAt`, or `Untitled` if it has no `createdAt`.
- Roles: owner (everything, including invite, remove, delete board) and editors (everything except changing `ownerEmail` or `memberEmails`, and deleting the board). Ownership transfer is out of scope.
- An email is valid if, after trimming, it contains exactly one `@` with at least one character on each side.
- Tests: `firebase-admin` as a dev dependency in `tests/package.json`; the service-account key lives at `.secrets/service-account.json` (gitignored, mode 600, never committed, never deployed: Hosting serves only `public/`); tests use `GOOGLE_APPLICATION_CREDENTIALS` if it is set, otherwise that path.
- UI text, exact:
    - Sign-in button: `Sign in with Google`
    - Sign-in errors: `Sign-in was cancelled` (popup closed), `Allow pop-ups to sign in` (popup blocked), `Couldn't sign in: <message>` (other)
    - Claim banner: `You now own this board`
    - No access: `You don't have access to this board`, button `Back to your boards`
    - Missing board: `Board not found` (unchanged)
    - Menu items: `Share...`, `Sign out`
    - Sharing drawer: title `Share`, button `Invite`, owner marker `Owner`, invalid email message `Enter a valid email address`
    - Board list empty state: `No boards yet`
- Code follows `CLAUDE.md` (no semicolons, `el()`/`qs()`, no user text in `innerHTML`, 4-space indentation).

Additional working rules (from the spec's Rollout section and the owner's preferences):
- Deploy rules to `shoe-test` only during development. No task deploys rules to `shoe-prod` or deploys Hosting; the release deploy happens in finish-branch with Eliot's approval.
- No tests that only read back CSS values. Run the full suite at most once per task, at its end (`npm --prefix tests test`, 8 workers, real `shoe-test`). Individual test files may be run while writing them.
- Tests read the key from `GOOGLE_APPLICATION_CREDENTIALS` if set, otherwise `.secrets/service-account.json` (already in place, gitignored).

## References

- R1. CDN ES modules for 13.4.0, including `firebase-auth.js`; no Auth breaking changes in 13.x; Auth loads gapi/reCAPTCHA through Trusted Types policy `firebase-js-sdk-policy` (no CSP is configured, so nothing to do). https://firebase.google.com/docs/web/alt-setup, https://firebase.google.com/support/release-notes/js
- R2. Google sign-in on the web: `signInWithPopup(auth, new GoogleAuthProvider())`; popup errors include codes `auth/popup-closed-by-user`, `auth/cancelled-popup-request` (treat both as cancelled) and `auth/popup-blocked`. https://firebase.google.com/docs/auth/web/google-signin
- R3. Auth APIs for the browser key: Identity Toolkit API and Token Service API. https://firebase.google.com/docs/projects/api-keys
- R4. Rules: `request.auth.token.email`, `email_verified`; `diff().affectedKeys()`; `get()` limits (10 per single-document request, 20 per batch or transaction; cached calls do not count; each is a billed read); rules are not filters, so the list query must match the list rule. https://firebase.google.com/docs/rules/rules-and-auth, https://firebase.google.com/docs/firestore/security/rules-fields, https://firebase.google.com/docs/firestore/security/rules-conditions, https://firebase.google.com/docs/firestore/security/rules-query
- R5. Admin SDK custom tokens: `getAuth(adminApp).createCustomToken(uid)` (valid 1 hour); client `signInWithCustomToken(auth, token)` creates the session. https://firebase.google.com/docs/auth/admin/create-custom-tokens
- R6. Admin SDK Firestore for a named database: `getFirestore(adminApp, 'shoe-test')` from `firebase-admin/firestore` (requires a firebase-admin version that supports named databases; the latest 13.x does).
- R7. Existing code (line numbers at 1a672c4):
    - `public/store.js`: `db` initialized at line 10 from an unnamed `initializeApp(config)`; `createBoard` 32; `subscribe` 44 (board dedupe compares only `properties`, lines 51-55); `applyOp` `setBoard` replaces the document (line 83).
    - `public/app.js`: `init` 27 calls `route()` synchronously and then sets `window.appStarted`; `route` 39; `showScreen` 49 (screens `start`, `loading`, `notFound`, `board`); `startBoard` 54 (adds window `online`/`offline` listeners, then `store.subscribe`); `applyRemoteBoard(properties)` 70; `createNewBoard` 228 calls `store.createBoard(properties)`; `setupMenuListeners` 510; `deleteBoard` 471.
    - `public/import-export.js` `loadFromFile` 82 sends `{ kind: 'setBoard', data: { properties } }` first.
    - `public/index.html`: screens `#startScreen` (with `#newBoardBtn`, `#downloadOldBoardBtn`), `#loadingScreen`, `#notFoundScreen` (with `.new-board-btn`), `#banner`, `#loadFailure`; toolbar menu items `#copyLinkBtn`, `#settingsBtn`, `#addPropertyBtn`, `#exportBtn`, `#importBtn`, `#deleteAllCardsBtn`, `#deleteBoardBtn`, `#themeToggleBtn`; right drawers use class `drawer drawer-right` and are registered in `setupDrawers` (`app.js:347`) with their close buttons.
    - `tests/helpers.js`: everything goes through an unauthenticated in-page app named `'test-client'` (`firestoreClient`); `createTestBoard(page, { properties, cards })` tracks the id before writing; `cleanupBoards` deletes one board at a time.
    - `tests/board-helpers.js`: `createSampleBoard(page, …)`, `openBoard(page, id)` waits for `#app`.
    - Tests calling store functions inside the page: `tests/store-setup.spec.js` (`storeCreateBoard`), `tests/store-sync.spec.js` (`listen`, `call`), `tests/routing.spec.js:94`, `tests/realtime.spec.js:133`.
    - `firebase.json` applies `firestore.rules` to databases `shoe-test` and `shoe-prod`.

## Tasks

### - [x] Task 1: Test harness on the Admin SDK, `auth.js`, and checks of the spec's unverified assumptions

**Files:** create `public/auth.js`, `tests/auth-setup.spec.js`; modify `public/store.js` (export `app`), `firestore.rules` (interim list rule, see Behavior), `tests/package.json`, `tests/helpers.js`, `tests/board-helpers.js`, `tests/store-setup.spec.js`, `tests/rules.spec.js` (temporarily, see Behavior), `CLAUDE.md` (test setup note), `.gitignore` if needed.

**Interfaces produced:**
- `public/store.js`: `export const app` (the initialized Firebase app); `db` unchanged.
- `public/auth.js`:
    - `export const auth` → `getAuth(app)`
    - `export function signIn()` → Promise; `signInWithPopup(auth, new GoogleAuthProvider())`
    - `export function signOut()` → Promise
    - `export function onUserChange(callback)` → unsubscribe; callback gets `{ email, name, photoURL }` (email lowercased) or `null`
    - `export function currentEmail()` → lowercased email of `auth.currentUser` or `null`
    - `export function toAppUser(user)` → `{ email, name, photoURL }` with `email` lowercased, or `null` for `null`; the pure mapper `onUserChange` and `currentEmail` use (exported for testing)
- `tests/helpers.js` (Node side):
    - `export const USERS = { owner: 'shoe-test-owner@example.com', editor: 'shoe-test-editor@example.com', outsider: 'shoe-test-outsider@example.com', unverified: 'shoe-test-unverified@example.com' }`
    - `export async function testToken(email)` → custom token string; gets or creates the user (deterministic uid `test-` + the email's local part with non-`[a-z0-9-]` replaced by `-`; `emailVerified: email !== USERS.unverified`; treats `auth/uid-already-exists` and `auth/email-already-exists` as success).
    - `export async function signInAs(page, email, path = '/')` → navigates to `path`, signs the page in, waits until signed in (see Behavior).
    - `export const defaultBoardName = date => ...` → `Untitled - YYYY-MM-DD HH:MM` in local time, zero-padded (Node copy of the format; Task 2 adds the app's copy in `public/utils.js`).
    - `export async function createTestBoard(page, { properties, cards, owner = USERS.owner, members, name, createdAt } = {})` → board id; writes through the Admin SDK. `name` omitted (undefined) → `defaultBoardName(createdAt ?? new Date())`; `name: null` → no `name` field. `createdAt` (a `Date`) is written as `Timestamp.fromDate(createdAt)`; omitted → `FieldValue.serverTimestamp()`. `owner: null` writes an ownerless board (no `ownerEmail`, no `memberEmails`, no `name`). `page` is kept for call-site compatibility and used only to generate an id with `/store.js`'s `newBoardId` (or a Node copy of the same algorithm; executor's call).
    - `readBoard(page, id)`, `readCards(page, id)`, `readRawCards(page, id)`, `deleteBoardDoc(page, id)`, `cleanupBoards(page)`: same signatures, now through the Admin SDK.
    - `export async function signedInClient(page, email)`: initializes the in-page `'test-client'` app (as `firestoreClient` does today), then signs that app's own Auth instance in with `signInWithCustomToken(getAuth(testApp), await testToken(email))`. Replaces `firestoreClient` for rules tests.

**Context:** R1, R2, R5, R6, R7. Imitate `public/icons.js` / `public/store.js` for module layout. Spec sections Testing and Setup steps for the owner.

**Behavior:**
- **Setup check first.** Before anything else, confirm the three owner setup steps; if any fails, stop the task and report to Eliot with the failing step and the spec link for it:
    1. The key is readable at `GOOGLE_APPLICATION_CREDENTIALS` if set, otherwise at `.secrets/service-account.json`.
    2. A probe can create a custom token and sign a page in with it (this also exercises the key's Identity Toolkit and Token Service access: an API-key restriction error such as `API_KEY_SERVICE_BLOCKED` or `auth/requests-from-referer-...-are-blocked` means step 2 of the setup is missing).
    3. The Google provider is enabled. Custom-token tests do not depend on it and there is no reliable automated check without a real Google account, so record "Google provider: manual check by Eliot (criterion 14)" as a Departure and continue. Steps 1 and 2 are hard stops; step 3 is not.
- **Assumption check (spec Assumptions, first bullet).** `tests/auth-setup.spec.js` test `custom-token users carry a verified email`: sign a page in with `signInAs(page, USERS.owner)`; in the page, `(await auth.currentUser.getIdTokenResult()).claims` has `email === USERS.owner` and `email_verified === true`; for `USERS.unverified`, `email_verified === false`. If the claims lack `email`, switch `testToken` to `createCustomToken(uid, { email, email_verified })`, rerun, and record a Departure; if neither works, stop and report.
- **Single-database rules deploy syntax.** Find the command that deploys `firestore.rules` to `shoe-test` only, with `firebase deploy --help` and a dry run (`firebase deploy --only firestore:shoe-test --dry-run --project shoe-slowernet`; if the CLI rejects it, try the documented alternative it suggests). Record the confirmed command in `CLAUDE.md`'s Running and verifying section and as a Departure line here.
- **Interim list rule on `shoe-test` only.** Tasks 2 and 3 run board-list queries, which today's rules deny (no `list`). Replace `firestore.rules` with the current open rules plus one `list` rule, and deploy it to `shoe-test` only with the confirmed command (never `shoe-prod`):
    ```
    rules_version = '2';
    service cloud.firestore {
      match /databases/{database}/documents {
        match /boards/{boardId} {
          allow get, create, update, delete: if boardId.matches('^[a-z0-9]{5}(-[a-z0-9]{5}){3}$');
          allow list: if request.auth != null && request.auth.token.email.lower() in resource.data.memberEmails;
          match /cards/{cardId} {
            allow read, write: if boardId.matches('^[a-z0-9]{5}(-[a-z0-9]{5}){3}$');
          }
        }
      }
    }
    ```
    Task 4 replaces this file with the spec's rules.
- `tests/package.json`: add `firebase-admin` (latest 13.x at install time, pinned exactly). `npm --prefix tests install`.
- `tests/helpers.js`: resolve `keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS ?? <repo>/.secrets/service-account.json` (repo root resolved from `import.meta.url`). If that file is missing or unreadable, throw `Service-account key not found: set GOOGLE_APPLICATION_CREDENTIALS or place the key at .secrets/service-account.json (see the spec's Setup steps)`; an unset variable alone is not an error. Then initialize one Admin app per worker process (`initializeApp({ credential: cert(keyPath), projectId: 'shoe-slowernet' })`) and `getFirestore(adminApp, 'shoe-test')`.
- `createTestBoard` writes `{ version: 1, createdAt, name, ownerEmail: owner, memberEmails: members ?? [owner], properties }` per the interface rules above (`name` omitted when `null`; or the ownerless shape), tracks the id before writing, then writes cards in Admin batches of 500. `readBoard` returns `{ exists, ...data, createdAt: null }` as today.
- `signInAs(page, email, path)`: `page.goto(path)`; wait until the app has delivered its first auth state (Task 1: until `window.app` exists and `/auth.js` reports via `onUserChange` once; from Task 3: until `#signInScreen` or a signed-in screen is visible). If the page's `currentEmail()` already equals `email`, skip signing in and return once the signed-in screen (or the requested page) is visible. Otherwise mint the token in Node; in the page, `const { auth } = await import('/auth.js')`, `const { signInWithCustomToken } = await import('<SDK>/firebase-auth.js')`, call it. Until Task 3 adds reload-on-auth-change, the page does not reload; the helper therefore, after `signInWithCustomToken` resolves, calls `page.reload()` itself if no navigation started within 1 s, then waits for `page.waitForLoadState('domcontentloaded')` and for `window.app`. Task 3 removes the manual reload fallback once the app reloads on its own.
- `tests/store-setup.spec.js` `storeCreateBoard` passes `USERS.owner` as `ownerEmail` (Task 2 adds the parameter; until then the extra argument is ignored).
- `tests/rules.spec.js`: switch `firestoreClient` to `signedInClient(page, USERS.owner)`; the existing six tests must still pass against the current deployed (open) rules. Replace the header comment's `firebase deploy --only firestore` (which deploys to both databases) with the confirmed shoe-test-only deploy command.
- Existing specs keep working unchanged through the helpers (they now write boards with ownership fields through the Admin SDK; the old rules ignore those fields).
- `CLAUDE.md`: Running and verifying gains: tests read the service-account key from `.secrets/service-account.json` (or `GOOGLE_APPLICATION_CREDENTIALS`); test users are the fixed `USERS` emails in the real Auth project; the confirmed shoe-test-only rules deploy command.

**Tests:**
- `tests/auth-setup.spec.js`:
    - `custom-token users carry a verified email` (above). Fails if `testToken` creates users without `emailVerified` or without an email.
    - `auth.js maps users and reports sign-in changes`: `toAppUser({ email: 'Mixed.Case@Example.COM', displayName: 'X', photoURL: null })` returns `email: 'mixed.case@example.com'` and `toAppUser(null)` returns `null` (fails if the mapper does not lowercase); after `signInAs(page, USERS.owner)`, `onUserChange` delivers `{ email: USERS.owner }` and `currentEmail()` returns it; after `signOut()`, the callback gets `null` (fails if sign-out is not reported).
    - `admin helpers write ownership fields`: `createTestBoard(page, { createdAt: new Date(2026, 11, 8, 17, 32) })` then `readBoard` shows `ownerEmail: USERS.owner`, `memberEmails: [USERS.owner]`, `name: 'Untitled - 2026-12-08 17:32'`; `createTestBoard(page, { name: null })` has no `name`; `createTestBoard(page, { owner: null })` shows none of the three. Fails if the helper omits or always writes them.
- Command: `npm --prefix tests test -- auth-setup.spec.js rules.spec.js store-setup.spec.js`, then the full suite once.

Departure: Google provider: manual check by Eliot (criterion 14).
Departure: the shoe-test-only rules deploy command is `firebase deploy --only firestore:shoe-test --project shoe-slowernet` (dry run passed; firebase-tools 15.38.1 `firestore/fsConfig.js` selects only the `firebase.json` entry whose `database` is `shoe-test`). The interim rules were deployed with it.
Departure: `firebase-admin` is pinned to 14.6.0, the latest release at install time (14.x is the current major and supports named databases), instead of the latest 13.x.
Departure: `signInAs` waits for `window.appStarted` and `auth.authStateReady()` instead of a one-off `onUserChange` callback; both mean the first auth state has arrived.
Departure: `tests/board-helpers.js` needed no change; `cleanupBoards` keeps its `page` parameter at call sites but no longer uses it.

### - [x] Task 2: `store.js` ownership, board list, claim, board read, import update, wider board snapshots

**Files:** modify `public/store.js`, `public/app.js` (`applyRemoteBoard` and `createNewBoard` adapt), `public/import-export.js` (no op change needed if `setBoard` keeps its name; see Behavior), `tests/store-setup.spec.js`, `tests/store-sync.spec.js`.

**Interfaces produced (`public/store.js`):**
- `createBoard(properties, cards = [], ownerEmail)` → boardId; writes `{ version: 1, createdAt, name: defaultBoardName(new Date()), ownerEmail, memberEmails: [ownerEmail], properties }`.
- `public/utils.js` gains `export const defaultBoardName = date => `Untitled - ${YYYY}-${MM}-${DD} ${HH}:${mm}`` (local time, zero-padded, built from `getFullYear`, `getMonth() + 1`, `getDate`, `getHours`, `getMinutes`) and `export const boardDisplayName = board => board.name || (board.createdAt ? defaultBoardName(board.createdAt) : 'Untitled')` (`createdAt` as a `Date`); `store.createBoard` imports `defaultBoardName`. Tests use the Node copy Task 1 added to `tests/helpers.js`.
- `listMyBoards(email)` → Promise of `[{ id, name, ownerEmail, createdAt }]` (`createdAt` as a `Date` or `null`), from `query(collection(db, 'boards'), where('memberEmails', 'array-contains', email))`.
- `claimBoard(boardId, email)` → Promise; `updateDoc` with `ownerEmail: email` and `memberEmails: [email]` only (unnamed boards use the display fallback).
- `getBoard(boardId)` → Promise of `{ exists: boolean, data: object | null }` via `getDoc`; rejects with the Firestore error otherwise.
- `subscribe(...)`: `onBoard` receives `{ name, ownerEmail, memberEmails, properties, createdAt }` (or `null`), with `createdAt` converted by `Timestamp.toDate()` or `null` when absent or still pending; the dedupe compares `JSON.stringify` of `name`, `ownerEmail`, `memberEmails` and `properties` only (excluding `createdAt`, so the server timestamp resolving does not fire an extra `onBoard`).
- `applyOp` `setBoard`: `batch.update(boardRef(boardId), { properties: data.properties })` (the op name stays `setBoard` so `import-export.js` needs no change).

**Context:** R4, R7; spec Modules (`store.js` row). Task 1's `app` export.

**Behavior:**
- `app.js` `applyRemoteBoard(board)`: `null` → not-found screen (as today); otherwise store `this.board = { name, ownerEmail, memberEmails, createdAt }` and build `this.schema` from `board.properties ?? {}` exactly as today.
- `app.js` `createNewBoard` passes `auth.currentEmail()` as `ownerEmail` (import `currentEmail` from `/auth.js`). Until Task 3 requires sign-in, a signed-out caller passes `null`; Task 3 makes that impossible.
- No UI changes in this task.

**Tests:**
- `tests/store-setup.spec.js` `createBoard writes all cards`: also asserts the board has `name` equal to `defaultBoardName(before)` or `defaultBoardName(after)`, where `before` and `after` are `new Date()` taken just before and just after the creation (so a minute boundary cannot fail it), `ownerEmail: USERS.owner`, `memberEmails: [USERS.owner]` (page signed in with `signInAs` first). Fails if `createBoard` drops the ownership fields.
- `tests/store-sync.spec.js`:
    - Replace `setBoard replaces properties` with `setBoard updates properties and keeps ownership and name`: after the op, properties equal the new set and `name`, `ownerEmail`, `memberEmails` are unchanged. Fails if `setBoard` still uses `batch.set`.
    - `board snapshots report name and membership changes`: subscribe; update `name` via `updateBoard`; `onBoard` fires with the new name; then update `memberEmails`; fires again. Fails if the dedupe compares only `properties`.
    - `listMyBoards returns boards containing the email`: create two boards for `USERS.owner` and one for `USERS.outsider` (Admin helper); `listMyBoards(USERS.owner)` (page signed in as owner) contains both of the owner's ids and not the outsider's id. Fails if the query field or operator is wrong.
    - `getBoard reports existence`: an existing id → `{ exists: true, data }` with `ownerEmail`; a fresh `newBoardId()` → `{ exists: false, data: null }`. Fails if `getBoard` throws or swaps the flags for a missing document.
    - `claimBoard sets owner and sole member`: ownerless board (Admin helper `owner: null`); `claimBoard(id, USERS.owner)`; `readBoard` shows `ownerEmail: USERS.owner`, `memberEmails: [USERS.owner]`, and no `name` field. Fails if a field is missing or the claim writes a name.
- Existing store-sync tests sign in (`signInAs`) before calling store functions in the page.
- Command: `npm --prefix tests test -- store-setup.spec.js store-sync.spec.js`, then the full suite once.

Departure: `store-sync.spec.js` also signs in its second pages (`other`, `blocked`) as the owner, and `listMyBoards` uses one board the owner owns plus one owned by `USERS.editor` and shared with the owner (instead of two owned boards), so the list also covers boards shared with the user.

### - [x] Task 3: Sign-in screen, auth-gated routing, reload on auth change, board list and sign-out

**Files:** modify `public/app.js`, `public/index.html`, `public/style.css`, `tests/helpers.js` (drop `signInAs`'s manual reload fallback), `tests/board-helpers.js`, all UI spec files (`drag`, `drawers`, `editing`, `import`, `modal`, `offline`, `realtime`, `routing`, `sync`) to sign in; create `tests/auth-flow.spec.js`.

**Interfaces produced (`public/app.js`):**
- `init()` sets up listeners as today, shows `Loading...`, sets `window.appStarted = true` (unchanged timing, so the load-failure timer behaves as today), then subscribes `onUserChange`; the first callback calls `route()` (or shows the sign-in screen when `null`); any later callback calls `location.reload()`.
- `showScreen(name)` gains `signIn` (`#signInScreen`) and `noAccess` (`#noAccessScreen`, used in Task 5).
- `renderBoardList()` → fills `#boardList` from `store.listMyBoards(currentEmail())`, showing `boardDisplayName(board)` for each.

**Context:** spec Screens and flow (First load, Signed out, Start screen, Auth changes after load), Errors (popup errors, `listMyBoards` failure); R2.

**Behavior:**
- `#signInScreen`: `Sign in with Google` button calling `signIn()`. Errors: `auth/popup-closed-by-user` or `auth/cancelled-popup-request` → `Sign-in was cancelled`; `auth/popup-blocked` → `Allow pop-ups to sign in`; anything else → `Couldn't sign in: <message>`. The message shows in an element on the sign-in screen; the screen stays.
- First-load screen text: `Loading...` (a new `#authLoadingScreen` or reuse `#loadingScreen` with its text set; executor's call, but `Loading board...` must still be the text while a board loads).
- Start screen (signed in): the signed-in email, a `Sign out` button, `New board`, `Download old board` (unchanged), and `#boardList`: rows sorted by `createdAt` newest first (boards with `createdAt: null` last), each a link to `/b/<id>` showing the board name and, when `ownerEmail` is not the current user, the owner's email. Empty → `No boards yet`. A `permission-denied` query failure (for example an unverified email, per the spec's Inputs table) is treated as an empty list (`No boards yet`); any other failure → `Couldn't load your boards: <message>` in place of the list; `New board` still works.
- `New board` passes `currentEmail()` to `createBoard`.
- Toolbar menu: append the signed-in email (non-interactive) and a `Sign out` item (`#signOutBtn`) at the end.
- `Sign out` (start screen or menu) calls `signOut()`; the resulting `onUserChange(null)` reloads the page to the sign-in screen.
- `tests/helpers.js` `signInAs`: remove the manual reload fallback. Start the in-page `signInWithCustomToken` without awaiting its result (or catch and ignore an "Execution context was destroyed" rejection), because the app's reload can destroy the page context first; success is the navigation plus the signed-in screen. After `page.goto(path)`, wait for `#signInScreen` or a signed-in screen (`#startScreen`, `#app`, `#notFoundScreen`, `#noAccessScreen`) to be visible, which proves the app's first auth callback has run. If `currentEmail()` already equals `email` (same user; Firebase fires no auth change and the page does not reload), return once the signed-in screen is visible. Otherwise start `page.waitForNavigation` before `signInWithCustomToken`, await both, then wait for a signed-in screen.
- `tests/board-helpers.js` `openBoard(page, id, { as = USERS.owner } = {})`: if the page is not signed in as `as`, call `signInAs(page, as, '/b/' + id)`; otherwise `page.goto`. Then wait for `#app` as today.
- All existing UI tests that open `/` or a board first sign in (through `openBoard` or an explicit `signInAs`). `routing.spec.js` tests that check the load-failure timer, cache headers and redirects run signed out where the sign-in screen is enough (they test pre-auth behaviour); `legacy board download`, `start screen creates a board`, `new board offline` and the two Board-not-found tests sign in first.
- `offline.spec.js` `cache-only load stays loading`: sign the `blocked` page in before installing the Firestore route block.

**Tests (`tests/auth-flow.spec.js`):**
- `signed out sees the sign-in screen` (criterion 1): signed out, `/` and `/b/<existing id>` show `Sign in with Google`, and `#app` and `#startScreen` stay hidden. Fails if routing runs before auth state.
- `board list shows own and shared boards only` (criterion 2): Admin creates board A (owner), board B (owner `outsider`, members `[outsider, owner]`), board C (owner `outsider` only), with names; signed in as owner, the list contains A and B (B showing `outsider`'s email), not C, and A and B appear in `createdAt` order newest first relative to each other. Fails if the list query or owner display is wrong.
- `new board is owned by the creator` (criterion 3): click `New board`; `trackBoard` the id from the URL; `readBoard` shows `name` equal to `defaultBoardName(before)` or `defaultBoardName(after)`, where `before` and `after` are `new Date()` taken just before and just after the creation (so a minute boundary cannot fail it), `ownerEmail: owner`, `memberEmails: [owner]`. Fails if `createNewBoard` passes no email.
- `sign out returns to the sign-in screen` (criterion 12, first half): signed in on `/`, click `Sign out` → sign-in screen. Fails if sign-out does not reload or route.
- `signing out in another page reloads this one` (criteria 12 second half and 16): two pages in one context, both signed in (shared auth persistence); `signOut()` in page 2 → page 1 shows the sign-in screen. Fails if later auth changes do not reload.
- `sign-in error messages`: stub `signInWithPopup` failures by evaluating `window.app.showSignInError({ code: 'auth/popup-closed-by-user' })` etc. (expose a small `showSignInError(error)` method used by the sign-in handler); the three texts appear for the three cases. Fails if the code mapping changes. (A real popup cannot be automated; criterion 14 covers it manually.)
- Command: `npm --prefix tests test -- auth-flow.spec.js`, then the full suite once.

Departure: first-load text reuses `#loadingScreen` through a new `showLoading(text)` (`Loading...` before auth, `Loading board...` in `startBoard`); `#noAccessScreen` is an empty placeholder so `showScreen` can toggle it; Task 5 fills it.
Departure: `routing.spec.js` `non-canonical link redirects` also signs in first, because the redirect runs in `route()`, which now runs only after a signed-in auth state; `no load failure message when the app loads` waits for `Sign in with Google` instead of `New board`.
Departure: `auth-setup.spec.js` `auth.js maps users and reports sign-in changes` now reports the sign-out callback through `page.exposeFunction`, because the app's reload on sign-out destroys the `evaluate` context; it then checks `currentEmail()` is `null` on the reloaded sign-in screen.
Departure: `openBoard` always calls `signInAs(page, as, '/b/' + id)`, which navigates and skips signing in when the page is already signed in as `as`; the UI specs' `beforeEach` `page.goto('/')` lines stay (harmless signed out), so only `routing`, `offline`, `auth-setup` and the helpers changed among existing tests.
Departure: `new board is owned by the creator` passed before implementation, since Task 2 already passes `currentEmail()` to `createBoard`.
Departure: `store-sync.spec.js` `listMyBoards returns boards containing the email` first waits for `#boardList` to render, because the start screen's identical in-flight query otherwise shares an older snapshot with the test's query.
Departure: the board menu test also checks the menu's signed-in email and its `Sign out` item, inside `sign out returns to the sign-in screen`.

### - [x] Task 4: Security rules on `shoe-test`

**Files:** modify `firestore.rules`, `tests/rules.spec.js`.

**Interfaces:** none new; rules as in the spec's Security rules section (adjust constructs only if the compiler rejects them, keeping the behaviour).

**Context:** R4; spec Security rules, Rollout; Task 1's confirmed shoe-test-only deploy command.

**Behavior:**
- Write the spec's rules to `firestore.rules`. If the `list` rule `email() in resource.data.memberEmails` is rejected for the `array-contains` query, use `resource.data.memberEmails.hasAny([email()])` and record a Departure.
- Deploy to `shoe-test` only with the command confirmed in Task 1. Never `shoe-prod`.
- The 600-card tests (`createBoard writes all cards` signed in through the app's `store.createBoard`, and `import stopped partway banner`) exercise the card rule's `get()` across 500-operation batches. If a batch is rejected for exceeding the `get()` limit (spec Assumptions, third bullet), lower `BATCH_SIZE` in `store.js` until it passes and record a Departure.
- Remove `reading a board by its exact ID is allowed` from `rules.spec.js` (link-only access no longer exists); the malformed-ID tests stay, signed in as owner.

**Tests (`tests/rules.spec.js`, using `signedInClient`):**
- `editor cannot change membership or delete; can edit content` (criterion 7): board owned by owner with members `[owner, editor]`; as editor: `updateDoc` of `memberEmails` → `permission-denied`; of `ownerEmail` → denied; `deleteDoc` → denied; `updateDoc({ name: 'X' })` and `updateDoc({ 'properties.p_title.name': 'Y' })` succeed. Fails if the update rule lets members change protected fields or delete.
- `non-member is denied the board and its cards` (criterion 8, first part): as outsider: `getDoc` board, `getDocs` cards, `setDoc` a card → each `permission-denied`. Fails if card rules do not check membership.
- `unverified email is denied even when listed` (criterion 8, second part): board with members `[owner, unverified]`; as unverified: `getDoc` → denied. Fails if `signedIn()` ignores `email_verified`.
- `owner can change members but must stay a member`: as owner, set `memberEmails` to `[owner, editor]` → allowed; to `[editor]` → denied. Fails if the owner branch drops the stays-a-member check.
- `anyone signed in can claim an ownerless board only for themselves`: ownerless board; as outsider, `updateDoc({ ownerEmail: owner, memberEmails: [owner] })` → denied; `updateDoc({ ownerEmail: outsider, memberEmails: [outsider] })` → allowed. Fails if the claim branch accepts other emails.
- `missing board reads as missing`: as owner, `getDoc` of a fresh valid id resolves with `exists() === false`. Fails if `get` requires an existing document.
- `create requires the creator as owner and sole member`: as owner, `setDoc` with `ownerEmail: editor` → denied; with `ownerEmail: owner, memberEmails: [owner, editor]` → denied; correct shape → allowed.
- Command: `npm --prefix tests test -- rules.spec.js`, then the full suite once (it now runs entirely under the new rules).

Departure: the spec's rules compiled and deployed unchanged (no `hasAny` fallback); `BATCH_SIZE` stays 500, since `createBoard writes all cards` (600 cards) and `import stopped partway banner` pass under the card rule's `get()`.
Departure: `tests/store-setup.spec.js` `named database accepted by initializeFirestore` now signs in first; it created a board through the app's store while signed out, which the new rules deny.
Departure: `rules.spec.js`'s `codeOf` returns a string the test function resolves to (otherwise `'ok'`), so `missing board reads as missing` can report `exists()`; that test passed before the rules change too, since the interim rules allowed any well-formed `get`.

### - [x] Task 5: Opening a board: read first, claim, no access, missing, removed, deleted while open

**Files:** modify `public/app.js`, `public/index.html`, `public/style.css`; create `tests/access.spec.js`; modify `tests/routing.spec.js`, `tests/offline.spec.js` if needed.

**Interfaces produced (`public/app.js`):**
- `async startBoard()`: `getBoard` first, then one of: not found, no access, claim then subscribe, subscribe; retry loop for other failures.
- `#noAccessScreen` with `You don't have access to this board` and a `Back to your boards` button (`location.assign('/')`).

**Context:** spec Screens and flow (Board, Removed member, Board deleted while open), Errors.

**Behavior:**
- `startBoard` shows `Loading board...`, loads view settings, registers the window `online`/`offline` listeners once (guard against double registration across retries), then `getBoard`:
    - `exists: false` → not-found screen.
    - Error with `code === 'permission-denied'` → no-access screen.
    - Any other error → stay on `Loading board...`, `setOnline(false)` (offline banner), and retry `startBoard`'s read on the next window `online` event or after 5 s, whichever comes first (one pending retry at a time).
    - Ownerless (`!('ownerEmail' in data)`) → `claimBoard(id, currentEmail())`; success → subscribe and show banner `You now own this board` (5 s); `permission-denied` → no-access screen; other error → `Couldn't open the board: <message>` (in the loading screen's text area or the banner; executor's call, but the text is exact).
    - Member → subscribe as today.
- `applyRemoteBoard(board)`: if `board` is `null` → not-found screen and set `this.boardMissing = true`; if `board.memberEmails` does not include `currentEmail()` → no-access screen and unsubscribe.
- `handleListenerError(error)`: if `this.boardMissing` → ignore; if `error.code === 'permission-denied'` (from either listener) → unsubscribe both listeners and call `getBoard`: `exists: false` → not-found screen (set `this.boardMissing`); a `permission-denied` read → no-access screen; any other read error → the existing listener-error banner. Otherwise (non-permission listener error) the existing listener-error banner.

**Tests (`tests/access.spec.js`):**
- `non-member sees no access` (criterion 6): board owned by owner; signed in as outsider, open its link → `You don't have access to this board`; `Back to your boards` goes to `/`. Fails if a permission-denied read routes elsewhere.
- `opening an ownerless board claims it` (criterion 9): `createTestBoard({ owner: null })`; signed in as owner, open → `You now own this board`, board visible; `readBoard` shows `ownerEmail: owner`, `memberEmails: [owner]` and no `name` field; then outsider opens it → no-access screen. Fails if claim does not run before subscribing, the claim fields are wrong, or the claim writes a name.
- `removed member is shown no access` (criterion 5, open-board half): members `[owner, editor]`; editor has it open; Admin sets `memberEmails: [owner]` → editor sees no-access. Fails if `applyRemoteBoard` ignores membership or the permission error is treated as a generic listener error.
- `board deleted while open shows Board not found` (criterion 15): editor has a board open; Admin deletes cards and board → editor sees `Board not found` (never the no-access screen, asserted after 3 s). The cards listener's `permission-denied` may arrive before the board's null snapshot; the re-read in `handleListenerError` makes the outcome the same either way. Fails if a listener permission error routes to no-access without re-reading the board.
- `missing board shows Board not found`: signed in, fresh valid id → `Board not found`. Fails if `getBoard`'s missing case is treated as no access.
- `unreachable server keeps loading and retries`: signed in, block `https://firestore.googleapis.com/**`, open a board → `Loading board...` and the offline banner, no not-found/no-access screen; unblock and dispatch `online` → board appears. Fails if a non-permission error routes to a terminal screen or never retries.
- Existing `routing.spec.js` Board-not-found tests (including `a board deleted while open shows Board not found`, which now relies on the same re-read) and `offline.spec.js` `cache-only load stays loading` must still pass (signed in).
- Command: `npm --prefix tests test -- access.spec.js routing.spec.js offline.spec.js`, then the full suite once.

Departure: `public/style.css` is unchanged; `#noAccessScreen` reuses the not-found screen's `screen`, `screen-text` and `btn btn-primary` classes. `routing.spec.js` and `offline.spec.js` needed no change.
Departure: `tests/helpers.js` gains Admin helpers `updateBoardDoc(page, id, fields)` and `deleteBoardTree(page, id)` (cards, then the board, via `recursiveDelete`) for `removed member is shown no access` and `board deleted while open shows Board not found`.
Departure: `Couldn't open the board: <message>` shows in the loading screen's text; a retry calls `startBoard()` again, which also re-shows `Loading board...` and reloads view settings; when `handleListenerError`'s re-read finds the board still readable, it shows the existing listener-error banner.
Departure: `board deleted while open shows Board not found`, `missing board shows Board not found` and `unreachable server keeps loading and retries` passed before implementation, because the old subscribe-only path already gave those outcomes; the other three failed as intended.

### - [x] Task 6: Board name in the toolbar, owner-only Delete board

**Files:** create `public/sharing.js` (method group with name editing here; Share drawer added in Task 7); modify `public/app.js` (attach the method group; hide `#deleteBoardBtn` for non-owners), `public/index.html`, `public/style.css`; create `tests/sharing.spec.js` (name tests here; sharing tests in Task 7).

**Interfaces produced (`public/sharing.js`, imitating `public/card-modal.js`'s method-group pattern):**
- `renderBoardName()`: shows `boardDisplayName(this.board)` in `#boardName` (text content); `this.board.createdAt` is the `Date` that `subscribe` passes (Task 2).
- `startBoardNameEdit()` / `finishBoardNameEdit(save)`: click the name to edit in an input; Enter or blur saves via `this.write(() => store.updateBoard(this.boardId, { name }))` when the trimmed value is non-empty and changed; Escape cancels; empty reverts.
- `refreshOwnerControls()`: `#deleteBoardBtn` hidden unless `this.board.ownerEmail === currentEmail()`.

**Context:** spec Screens and flow (Toolbar), Inputs table (Board name).

**Behavior:** `applyRemoteBoard` calls `renderBoardName()` and `refreshOwnerControls()` after storing `this.board`. A remote rename updates the toolbar unless the name is being edited.

**Tests (`tests/sharing.spec.js`):**
- `board name edit persists and shows in the list` (criterion 10): edit to `Roadmap Q1`, press Enter; `readBoard` name is `Roadmap Q1`; on `/` the list row shows `Roadmap Q1`. Fails if the edit does not write or the list does not read `name`.
- `empty board name reverts`: clear and blur → name unchanged in `readBoard` and the toolbar. Fails if empty names are written.
- `only the owner sees Delete board`: owner sees `#deleteBoardBtn` in the menu; editor (member) does not. Fails if the control ignores ownership. (Visibility of a control, not a CSS value.)
- Command: `npm --prefix tests test -- sharing.spec.js`, then the full suite once.

Additional Task 6 test: `unnamed board shows a date-based fallback name`: `createTestBoard(page, { name: null, createdAt: new Date(2026, 11, 8, 17, 32) })`; the toolbar and the board list show `Untitled - 2026-12-08 17:32`. Fails if `boardDisplayName` is not used.

Departure: `sharing.js` also has `setupBoardNameListeners()`, called from `setupEventListeners`; the name is a `#boardName` button with a hidden `#boardNameInput` beside it. Saving sets `this.board.name` locally before the write so the toolbar does not flash the old name; editing is refused while offline (`canWrite`).
Departure: added test `escape cancels a board name edit`, for the Escape behavior the plan lists without a test.

### - [x] Task 7: Share drawer: members, invite, remove

**Files:** modify `public/sharing.js`, `public/app.js` (register `#shareDrawer` in `setupDrawers` with its close button; `Share...` menu item `#shareBtn`), `public/index.html`, `public/style.css`, `tests/sharing.spec.js`.

**Interfaces produced (`public/sharing.js`):**
- `openShareDrawer()`, `renderShareDrawer()`: title `Share`; one row per `memberEmails` entry, the owner's marked `Owner`; for the owner only, `#inviteEmail` input, `Invite` button (`#inviteBtn`), and a remove button per editor row.
- `invite(rawEmail)`: trim and lowercase; invalid (not exactly one `@` with characters on both sides) → `Enter a valid email address` shown in the drawer, nothing written; already a member → nothing written; otherwise `this.write(() => store.updateBoard(this.boardId, { memberEmails: [...memberEmails, email] }))`.
- `removeMember(email)`: owner only, never the owner's own email; writes the filtered array.
- `renderShareDrawer()` reruns from `applyRemoteBoard` while the drawer is open.

**Context:** spec Screens and flow (Share drawer), Inputs table (Invite email), Constraints (email validity).

**Behavior:** Editors see the member list with no input, Invite or remove controls. The drawer obeys the existing offline control-disabling (`.drawer` controls).

**Tests (`tests/sharing.spec.js`):**
- `invite gives access` (criterion 4): owner invites `editor` via the drawer; `readBoard.memberEmails` contains it; editor (`signInAs` in a second context) sees the board in the list, opens it and edits a card title (stored). Fails if invite does not write or the editor is denied.
- `remove takes access away` (criterion 5, list half): owner removes `editor`; `readBoard.memberEmails` lacks it; editor's start screen no longer lists the board. Fails if remove does not write.
- `invalid and duplicate invites write nothing` (criterion 11): `bob`, `a@`, `@b`, `a@b@c` each show `Enter a valid email address` and leave `memberEmails` unchanged; inviting `  Shoe-Test-Editor@Example.com ` when already a member leaves it unchanged (no duplicate, lowercased match). Fails if validation or lowercasing is skipped.
- `editors see the member list read-only`: as editor, the drawer lists both members with `Owner` on the owner, and `#inviteEmail` and remove buttons are absent. Fails if owner-only controls render for editors.
- Command: `npm --prefix tests test -- sharing.spec.js`, then the full suite once.

Departure: `sharing.js` also has `setupShareListeners()`; Enter in `#inviteEmail` invites too. A valid invite clears the input, including when the email is already a member. Remove buttons use `btn-icon share-remove` (not `close-btn`, which `refreshAvailability` leaves enabled offline), and `renderShareDrawer` calls `refreshAvailability()` so newly rendered controls are disabled while offline. `Share...` is the first menu item, above `Copy link`.

## After the last task

- Criterion 14 (manual, Eliot): real Google popup sign-in on `http://localhost:8888`, then on the deployed site after release.
- Release (finish-branch, with Eliot's approval, per the spec's Rollout): `firebase deploy --only hosting`, then immediately the rules to `shoe-prod` only.
