# Spec: Private boards with Google sign-in

Date: 2026-12-08. Issue: https://github.com/slowernet/shoe/issues/5. Brainstorm tracker: `.dietpowers/trackers/2026-12-08-google-sign-in-brainstorm.md`.

## Goal

Make boards private. People sign in with Google (Firebase Authentication); a board is visible and editable only to its owner and the Google accounts the owner invites by email. A board's link alone no longer grants access. Settled in the brainstorm: roles are **owner and editors**; people are added by **invite by email**; boards created before this change are **claimed on open**; signed-in people see a **board list**; boards have a **name**; tests sign in with **service-account tokens**; access is stored as an **email list** on each board.

## Constraints

- Firebase JS SDK **13.4.0** from gstatic, ES modules, no build step: `https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js`, `.../firebase-firestore.js`, `.../firebase-auth.js`.
- Sign-in uses `signInWithPopup(auth, new GoogleAuthProvider())`. No redirect flow; `authDomain` stays `shoe-slowernet.firebaseapp.com`.
- Emails are compared lowercased everywhere (client writes and rules).
- Board document fields added: `name` (string), `ownerEmail` (lowercased string), `memberEmails` (array of lowercased strings, always containing `ownerEmail`). Default name: `Untitled - YYYY-MM-DD HH:MM`, from the board's creation time in the creator's local timezone, 24-hour, zero-padded (for example `Untitled - 2026-12-08 17:32`). A board without a stored `name` displays that text computed from its `createdAt`, or `Untitled` if it has no `createdAt`.
- Roles: owner (everything, including invite, remove, delete board) and editors (everything except changing `ownerEmail` or `memberEmails`, and deleting the board). Ownership transfer is out of scope.
- An email is valid if, after trimming, it has no whitespace and exactly one `@`, with at least one character before it and a domain containing a dot after it (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`). See the Changed 2026-12-10 note under the Share drawer.
- Tests: `firebase-admin` as a dev dependency in `tests/package.json`; the service-account key lives at `.secrets/service-account.json` (gitignored, mode 600, never committed, never deployed: Hosting serves only `public/`); tests use `GOOGLE_APPLICATION_CREDENTIALS` if it is set, otherwise that path.
- UI text, exact:
    - Sign-in button: `Sign in with Google`
    - Sign-in errors: `Sign-in was cancelled` (popup closed), `Allow pop-ups to sign in` (popup blocked), `Couldn't sign in: <message>` (other)
    - Claim prompt: `Claim this board? Only you will have access until you invite others.`
    - Claim banner: `You now own this board`
    - No access: `You don't have access to this board`, button `Back to your boards`
    - Missing board: `Board not found`, with `New board` and a `Back to your boards` button
    - Menu items: `Share board...`, `Your boards`, `Sign out` (see the Changed 2026-12-10 note under Screens and flow)
    - Sharing drawer: title `Share`, button `Invite`, owner marker `Owner`, invalid email message `Enter a valid email address`
    - Board list empty state: `No boards yet`
- Code follows `CLAUDE.md` (no semicolons, `el()`/`qs()`, no user text in `innerHTML`, 4-space indentation).

> **Changed 2026-12-08:** (1) default board name uses the creation date (from `Untitled board` to `Board from <date>`, then changed again the same day to `Untitled - YYYY-MM-DD HH:MM` at Eliot's request: "use 'Untitled - YYYY-MM-DD HH:MM'"), with a display fallback for unnamed boards; (2) `claimBoard` sets only `ownerEmail` and `memberEmails` (from also writing a default name when missing); (3) the test key lives at `.secrets/service-account.json` in the repo, gitignored (from a file outside the repo named only by `GOOGLE_APPLICATION_CREDENTIALS`). Why: Eliot asked for date-based default names and moved the key into an ignored repo folder; a two-argument `claimBoard` could not know whether a name was missing without an extra read. Approved by Eliot (\"Default name should use board creation date\", \"display fallback\", \"move to an ignored area in the repo\").

## Design

### Modules

| File | Change |
|---|---|
| `public/auth.js` (new) | The only code that talks to Firebase Auth. Exports `auth` (the Auth instance, used by test helpers), `signIn()` → Promise (popup sign-in), `signOut()` → Promise, `onUserChange(callback)` → unsubscribe (callback receives `{ email, name, photoURL }` with `email` lowercased, or `null`), `currentEmail()` → lowercased email or `null`. Uses the app exported by `store.js`. |
| `public/store.js` | Exports `app`. `createBoard(properties, cards, ownerEmail)` writes `name: 'Untitled - <now>'` (see Constraints), `ownerEmail`, `memberEmails: [ownerEmail]`. New `listMyBoards(email)` → Promise of `[{ id, name, ownerEmail, createdAt }]` from `where('memberEmails', 'array-contains', email)`. New `claimBoard(boardId, email)` → `updateDoc` setting `ownerEmail: email` and `memberEmails: [email]` only; unnamed boards rely on the display fallback. `subscribe`'s `onBoard` passes the whole board document data (`{ name, ownerEmail, memberEmails, properties }`) instead of only `properties`, and its change check compares the JSON of `name`, `ownerEmail`, `memberEmails` and `properties` together (so renames and membership changes reach open boards). New `getBoard(boardId)` → Promise of `{ exists, data }` (one read, used before subscribing). The `setBoard` batch op becomes an update of `properties` only (`batch.update(boardRef, { properties })`), so imports keep `name`, `ownerEmail` and `memberEmails`; owners and editors can import. |
| `public/sharing.js` (new method group) | Sharing drawer and board-name editing, attached to `KanbanApp` like the other method groups. |
| `public/app.js` | Waits for the first `onUserChange` before routing; shows the sign-in screen when signed out; start screen lists boards; claims ownerless boards on open; handles the no-access screen; menu gains Share and Sign out; hides Delete board for non-owners. |
| `public/index.html`, `public/style.css` | Sign-in screen, board list, no-access screen, toolbar board name, Share drawer, menu items. |
| `firestore.rules` | See Security rules. |
| `tests/` | `firebase-admin` dev dependency; helpers rewritten as described under Testing; existing tests sign in; new tests (see Success criteria). |

> **Changed 2026-12-08:** default name, `claimBoard` and test key location; see the note under Constraints.

### Data model

- `boards/{boardId}`: `{ version, createdAt, name, ownerEmail, memberEmails, properties }`. Cards unchanged at `boards/{boardId}/cards/{cardId}`.
- Ownerless board: a board document without `ownerEmail` (created before this change).

### Security rules

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function validId(boardId) { return boardId.matches('^[a-z0-9]{5}(-[a-z0-9]{5}){3}$'); }
    function email() { return request.auth.token.email.lower(); }
    function signedIn() { return request.auth != null && request.auth.token.email_verified == true; }
    function isMember(board) { return signedIn() && email() in board.memberEmails; }
    function isOwner(board) { return signedIn() && board.ownerEmail == email(); }
    function ownerless(board) { return !('ownerEmail' in board); }
    function unchanged(fields) { return !request.resource.data.diff(resource.data).affectedKeys().hasAny(fields); }

    match /boards/{boardId} {
      allow get: if validId(boardId) && signedIn() && (resource == null || ownerless(resource.data) || isMember(resource.data));
      allow list: if signedIn() && email() in resource.data.memberEmails;
      allow create: if validId(boardId) && signedIn()
        && request.resource.data.ownerEmail == email()
        && request.resource.data.memberEmails == [email()];
      allow update: if validId(boardId) && (
        (isOwner(resource.data) && unchanged(['ownerEmail']) && resource.data.ownerEmail in request.resource.data.memberEmails)
        || (isMember(resource.data) && unchanged(['ownerEmail', 'memberEmails']))
        || (signedIn() && ownerless(resource.data)
            && request.resource.data.ownerEmail == email()
            && request.resource.data.memberEmails == [email()]));
      allow delete: if validId(boardId) && isOwner(resource.data);

      match /cards/{cardId} {
        allow read, write: if validId(boardId) && isMember(get(/databases/$(database)/documents/boards/$(boardId)).data);
      }
    }
  }
}
```

The exact rule text may be adjusted in the plan if the rules compiler rejects a construct, provided the behaviour above and the Success criteria hold.

### Screens and flow

- **First load:** show `Loading...` until the first `onUserChange` result, then route.
- **Signed out (any URL):** sign-in screen with `Sign in with Google`. After sign-in the requested URL loads (start screen or board).
- **Start screen (signed in, `/`):** the signed-in email, `Sign out`, `New board`, and the list from `listMyBoards`, sorted by `createdAt` newest first (client-side), each row showing the board name and, when not owned by the user, the owner's email; clicking a row opens `/b/<id>`. Empty list shows `No boards yet`. `Download old board` behaviour unchanged.
- **Board (`/b/<id>`, signed in):** first read the board document with `getBoard`, before subscribing to anything. Missing → `Board not found`. Permission denied on that read → `You don't have access to this board` with `Back to your boards`. A network failure (`unavailable` or `deadline-exceeded`) → stay on `Loading board...`, show the offline banner, and retry `getBoard` on the window `online` event or after 5 seconds, whichever comes first. Any other `getBoard` failure → `Couldn't open the board: <message>`, no retry. Ownerless → ask `Claim this board? Only you will have access until you invite others.` (browser `confirm`); declining goes to `/` and writes nothing; accepting calls `claimBoard`; on success subscribe and show the banner `You now own this board`; if the claim fails with permission-denied (someone else claimed first) → the no-access screen; any other claim failure → `Couldn't open the board: <message>`. Member → subscribe to the board and its cards as today.
- **Toolbar:** the board name, edited inline (click to edit, Enter or blur saves via `updateBoard({ name })`, Escape cancels; empty name reverts to the previous name). Menu, in groups: `Property visibility...`, `Add a property...`; `Share board...`, `Copy link`; export and import; `Delete all cards...`, `Delete board...` (only for the owner); then "Signed in as" with the email, `Your boards` (goes to `/`), `Dark mode` or `Light mode` (the theme it switches to) and `Sign out`.

