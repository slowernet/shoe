import { test, expect } from '@playwright/test'
import { readCards, cleanupBoards } from './helpers.js'
import { createSampleBoard, openBoard, setGroup, dragCard } from './board-helpers.js'

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })

test('dragging from the card body moves the card', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await dragCard(page, 'r01', 'Now')
    await expect(page.locator('.cards-list[data-column-key="Now"] .card[data-record-id="r01"]')).toBeVisible()
    await expect.poll(async () => (await readCards(page, id)).find(c => c.id === 'r01').values.p_horizon).toBe('Now')
})

test('dragging a card does not open it', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await dragCard(page, 'r01', 'Now')
    await expect(page.locator('.cards-list[data-column-key="Now"] .card[data-record-id="r01"]')).toBeVisible()
    await expect(page.locator('#cardDrawer')).toBeHidden()
})

test('clicking a card still opens it', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await page.locator('.card[data-record-id="r01"] .card-title').click()
    await expect(page.locator('#cardDrawer')).toBeVisible()
})

test('a click with a small wobble still opens the card', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    const title = await page.locator('.card[data-record-id="r01"] .card-title').boundingBox()
    await page.mouse.move(title.x + 10, title.y + 5)
    await page.mouse.down()
    await page.mouse.move(title.x + 12, title.y + 6)
    await page.mouse.up()
    await expect(page.locator('#cardDrawer')).toBeVisible()
})
