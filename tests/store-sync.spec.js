import { test, expect } from '@playwright/test'
import { USERS, signInAs, createTestBoard, readBoard, readCards, cleanupBoards, titleProperties, newPage, closeContexts } from './helpers.js'

const card = (id, values = {}) => ({ id, title: id, description: '', position: 0, values })

const listen = (page, boardId) => page.evaluate(async boardId => {
    const store = await import('/store.js')
    window.__events = { board: [], cards: [], status: [], errors: [] }
    window.__unsub = store.subscribe(boardId, {
        onBoard: p => window.__events.board.push(p),
        onCards: c => window.__events.cards.push(c),
        onStatus: s => window.__events.status.push(s),
        onError: e => window.__events.errors.push(e.code ?? e.message)
    })
}, boardId)

const events = page => page.evaluate(() => window.__events)

const call = (page, fn, ...args) => page.evaluate(async ({ fn, args }) => {
    const store = await import('/store.js')
    return store[fn](...args)
}, { fn, args })

test.beforeEach(async ({ page }) => { await signInAs(page, USERS.owner) })
test.afterEach(async ({ page }) => {
    await closeContexts()
    await cleanupBoards(page)
})

test('field-level writes do not overwrite', async ({ page, browser }) => {
    const id = await createTestBoard(page, { cards: [card('c1', { p_status: 'Todo', p_priority: 'P3' })] })
    const other = await newPage(browser)
    await signInAs(other, USERS.owner)
    await Promise.all([
        call(page, 'updateCard', id, 'c1', { 'values.p_status': 'Shipped' }),
        call(other, 'updateCard', id, 'c1', { 'values.p_priority': 'P0' })
    ])
    const [stored] = await readCards(page, id)
    expect(stored.values).toEqual({ p_status: 'Shipped', p_priority: 'P0' })
})

test('remote change reaches subscriber', async ({ page, browser }) => {
    const id = await createTestBoard(page, { cards: [card('c1')] })
    const other = await newPage(browser)
    await signInAs(other, USERS.owner)
    await listen(other, id)
    await expect.poll(async () => (await events(other)).cards.length).toBeGreaterThan(0)
    await call(page, 'updateCard', id, 'c1', { title: 'Renamed' })
    await expect.poll(async () => (await events(other)).cards.at(-1)[0].title).toBe('Renamed')
})

test('onBoard(null) only when the server confirms', async ({ page, browser }) => {
    const missing = await page.evaluate(async () => (await import('/store.js')).newBoardId())
    await listen(page, missing)
    await expect.poll(async () => (await events(page)).board).toEqual([null])

    const id = await createTestBoard(page)
    const blocked = await newPage(browser)
    await signInAs(blocked, USERS.owner)
    await blocked.route('https://firestore.googleapis.com/**', r => r.abort())
    await listen(blocked, id)
    // Wait until the cache answers for the board, which is when a wrong null would arrive
    await expect.poll(async () => (await events(blocked)).status.some(s => s.source === 'board' && s.fromCache), { timeout: 20000 }).toBe(true)
    expect((await events(blocked)).board).not.toContain(null)
})

test('status arrives from both sources', async ({ page }) => {
    const id = await createTestBoard(page, { cards: [card('c1')] })
    await listen(page, id)
    await expect.poll(async () => {
        const { status } = await events(page)
        return ['board', 'cards'].every(source => status.some(s => s.source === source && s.fromCache === false))
    }).toBe(true)
})

test('metadata-only snapshots call onStatus only', async ({ page, context }) => {
    const id = await createTestBoard(page, { cards: [card('c1')] })
    await listen(page, id)
    await expect.poll(async () => (await events(page)).status.some(s => s.source === 'cards' && !s.fromCache)).toBe(true)
    await expect.poll(async () => (await events(page)).board.length).toBeGreaterThan(0)
    const cardCalls = (await events(page)).cards.length
    const boardCalls = (await events(page)).board.length
    const mark = (await events(page)).status.length
    await context.setOffline(true)
    await expect.poll(async () => (await events(page)).status.slice(mark).some(s => s.source === 'cards' && s.fromCache), { timeout: 30000 }).toBe(true)
    const back = (await events(page)).status.length
    await context.setOffline(false)
    await expect.poll(async () => (await events(page)).status.slice(back).some(s => s.source === 'cards' && !s.fromCache), { timeout: 30000 }).toBe(true)
    expect((await events(page)).cards.length).toBe(cardCalls)
    expect((await events(page)).board.length).toBe(boardCalls)
})