> **Changed 2026-12-10:** added a `Your boards` menu item above `Sign out`, and a `Back to your boards` button on the `Board not found` screen (from no way back to the board list except the browser). Why: an open board had no route to the start screen. Approved by Eliot ("Menu item, right above sign out"). Same day, at Eliot's request: menu regrouped as listed above, `Share...` renamed `Share board...`, and the theme entry labelled by the theme it switches to.
- **Share drawer (right):** title `Share`; member list with the owner marked `Owner`. Owner sees an email input and `Invite`, and a remove button per editor. Editors see the list without controls. Invite trims and lowercases; invalid → `Enter a valid email address`; an existing member → no change. Invite writes `updateBoard({ memberEmails: arrayUnion(email) })` and remove writes `arrayRemove(email)`, so a stale member list in one tab cannot undo a change made in another.

> **Changed 2026-12-10:** after the PR #8 review, at Eliot's request ("Fix all recommended"): (1) invite and remove use `arrayUnion`/`arrayRemove` (from the full new array, which lost concurrent changes); (2) opening an ownerless board asks for confirmation before claiming (from claiming at once); (3) a valid email has no whitespace and a dot after the `@` (from any text with one `@`); (4) only `unavailable` and `deadline-exceeded` board reads retry; other failures show `Couldn't open the board: <message>` (from retrying any failure); (5) signing out stops the board listeners first. Why: the review found lost invites across tabs, accidental lock-outs of legacy boards, junk invite addresses and endless retries on non-network errors.
- **Removed member:** when a board snapshot no longer includes the current user, or the board listener returns permission denied, the board shows the no-access screen.
- **Board deleted while open:** a board snapshot saying the board does not exist shows `Board not found` and takes precedence: once the board is known to be missing, permission errors from the cards listener are ignored.
- **Auth changes after load:** the first `onUserChange` result drives routing. Any later change (sign-in, sign-out, a different account, including from another tab) calls `location.reload()`, so no board state survives from one user to the next.

