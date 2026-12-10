import { accessSync, constants } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { initializeApp, cert } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore'

const SDK = 'https://www.gstatic.com/firebasejs/13.4.0'
const tracked = []
const contexts = []

const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS ?? fileURLToPath(new URL('../.secrets/service-account.json', import.meta.url))
try {
    accessSync(keyPath, constants.R_OK)
} catch {
    throw new Error('Service-account key not found: set GOOGLE_APPLICATION_CREDENTIALS or place the key at .secrets/service-account.json (see the spec\'s Setup steps)')
}
const adminApp = initializeApp({ credential: cert(keyPath), projectId: 'shoe-slowernet' }, 'tests')
const adminAuth = getAuth(adminApp)
const adminDb = getFirestore(adminApp, 'shoe-test')
const boardRef = id => adminDb.collection('boards').doc(id)

export const USERS = {
    owner: 'shoe-test-owner@example.com',
    editor: 'shoe-test-editor@example.com',
    outsider: 'shoe-test-outsider@example.com',
    unverified: 'shoe-test-unverified@example.com'
}

const pad = n => String(n).padStart(2, '0')
export const defaultBoardName = date => `Untitled - ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const newBoardId = () => {
    let raw = ''
    while (raw.length < 20) {
        for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
            if (byte < 252 && raw.length < 20) raw += ALPHABET[byte % 36]
        }
    }
    return raw.match(/.{5}/g).join('-')
}

export const trackBoard = id => { tracked.push(id) }

export const testToken = async email => {
    const uid = 'test-' + email.split('@')[0].replace(/[^a-z0-9-]/g, '-')
    const emailVerified = email !== USERS.unverified
    try {
        await adminAuth.createUser({ uid, email, emailVerified })
    } catch (error) {
        if (!['auth/uid-already-exists', 'auth/email-already-exists'].includes(error.code)) throw error
        await adminAuth.updateUser(uid, { email, emailVerified })
    }
    return adminAuth.createCustomToken(uid)
}

const SIGNED_IN_SCREENS = ['#startScreen', '#app', '#notFoundScreen', '#noAccessScreen']

const waitForScreen = (page, selectors) => page.waitForFunction(selectors => selectors.some(s => document.querySelector(s)?.classList.contains('hidden') === false), selectors)

const pageEmail = page => page.evaluate(async () => (await import('/auth.js')).currentEmail())

// Signs the page in as a test user; the app reloads itself on the auth change, which can destroy the evaluate's context
export const signInAs = async (page, email, path = '/') => {
    await page.goto(path)
    await waitForScreen(page, ['#signInScreen', ...SIGNED_IN_SCREENS])
    if (await pageEmail(page) === email) return waitForScreen(page, SIGNED_IN_SCREENS)
    const token = await testToken(email)
    await Promise.all([
        page.waitForNavigation(),
        page.evaluate(async ({ sdk, token }) => {
            const { auth } = await import('/auth.js')
            const { signInWithCustomToken } = await import(`${sdk}/firebase-auth.js`)
            await signInWithCustomToken(auth, token)
        }, { sdk: SDK, token }).catch(error => {
            if (!/context was destroyed|navigat/i.test(error.message)) throw error
        })
    ])
    await waitForScreen(page, SIGNED_IN_SCREENS)
    if (await pageEmail(page) !== email) throw new Error(`signInAs: page is not signed in as ${email}`)
}

// An in-page Firestore client (window.__testDb) signed in as the given test user, for rules tests
export const signedInClient = async (page, email) => {
    const token = await testToken(email)
    await page.evaluate(async ({ sdk, token }) => {
        const { initializeApp, getApps } = await import(`${sdk}/firebase-app.js`)
        const fs = await import(`${sdk}/firebase-firestore.js`)
        const { getAuth, signInWithCustomToken } = await import(`${sdk}/firebase-auth.js`)
        const config = (await import('/firebase-config.js')).default
        const existing = getApps().find(app => app.name === 'test-client')
        const app = existing ?? initializeApp(config, 'test-client')
        await signInWithCustomToken(getAuth(app), token)
        window.__fs = fs
        window.__testDb = window.__testDb ?? fs.initializeFirestore(app, {}, 'shoe-test')
    }, { sdk: SDK, token })
}

export const titleProperties = () => ({ p_title: { name: 'Title', type: 'text', order: 0, isTitle: true, options: [], optionColors: {}, columnOrder: [] } })

// Writes through the Admin SDK (bypassing rules); the id is tracked before anything is written
export const createTestBoard = async (page, { properties = titleProperties(), cards = [], owner = USERS.owner, members, name, createdAt } = {}) => {
    const id = newBoardId()
    trackBoard(id)
    const data = { version: 1, createdAt: createdAt ? Timestamp.fromDate(createdAt) : FieldValue.serverTimestamp(), properties }
    if (owner !== null) {
        data.ownerEmail = owner
        data.memberEmails = members ?? [owner]
        if (name !== null) data.name = name ?? defaultBoardName(createdAt ?? new Date())
    }
    await boardRef(id).set(data)
    for (let i = 0; i < cards.length; i += 500) {
        const batch = adminDb.batch()
        cards.slice(i, i + 500).forEach(({ id: cardId, ...card }) => batch.set(boardRef(id).collection('cards').doc(cardId), card))
        await batch.commit()
    }
    return id
}

export const readBoard = async (page, id) => {
    const snap = await boardRef(id).get()
    return snap.exists ? { exists: true, ...snap.data(), createdAt: null } : { exists: false }
}

export const readCards = async (page, id) => {
    const snap = await boardRef(id).collection('cards').get()
    return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

// Card documents exactly as stored, without the document id merged in
export const readRawCards = async (page, id) => {
    const snap = await boardRef(id).collection('cards').get()
    return snap.docs.map(d => d.data())
}

export const deleteBoardDoc = async (page, id) => {
    await boardRef(id).delete()
}

export const updateBoardDoc = async (page, id, fields) => {
    await boardRef(id).update(fields)
}

// Deletes the cards, then the board document
export const deleteBoardTree = async (page, id) => {
    await adminDb.recursiveDelete(boardRef(id))
}

export const newPage = async browser => {
    const context = await browser.newContext()
    contexts.push(context)
    return context.newPage()
}

export const closeContexts = async () => {
    await Promise.all(contexts.splice(0).map(context => context.close().catch(() => {})))
}

export const cleanupBoards = async () => {
    let failure
    for (const id of [...tracked]) {
        try {
            await adminDb.recursiveDelete(boardRef(id))
            tracked.splice(tracked.indexOf(id), 1)
        } catch (error) {
            failure ??= error
        }
    }
    if (failure) throw failure
}
