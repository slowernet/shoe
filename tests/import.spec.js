import { test, expect } from '@playwright/test'
import { createTestBoard, readBoard, readCards, cleanupBoards } from './helpers.js'
import { sample, openBoard, importJSON } from './board-helpers.js'

const title = { id: 'p_title', name: 'Title', type: 'text', visible: true, order: 0, isTitle: true }

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })

test('import sample roadmap', async ({ page }) => {
    const id = await createTestBoard(page)
    await openBoard(page, id)
    const data = sample()
    await importJSON(page, data)
    await expect.poll(async () => (await readCards(page, id)).length).toBe(32)
    const board = await readBoard(page, id)
    const props = Object.values(board.properties)
    expect(props.filter(p => p.isTitle)).toHaveLength(1)
    expect(props.filter(p => !p.isTitle)).toHaveLength(10)
    await expect.poll(async () => page.evaluate(() => window.app.records.length)).toBe(32)
    const exported = JSON.parse(await page.evaluate(() => window.app.exportToJSON()))
    const strip = ({ visible, ...rest }) => rest
    const withDefaults = p => ({ options: [], optionColors: {}, columnOrder: [], ...strip(p) })
    const byId = (a, b) => a.id.localeCompare(b.id)
    expect(exported.schema.map(strip).sort(byId)).toEqual(data.schema.map(withDefaults).sort(byId))
    expect([...exported.records].sort(byId)).toEqual([...data.records].sort(byId))
})

test('import stopped partway banner', async ({ page }) => {
    const id = await createTestBoard(page)
    await openBoard(page, id)
    const records = Array.from({ length: 1200 }, (_, i) => ({ id: `c${i}`, title: `Card ${i}`, description: i === 700 ? 'x'.repeat(1100001) : '', position: i, values: {} }))
    await importJSON(page, { schema: [title], records })
    await expect(page.getByText(/^Import stopped partway:/)).toBeVisible({ timeout: 30000 })
    expect(await readCards(page, id)).toHaveLength(499)
})

test('delete board removes it and goes home', async ({ page }) => {
    const cards = ['a', 'b', 'c'].map((c, i) => ({ id: c, title: c, description: '', position: i, values: {} }))
    const id = await createTestBoard(page, { cards })
    await openBoard(page, id)
    page.on('dialog', d => d.accept())
    await page.locator('.dropdown').hover()
    await page.getByRole('button', { name: 'Delete board...' }).click()
    await page.waitForURL(url => new URL(url).pathname === '/')
    expect((await readBoard(page, id)).exists).toBe(false)
    expect(await readCards(page, id)).toEqual([])
})

test('invalid IDs rejected', async ({ page }) => {
    const cards = [{ id: 'keep', title: 'Keep', description: '', position: 0, values: {} }]
    const id = await createTestBoard(page, { cards })
    await openBoard(page, id)
    const messages = []
    page.on('dialog', d => { messages.push(d.message()); d.dismiss() })
    const before = { board: await readBoard(page, id), cards: await readCards(page, id) }
    const record = id => ({ id, title: id, description: '', position: 0, values: {} })
    const files = [
        { schema: [title], records: [record('dup'), record('dup')] },
        { schema: [title, { id: 'p.bad', name: 'Bad', type: 'text', order: 1 }], records: [record('ok')] },
        { schema: [title], records: [record('__x__')] }
    ]
    for (const file of files) await importJSON(page, file)
    expect(messages).toHaveLength(3)
    messages.forEach(m => expect(m).toMatch(/^Error loading JSON: /))
    expect(messages[0]).toContain('dup')
    expect(messages[1]).toContain('p.bad')
    expect(messages[2]).toContain('__x__')
    expect(await readBoard(page, id)).toEqual(before.board)
    expect(await readCards(page, id)).toEqual(before.cards)
})

test('missing description and position default', async ({ page }) => {
    const id = await createTestBoard(page)
    await openBoard(page, id)
    await importJSON(page, { schema: [title], records: [{ id: 'bare', title: 'Bare', values: {} }] })
    await expect.poll(async () => (await readCards(page, id)).length).toBe(1)
    expect((await readCards(page, id))[0]).toEqual({ id: 'bare', title: 'Bare', description: '', position: 0, values: {} })
})
