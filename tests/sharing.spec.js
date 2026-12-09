import { test, expect } from '@playwright/test'
import { USERS, createTestBoard, readBoard, cleanupBoards, closeContexts } from './helpers.js'
import { openBoard } from './board-helpers.js'

const row = (page, id) => page.locator(`#boardList a[href="/b/${id}"]`)

test.afterEach(async ({ page }) => {
    await closeContexts()
    await cleanupBoards(page)
})

test('board name edit persists and shows in the list', async ({ page }) => {
    const id = await createTestBoard(page, { name: 'Old name' })
    await openBoard(page, id)
    await expect(page.locator('#boardName')).toHaveText('Old name')
    await page.locator('#boardName').click()
    await page.locator('#boardNameInput').fill('Roadmap Q1')
    await page.locator('#boardNameInput').press('Enter')
    await expect(page.locator('#boardName')).toHaveText('Roadmap Q1')
    await expect.poll(async () => (await readBoard(page, id)).name).toBe('Roadmap Q1')
    await page.goto('/')
    await expect(row(page, id)).toContainText('Roadmap Q1')
})

test('empty board name reverts', async ({ page }) => {
    const id = await createTestBoard(page, { name: 'Keep me' })
    await openBoard(page, id)
    await page.locator('#boardName').click()
    await page.locator('#boardNameInput').fill('   ')
    await page.locator('#boardNameInput').blur()
    await expect(page.locator('#boardName')).toHaveText('Keep me')
    expect((await readBoard(page, id)).name).toBe('Keep me')
})

test('escape cancels a board name edit', async ({ page }) => {
    const id = await createTestBoard(page, { name: 'Keep me' })
    await openBoard(page, id)
    await page.locator('#boardName').click()
    await page.locator('#boardNameInput').fill('Discarded')
    await page.locator('#boardNameInput').press('Escape')
    await expect(page.locator('#boardName')).toHaveText('Keep me')
    await page.waitForTimeout(500)
    expect((await readBoard(page, id)).name).toBe('Keep me')
})

test('unnamed board shows a date-based fallback name', async ({ page }) => {
    const id = await createTestBoard(page, { name: null, createdAt: new Date(2026, 11, 8, 17, 32) })
    await openBoard(page, id)
    await expect(page.locator('#boardName')).toHaveText('Untitled - 2026-12-08 17:32')
    await page.goto('/')
    await expect(row(page, id)).toContainText('Untitled - 2026-12-08 17:32')
})

test('only the owner sees Delete board', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor] })
    await openBoard(page, id)
    await page.locator('.dropdown > .btn').hover()
    await expect(page.locator('#deleteBoardBtn')).toBeVisible()

    await openBoard(page, id, { as: USERS.editor })
    await page.locator('.dropdown > .btn').hover()
    await expect(page.locator('#deleteAllCardsBtn')).toBeVisible()
    await expect(page.locator('#deleteBoardBtn')).toBeHidden()
})