test('setBoard updates properties and keeps ownership and name', async ({ page }) => {
    const properties = { ...titleProperties(), p_a: { name: 'A', type: 'text', order: 1, options: [], optionColors: {}, columnOrder: [] } }
    const id = await createTestBoard(page, { properties, members: [USERS.owner, USERS.editor], name: 'Kept name' })
    const replacement = { p_c: { name: 'C', type: 'text', order: 0, options: [], optionColors: {}, columnOrder: [] } }
    await call(page, 'commitBatch', id, [{ kind: 'setBoard', data: { properties: replacement } }])
    const board = await readBoard(page, id)
    expect(Object.keys(board.properties)).toEqual(['p_c'])
    expect(board).toMatchObject({ version: 1, name: 'Kept name', ownerEmail: USERS.owner, memberEmails: [USERS.owner, USERS.editor] })
})

test('board snapshots report name and membership changes', async ({ page }) => {
    const id = await createTestBoard(page, { name: 'First' })
    await listen(page, id)
    await expect.poll(async () => (await events(page)).board.at(-1)?.name).toBe('First')
    await call(page, 'updateBoard', id, { name: 'Second' })
    await expect.poll(async () => (await events(page)).board.at(-1)?.name).toBe('Second')
    const count = (await events(page)).board.length
    await call(page, 'updateBoard', id, { memberEmails: [USERS.owner, USERS.editor] })
    await expect.poll(async () => (await events(page)).board.at(-1)?.memberEmails).toEqual([USERS.owner, USERS.editor])
    expect((await events(page)).board.length).toBe(count + 1)
    expect((await events(page)).board.at(-1)).toMatchObject({ name: 'Second', ownerEmail: USERS.owner, properties: titleProperties() })
})

test('listMyBoards returns boards containing the email', async ({ page }) => {
    // The start screen's own identical query must finish first, or the SDK shares its older snapshot with this one
    await expect(page.locator('#boardList > *').first()).toBeVisible()
    const mine = [await createTestBoard(page), await createTestBoard(page, { owner: USERS.editor, members: [USERS.editor, USERS.owner] })]
    const theirs = await createTestBoard(page, { owner: USERS.outsider })
    const boards = await call(page, 'listMyBoards', USERS.owner)
    const ids = boards.map(b => b.id)
    expect(ids).toEqual(expect.arrayContaining(mine))
    expect(ids).not.toContain(theirs)
    expect(boards.find(b => b.id === mine[1])).toMatchObject({ ownerEmail: USERS.editor })
})

test('getBoard reports existence', async ({ page }) => {
    const id = await createTestBoard(page)
    const found = await call(page, 'getBoard', id)
    expect(found).toMatchObject({ exists: true, data: { ownerEmail: USERS.owner } })
    const missing = await page.evaluate(async () => (await import('/store.js')).newBoardId())
    expect(await call(page, 'getBoard', missing)).toEqual({ exists: false, data: null })
})

test('claimBoard sets owner and sole member', async ({ page }) => {
    const id = await createTestBoard(page, { owner: null })
    await call(page, 'claimBoard', id, USERS.owner)
    const board = await readBoard(page, id)
    expect(board).toMatchObject({ ownerEmail: USERS.owner, memberEmails: [USERS.owner] })
    expect(board).not.toHaveProperty('name')
})

test('commitBatch keeps order across chunks', async ({ page }) => {
    const id = await createTestBoard(page)
    const ops = Array.from({ length: 600 }, (_, i) => ({ kind: 'setCard', cardId: `c${i}`, data: { title: `${i}`, description: '', position: i, values: {} } }))
    ops.push({ kind: 'deleteCard', cardId: 'c0' })
    await call(page, 'commitBatch', id, ops)
    const stored = await readCards(page, id)
    expect(stored).toHaveLength(599)
    expect(stored.some(c => c.id === 'c0')).toBe(false)
})

test('chunk splits at the size', async ({ page }) => {
    const lengths = await page.evaluate(async () => {
        const { chunk } = await import('/store.js')
        const list = Array.from({ length: 1100 }, (_, i) => i)
        const parts = chunk(list, 500)
        return { lengths: parts.map(p => p.length), ordered: parts.flat().every((v, i) => v === i) }
    })
    expect(lengths).toEqual({ lengths: [500, 500, 100], ordered: true })
})

test('update, set and delete single documents', async ({ page }) => {
    const id = await createTestBoard(page)
    await call(page, 'setCard', id, card('c1', { p_x: 'a' }))
    await call(page, 'updateBoard', id, { 'properties.p_title.name': 'Name' })
    let [stored] = await readCards(page, id)
    expect(stored).toMatchObject({ id: 'c1', values: { p_x: 'a' } })
    expect((await readBoard(page, id)).properties.p_title.name).toBe('Name')
    await call(page, 'deleteCard', id, 'c1')
    expect(await readCards(page, id)).toEqual([])
    await call(page, 'deleteBoardDoc', id)
    expect((await readBoard(page, id)).exists).toBe(false)
})
