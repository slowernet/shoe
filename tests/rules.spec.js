import { test, expect } from '@playwright/test'
import { USERS, signedInClient, createTestBoard, cleanupBoards } from './helpers.js'

// These run against the rules deployed to shoe-test: deploy firestore.rules (firebase deploy --only firestore:shoe-test --project shoe-slowernet) before relying on them

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })

const codeOf = (page, fn, arg) => page.evaluate(async ({ fn, arg }) => {
    try {
        await new Function('fs', 'db', 'arg', `return (${fn})(fs, db, arg)`)(window.__fs, window.__testDb, arg)
        return 'ok'
    } catch (e) {
        return e.code
    }
}, { fn: fn.toString(), arg })

test('listing boards is denied', async ({ page }) => {
    await signedInClient(page, USERS.owner)
    expect(await codeOf(page, (fs, db) => fs.getDocs(fs.collection(db, 'boards')))).toBe('permission-denied')
})

test('reading a malformed board ID is denied', async ({ page }) => {
    await signedInClient(page, USERS.owner)
    expect(await codeOf(page, (fs, db) => fs.getDoc(fs.doc(db, 'boards', 'not-a-valid-id')))).toBe('permission-denied')
})

test('reading a board by its exact ID is allowed', async ({ page }) => {
    const id = await createTestBoard(page)
    await signedInClient(page, USERS.owner)
    expect(await codeOf(page, (fs, db, id) => fs.getDoc(fs.doc(db, 'boards', id)), id)).toBe('ok')
})

test('writing a board with a malformed ID is denied', async ({ page }) => {
    await signedInClient(page, USERS.owner)
    expect(await codeOf(page, (fs, db) => fs.setDoc(fs.doc(db, 'boards', 'not-a-valid-id'), { version: 1, properties: {} }))).toBe('permission-denied')
})

test('writing a card under a malformed board ID is denied', async ({ page }) => {
    await signedInClient(page, USERS.owner)
    expect(await codeOf(page, (fs, db) => fs.setDoc(fs.doc(db, 'boards', 'not-a-valid-id', 'cards', 'c1'), { title: 'x' }))).toBe('permission-denied')
})

test('reading cards under a malformed board ID is denied', async ({ page }) => {
    await signedInClient(page, USERS.owner)
    expect(await codeOf(page, (fs, db) => fs.getDocs(fs.collection(db, 'boards', 'not-a-valid-id', 'cards')))).toBe('permission-denied')
})
