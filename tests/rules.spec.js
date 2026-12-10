import { test, expect } from '@playwright/test'
import { USERS, signedInClient, createTestBoard, updateBoardDoc, trackBoard, cleanupBoards } from './helpers.js'

// These run against the rules deployed to shoe-test: deploy firestore.rules (firebase deploy --only firestore:shoe-test --project shoe-slowernet) before relying on them

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })

const codeOf = (page, fn, arg) => page.evaluate(async ({ fn, arg }) => {
    try {
        const result = await new Function('fs', 'db', 'arg', `return (${fn})(fs, db, arg)`)(window.__fs, window.__testDb, arg)
        return typeof result === 'string' ? result : 'ok'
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

const update = (fs, db, { id, data }) => fs.updateDoc(fs.doc(db, 'boards', id), data)

test('editor cannot change membership or delete; can edit content', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor] })
    await signedInClient(page, USERS.editor)
    expect(await codeOf(page, update, { id, data: { memberEmails: [USERS.owner, USERS.editor, USERS.outsider] } })).toBe('permission-denied')
    expect(await codeOf(page, update, { id, data: { ownerEmail: USERS.editor } })).toBe('permission-denied')
    expect(await codeOf(page, (fs, db, id) => fs.deleteDoc(fs.doc(db, 'boards', id)), id)).toBe('permission-denied')
    expect(await codeOf(page, update, { id, data: { name: 'X' } })).toBe('ok')
    expect(await codeOf(page, update, { id, data: { 'properties.p_title.name': 'Y' } })).toBe('ok')
})

test('non-member is denied the board and its cards', async ({ page }) => {
    const id = await createTestBoard(page, { cards: [{ id: 'c1', p_title: 'x' }] })
    await signedInClient(page, USERS.outsider)
    expect(await codeOf(page, (fs, db, id) => fs.getDoc(fs.doc(db, 'boards', id)), id)).toBe('permission-denied')
    expect(await codeOf(page, (fs, db, id) => fs.getDocs(fs.collection(db, 'boards', id, 'cards')), id)).toBe('permission-denied')
    expect(await codeOf(page, (fs, db, id) => fs.setDoc(fs.doc(db, 'boards', id, 'cards', 'c2'), { p_title: 'y' }), id)).toBe('permission-denied')
})

test('unverified email is denied even when listed', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.unverified] })
    await signedInClient(page, USERS.unverified)
    expect(await codeOf(page, (fs, db, id) => fs.getDoc(fs.doc(db, 'boards', id)), id)).toBe('permission-denied')
})

test('owner can change members but must stay a member', async ({ page }) => {
    const id = await createTestBoard(page)
    await signedInClient(page, USERS.owner)
    expect(await codeOf(page, update, { id, data: { memberEmails: [USERS.owner, USERS.editor] } })).toBe('ok')
    expect(await codeOf(page, update, { id, data: { memberEmails: [USERS.editor] } })).toBe('permission-denied')
})

test('anyone signed in can claim an ownerless board only for themselves', async ({ page }) => {
    const id = await createTestBoard(page, { owner: null })
    await signedInClient(page, USERS.outsider)
    expect(await codeOf(page, update, { id, data: { ownerEmail: USERS.owner, memberEmails: [USERS.owner] } })).toBe('permission-denied')
    expect(await codeOf(page, update, { id, data: { ownerEmail: USERS.outsider, memberEmails: [USERS.outsider] } })).toBe('ok')
})

test('missing board reads as missing', async ({ page }) => {
    const id = await page.evaluate(async () => (await import('/store.js')).newBoardId())
    await signedInClient(page, USERS.owner)
    expect(await codeOf(page, async (fs, db, id) => (await fs.getDoc(fs.doc(db, 'boards', id))).exists() ? 'exists' : 'missing', id)).toBe('missing')
})

test('create requires the creator as owner and sole member', async ({ page }) => {
    const ids = await page.evaluate(async () => { const { newBoardId } = await import('/store.js'); return [newBoardId(), newBoardId(), newBoardId()] })
    ids.forEach(trackBoard)
    await signedInClient(page, USERS.owner)
    const create = (fs, db, { id, data }) => fs.setDoc(fs.doc(db, 'boards', id), { version: 1, properties: {}, ...data })
    expect(await codeOf(page, create, { id: ids[0], data: { ownerEmail: USERS.editor, memberEmails: [USERS.editor] } })).toBe('permission-denied')
    expect(await codeOf(page, create, { id: ids[1], data: { ownerEmail: USERS.owner, memberEmails: [USERS.owner, USERS.editor] } })).toBe('permission-denied')
    expect(await codeOf(page, create, { id: ids[2], data: { ownerEmail: USERS.owner, memberEmails: [USERS.owner] } })).toBe('ok')
})

test('owner cannot hand over ownership', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor] })
    await signedInClient(page, USERS.owner)
    expect(await codeOf(page, update, { id, data: { ownerEmail: USERS.editor } })).toBe('permission-denied')
})

test('an owned board cannot be claimed', async ({ page }) => {
    const id = await createTestBoard(page)
    await signedInClient(page, USERS.outsider)
    expect(await codeOf(page, update, { id, data: { ownerEmail: USERS.outsider, memberEmails: [USERS.outsider] } })).toBe('permission-denied')
})

test('listing boards for someone else is denied', async ({ page }) => {
    await createTestBoard(page)
    await signedInClient(page, USERS.outsider)
    expect(await codeOf(page, (fs, db, email) => fs.getDocs(fs.query(fs.collection(db, 'boards'), fs.where('memberEmails', 'array-contains', email))), USERS.owner)).toBe('permission-denied')
})

test('a removed member loses card access', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor], cards: [{ id: 'c1', p_title: 'x' }] })
    await signedInClient(page, USERS.editor)
    const writeCard = (fs, db, id) => fs.setDoc(fs.doc(db, 'boards', id, 'cards', 'c2'), { p_title: 'y' })
    expect(await codeOf(page, writeCard, id)).toBe('ok')
    await updateBoardDoc(page, id, { memberEmails: [USERS.owner] })
    expect(await codeOf(page, writeCard, id)).toBe('permission-denied')
    expect(await codeOf(page, (fs, db, id) => fs.getDocs(fs.collection(db, 'boards', id, 'cards')), id)).toBe('permission-denied')
})
