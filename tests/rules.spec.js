import { test, expect } from '@playwright/test'
import { firestoreClient, createTestBoard, cleanupBoards } from './helpers.js'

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
    await firestoreClient(page)
    expect(await codeOf(page, (fs, db) => fs.getDocs(fs.collection(db, 'boards')))).toBe('permission-denied')
})

test('reading a malformed board ID is denied', async ({ page }) => {
    await firestoreClient(page)
    expect(await codeOf(page, (fs, db) => fs.getDoc(fs.doc(db, 'boards', 'not-a-valid-id')))).toBe('permission-denied')
})

test('reading a board by its exact ID is allowed', async ({ page }) => {
    const id = await createTestBoard(page)
    await firestoreClient(page)
    expect(await codeOf(page, (fs, db, id) => fs.getDoc(fs.doc(db, 'boards', id)), id)).toBe('ok')
})