### Errors

- Popup closed: `Sign-in was cancelled`. Popup blocked: `Allow pop-ups to sign in`. Other sign-in error: `Couldn't sign in: <message>`. All stay on the sign-in screen.
- Permission denied when opening a board: no-access screen. Permission denied on a write: the existing write-error banner.
- Signed out elsewhere: `onUserChange` fires and the page reloads to the sign-in screen (see Auth changes after load).
- `listMyBoards` failure: `permission-denied` (for example an unverified email, or the old rules during release) shows the empty list `No boards yet`; any other failure shows `Couldn't load your boards: <message>`. The `New board` button stays available.

### Rollout

> **Changed 2026-12-08:** a `permission-denied` board-list query shows the empty list rather than an error (Errors and this section aligned with the Inputs table). Why: plan review found the Errors section, Inputs table and Rollout disagreed. Approved by Eliot (\"take recommended\").

`firebase.json` applies `firestore.rules` to both `shoe-test` and `shoe-prod`, and the new rules lock out the current (unauthenticated) client.
- During development, deploy rules to `shoe-test` only (`firebase deploy --only firestore:shoe-test`, or the equivalent target syntax the plan confirms); never deploy them to `shoe-prod` before the new client is live.
- At release: deploy Hosting first (new client), then the rules to `shoe-prod`. Between the two steps the new client runs against the old open rules: boards still open by link, but the start-screen board list shows `No boards yet` because the old rules allow no `list` (the query is denied). Run the two deploys back to back to keep that window short.

### Setup steps for the owner (Eliot)

1. Enable the Google sign-in provider: https://console.firebase.google.com/project/shoe-slowernet/authentication/providers (Add new provider → Google → Enable, choose a support email, Save).
2. Allow the Auth APIs on the browser key: https://console.cloud.google.com/apis/credentials?project=shoe-slowernet → "Browser key (auto created by Firebase)" → API restrictions: add **Identity Toolkit API** and **Token Service API** (keep Cloud Firestore API) → Save.
3. Create a service-account key for tests: https://console.firebase.google.com/project/shoe-slowernet/settings/serviceaccounts/adminsdk → Generate new private key. Store it as `.secrets/service-account.json` in the repo (gitignored; done 2026-12-08). Tests find it there; `GOOGLE_APPLICATION_CREDENTIALS` overrides the path if set.

Console labels are described from memory and may differ slightly.

### Testing

- **Admin helpers (Node, bypass rules):** `tests/helpers.js` initializes `firebase-admin` with the key from `GOOGLE_APPLICATION_CREDENTIALS` or `.secrets/service-account.json` and uses its Firestore for database `shoe-test` (`getFirestore(adminApp, 'shoe-test')`). `createTestBoard({ properties, cards, owner, members })` writes the board with `name`, `ownerEmail: owner` and `memberEmails: members ?? [owner]`; `owner: null` writes an ownerless board (no `ownerEmail`, no `memberEmails`). `readBoard`, `readCards`, `readRawCards`, `deleteBoardDoc` and `cleanupBoards` read and delete through the Admin SDK. Cleanup behaviour (one board at a time, untracked only after success) is unchanged.
- **Signing in a page:** `signInAs(page, email)` gets or creates the Auth user in Node (`getUserByEmail`, else `createUser({ uid, email, emailVerified: true })` with a deterministic uid derived from the email, treating `auth/uid-already-exists` and `auth/email-already-exists` as success), mints `createCustomToken(uid)`, then in the page imports `auth` from `/auth.js` and calls `signInWithCustomToken(auth, token)`. Because any auth change after load reloads the page, the helper does not wait in the old page context: it waits for the resulting navigation, then for the signed-in screen (the start screen, or the board the URL names).
- **Rules tests:** use an in-page client app signed in with `signInWithCustomToken` on that app's own Auth instance, so its requests carry the test user's token.
- **Existing rules tests:** `tests/rules.spec.js` tests that rely on link-only access ("reading a board by its exact ID is allowed") are replaced by criteria 7 and 8; its other tests switch to the signed-in in-page client.
- **Test users:** fixed emails per role, reused across runs and never deleted: `shoe-test-owner@example.com`, `shoe-test-editor@example.com`, `shoe-test-outsider@example.com`, and `shoe-test-unverified@example.com` (created with `emailVerified: false`). Parallel workers share them; tests that assert on the board list check only their own board IDs (present or absent), never the exact list.

## Inputs and failure behavior

| Input | Allowed values | When invalid or failing |
|---|---|---|
| Invite email | trimmed, lowercased, one `@` with characters on both sides | `Enter a valid email address`; nothing written |
| Board name | any non-empty string after trim | empty reverts to the previous name |
| Signed-in token | Google account with verified email | unverified email: rules deny all board access; the start screen list is empty and boards show no-access |
| Board document | member / ownerless / not member / missing | board / claim then board / no-access screen / `Board not found` |
| Test key (`GOOGLE_APPLICATION_CREDENTIALS`, else `.secrets/service-account.json`) | path to a service-account JSON | tests that need sign-in fail at setup with a message naming both locations |

## Success criteria

> **Changed 2026-12-08:** criterion 3's default name; see the note under Constraints.

Each is a Playwright test against the Hosting emulator and `shoe-test`, using `signInAs`, unless noted.

1. Signed out, `/` and `/b/<id>` show `Sign in with Google` and no board content.
2. After `signInAs(page, owner)`, the start screen lists the test's boards owned by or shared with `owner`, newest first among them, and does not list the test's board created for `outsider` only (assertions check only the test's own board IDs).
3. `New board` creates a board with `name: 'Untitled - <now>'`, `ownerEmail: a`, `memberEmails: [a]`.
4. The owner invites `b`; after `signInAs(page2, b)`, `b` sees the board in the list and can open and edit a card.
5. The owner removes `b`; `b`'s open board switches to `You don't have access to this board`, and `b`'s list no longer shows it.
6. A signed-in non-member opening a board's link sees `You don't have access to this board`.
7. Rules (test client signed in as editor `b`): updating `memberEmails` or `ownerEmail`, and deleting the board, are rejected with `permission-denied`; updating `name` or a property succeeds.
8. Rules: a non-member's `getDoc` on the board, `getDocs` on its cards, and writes to its cards are rejected; a user with `email_verified: false` is rejected for a board listing their email.
9. Opening an ownerless board (created with `createTestBoard({ owner: null })`) as `owner` stores `ownerEmail: owner`, `memberEmails: [owner]` and shows `You now own this board`; a second user opening it afterwards sees `You don't have access to this board`.
10. Editing the board name in the toolbar persists (`readBoard` shows it) and shows in the start-screen list.
11. Invite with an invalid email shows `Enter a valid email address` and writes nothing; inviting an existing member writes nothing.
12. `Sign out` returns to the sign-in screen; signing out in another page of the same context does the same.
13. All existing behaviour tests still pass when run signed in, including import (which now keeps `name`, `ownerEmail` and `memberEmails`).
15. Deleting a board while a second signed-in editor has it open shows `Board not found` to the editor.
16. Signing out in one page of a context reloads another page of the same context to the sign-in screen.
14. (Manual, by Eliot after setup) Real Google popup sign-in works on `localhost:8888` and on the deployed site.

## Assumptions

- Test users live in the real `shoe-slowernet` Auth project (fixed `@example.com` addresses), reused and never deleted.
- **Unverified (research gap):** an ID token from `signInWithCustomToken` for a user created with `createUser({ email, emailVerified: true })` carries `email` and `email_verified`. The first plan task checks this; if false, the plan uses custom claims or reports back.
- **Unverified:** the browser key needs Identity Toolkit API and Token Service API; the docs list them as the Auth APIs but do not state it for restricted keys.
- Card rules' `get()` of the parent board is cached within a request, so a 500-operation card batch stays within the 20-call limit. **Unverified**; if batches hit the limit, card batch size drops.
- Google accounts' emails are verified (`email_verified: true`).
- Existing boards are few; claim-on-open is acceptable for them.

## References

- Firebase JS SDK 13.4.0 release notes (no Auth breaking changes in 13.x; Trusted Types policy `firebase-js-sdk-policy`): https://firebase.google.com/support/release-notes/js
- CDN ES module setup: https://firebase.google.com/docs/web/alt-setup
- Google sign-in on the web, `signInWithPopup`, enabling the provider: https://firebase.google.com/docs/auth/web/google-signin
- Redirect best practices (redirect breaks under third-party storage blocking; popup is an option): https://firebase.google.com/docs/auth/web/redirect-best-practices
- Auth APIs (Identity Toolkit, Token Service): https://firebase.google.com/docs/projects/api-keys
- Role-based access pattern, subcollection rules with `get()`: https://firebase.google.com/docs/firestore/solutions/role-based-access
- Field-change restrictions (`diff().affectedKeys()`): https://firebase.google.com/docs/firestore/security/rules-fields
- `request.auth.token.email`, `email_verified`: https://firebase.google.com/docs/rules/rules-and-auth
- `get()` limits (10 per request, 20 for batches) and billing: https://firebase.google.com/docs/firestore/security/rules-conditions
- Rules are not filters; queries must match rules: https://firebase.google.com/docs/firestore/security/rules-query
- Custom tokens via the Admin SDK: https://firebase.google.com/docs/auth/admin/create-custom-tokens
- Auth emulator tokens are rejected by production services: https://firebase.google.com/docs/emulator-suite/connect_auth
- Existing code: `public/store.js` (`createBoard`, `subscribe`, `commitBatch`), `public/app.js` (`route`, `showScreen`, `applyRemoteBoard`, menu listeners), `public/board.js`, drawers in `public/index.html`, `firestore.rules`, `tests/helpers.js`.

## Out of scope

- Ownership transfer; leaving a board as an editor; viewer (read-only) role.
- Request-access flow; email notifications for invites.
- App Check and other abuse controls (noted on #5).
- Migrating board IDs or links; boards keep their URLs.
- Sign-in methods other than Google.
