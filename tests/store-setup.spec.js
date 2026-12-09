import { test, expect } from '@playwright/test'
import { USERS, signInAs, defaultBoardName, readBoard, readCards, readRawCards, trackBoard, titleProperties, cleanupBoards } from './helpers.js'

const PATTERN = /^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/

const storeCreateBoard = async (page, properties, cards = []) => {
    const id = await page.evaluate(async ({ properties, cards, ownerEmail }) => (await import('/store.js')).createBoard(properties, cards, ownerEmail), { properties, cards, ownerEmail: USERS.owner })
    trackBoard(id)
    return id
}

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })

test('uses shoe-test on localhost', async ({ page }) => {
    const databaseId = await page.evaluate(async () => (await import('/store.js')).databaseId)
    expect(databaseId).toBe('shoe-test')
})

test('named database accepted by initializeFirestore', async ({ page }) => {
    await signInAs(page, USERS.owner)
    const id = await storeCreateBoard(page, titleProperties())
    const board = await readBoard(page, id)
    expect(board.exists).toBe(true)
    expect(board.version).toBe(1)
    expect(board.properties.p_title.isTitle).toBe(true)
})

test('newBoardId format and spread', async ({ page }) => {
    const ids = await page.evaluate(async () => {
        const { newBoardId } = await import('/store.js')
        return Array.from({ length: 1000 }, newBoardId)
    })
    ids.forEach(id => expect(id).toMatch(PATTERN))
    expect(new Set(ids).size).toBe(1000)
    const seen = new Set(ids.join('').replaceAll('-', ''))
    expect([...'abcdefghijklmnopqrstuvwxyz0123456789'].filter(c => !seen.has(c))).toEqual([])
})

test('normalizeBoardId', async ({ page }) => {
    const results = await page.evaluate(async () => {
        const { normalizeBoardId } = await import('/store.js')
        return ['k3x9q-2m7p0-a8w5r-1t6zc', 'K3X9Q2M7P0A8W5R1T6ZC', 'abc'].map(normalizeBoardId)
    })
    expect(results).toEqual([
        { id: 'k3x9q-2m7p0-a8w5r-1t6zc' },
        { redirect: 'k3x9q-2m7p0-a8w5r-1t6zc' },
        { notFound: true }
    ])
})

test('createBoard writes all cards', async ({ page }) => {
    const cards = Array.from({ length: 600 }, (_, i) => ({ id: `c${i}`, title: `Card ${i}`, description: '', position: i, values: {} }))
    await signInAs(page, USERS.owner)
    const before = new Date()
    const id = await storeCreateBoard(page, titleProperties(), cards)
    const after = new Date()
    const board = await readBoard(page, id)
    expect([defaultBoardName(before), defaultBoardName(after)]).toContain(board.name)
    expect(board).toMatchObject({ ownerEmail: USERS.owner, memberEmails: [USERS.owner] })
    const stored = await readCards(page, id)
    expect(stored).toHaveLength(600)
    expect(stored.find(c => c.id === 'c599')).toMatchObject({ title: 'Card 599', position: 599 })
    const raw = await readRawCards(page, id)
    raw.forEach(data => expect(data).not.toHaveProperty('id'))
})
