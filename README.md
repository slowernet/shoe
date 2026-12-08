# Shoe

A small Kanban board for planning, in plain HTML, CSS and JavaScript. Cards have user-defined properties (text, number, select, multi-select, date, checkbox) and are grouped into columns by one of them. Boards live in Firestore and are shared by link, so a small team can edit the same board at once and see each other's changes live.

## Using it

- Open the site and click **New board**. The board gets a link like `/b/k3x9q-2m7p0-a8w5r-1t6zc`; anyone with the link can view and edit it. There are no accounts.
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
7. Point the CLI at your project: `firebase use <project-id>` (this updates `.firebaserc`), and change `--project shoe-slowernet` to `--project <project-id>` in `tests/playwright.config.js`.
8. Deploy the security rules to both databases: `firebase deploy --only firestore`.

## Running locally

```
firebase emulators:start --only hosting
```

The app runs at `http://localhost:8888` and uses the `shoe-test` database. The deployed site uses `shoe-prod`.

## Tests

Playwright tests run against the local server and the real `shoe-test` database of the project in `.firebaserc` and `public/firebase-config.js`. They create boards and delete them afterwards.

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
| `public/` | Everything the site serves: `index.html`, `style.css`, `app.js` and its modules, `store.js` (the only code that talks to Firestore), `icons.js`, `firebase-config.js` |
| `firestore.rules` | Access by exact board ID; listing boards is denied |
| `firebase.json`, `.firebaserc` | Hosting (with the `/b/**` rewrite) and rules config |
| `tests/` | Playwright specs, helpers and `fixtures/roadmap.json` (32 sample roadmap cards) |
| `docs/` | Specs and plans |

There is no build step. The Firebase JS SDK (13.4.0), SortableJS and MicroModal load from CDNs.
