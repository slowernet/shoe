# Shoe

A small Kanban board for planning, in plain HTML, CSS and JavaScript. Cards have user-defined properties (text, number, select, multi-select, date, checkbox) and are grouped into columns by one of them. Boards live in Firestore and are private to the people the owner invites, who can edit the same board at once and see each other's changes live.

## Using it

- Sign in with Google. The start screen lists your boards, newest first, with the owner shown for boards shared with you.
- Click **New board**. You own it, and it gets a link like `/b/k3x9q-2m7p0-a8w5r-1t6zc` and a default name like `Untitled - 2026-12-08 17:32`. Click the name in the toolbar to rename it.
- Share a board from the toolbar menu with **Share board...**: the owner invites people by email address and can remove them. Invited people can edit everything except who has access; only the owner can delete the board.
- Anyone without access who opens a board's link sees "You don't have access to this board". A board created before sign-in existed (it has no owner) belongs to the first person who opens it.
- Group the board by any select, multi-select, number or checkbox property. Grouping, hidden properties and dark mode are per person and stay in your browser.
- Export a board to JSON, or import one, from the toolbar menu.
- Editing pauses while you are offline and resumes when the connection returns.

## Setting up your own Firebase project

The repository is configured for the maintainer's project. To run your own copy:

1. Install the [Firebase CLI](https://firebase.google.com/docs/cli) and run `firebase login`.
2. Create a project in the [Firebase console](https://console.firebase.google.com/) (or `firebase projects:create <project-id>`).
3. Upgrade the project to the Blaze plan. The app uses two Firestore databases, one for development and tests and one for the live site, and the free Spark plan allows only one. Blaze still includes the free usage quota; consider setting a budget alert in Google Cloud billing.
4. Enable the Cloud Firestore API for the project (the console does this when you first open Firestore, or visit `https://console.developers.google.com/apis/api/firestore.googleapis.com/overview?project=<project-id>`).
5. Create the two databases, with these exact names, in a location of your choice (the location cannot be changed later):
    ```
    firebase firestore:databases:create shoe-test --location nam5 -P <project-id>
    firebase firestore:databases:create shoe-prod --location nam5 -P <project-id>
    ```
6. Register a web app and print its config:
    ```
    firebase apps:create web shoe -P <project-id>
    firebase apps:sdkconfig web -P <project-id>
    ```
    Copy the printed `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId` and `appId` into `public/firebase-config.js`. This config is public by design; access is controlled by `firestore.rules`.
7. Point the repository at your project: set `"default": "<project-id>"` in `.firebaserc`. The local server and the tests use that project.
8. Enable Google sign-in: in the Firebase console, open Authentication → Sign-in method, add the Google provider and enable it. Add your site's domain under Authentication → Settings → Authorized domains if it is not a default Firebase domain.
9. If your browser API key has API restrictions, allow **Identity Toolkit API** and **Token Service API** on it in [Google Cloud credentials](https://console.cloud.google.com/apis/credentials), alongside Cloud Firestore API.
10. For the tests, generate a service-account key (Firebase console → Project settings → Service accounts → Generate new private key) and save it as `.secrets/service-account.json`. The folder is gitignored; never commit or deploy the key.
11. Deploy the security rules to both databases: `firebase deploy --only firestore`.

## Running locally

```
firebase emulators:start --only hosting
```

The app runs at `http://localhost:8888` and uses the `shoe-test` database. The deployed site uses `shoe-prod`.

## Tests

Playwright tests run against the local server and the real `shoe-test` database of the project in `.firebaserc` and `public/firebase-config.js`. They sign in as fixed `@example.com` test users with custom tokens from the Firebase Admin SDK, create boards and delete them afterwards. They read the service-account key from `.secrets/service-account.json`, or from `GOOGLE_APPLICATION_CREDENTIALS` if it is set.

```
npm --prefix tests install
npm --prefix tests test
```

## Deploying

```
firebase deploy --only firestore   # security rules, to both databases
firebase deploy                    # site and rules
```

## Layout

| Path | Contents |
|---|---|
| `public/` | Everything the site serves: `index.html`, `style.css`, `app.js` and its modules, `store.js` (the only code that talks to Firestore), `auth.js` (the only code that talks to Firebase Auth), `sharing.js` (board name and Share drawer), `icons.js`, `firebase-config.js` |
| `firestore.rules` | Access by verified, lowercased email: members read and edit; only the owner changes members or deletes |
| `firebase.json`, `.firebaserc` | Hosting (with the `/b/**` rewrite) and rules config |
| `tests/` | Playwright specs, helpers and `fixtures/roadmap.json` (32 sample roadmap cards) |
| `docs/` | Specs and plans |

There is no build step. The Firebase JS SDK (13.4.0) and SortableJS load from CDNs.
