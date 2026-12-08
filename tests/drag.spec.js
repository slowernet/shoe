import { test, expect } from '@playwright/test'
import { readCards, cleanupBoards } from './helpers.js'
import { createSampleBoard, openBoard, setGroup } from './board-helpers.js'

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })

const dragByTitle = async (page, cardId, toColumn) => {
    const from = await page.locator(`.card[data-record-id="${cardId}"] .card-title`).boundingBox()
    const to = await page.locator(`.cards-list[data-column-key="${toColumn}"]`).boundingBox()
    await page.mouse.move(from.x + 10, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + 20, { steps: 10 })
    await page.mouse.up()
}

test('dragging from the card body moves the card', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await dragByTitle(page, 'r01', 'Now')
    await expect(page.locator('.cards-list[data-column-key="Now"] .card[data-record-id="r01"]')).toBeVisible()
    await expect.poll(async () => (await readCards(page, id)).find(c => c.id === 'r01').values.p_horizon).toBe('Now')
})

test('dragging a card selects no text and does not open it', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await dragByTitle(page, 'r01', 'Now')
    await expect(page.locator('.cards-list[data-column-key="Now"] .card[data-record-id="r01"]')).toBeVisible()
    expect(await page.evaluate(() => window.getSelection().toString())).toBe('')
    await expect(page.locator('#cardModal')).toBeHidden()
})

test('clicking a card still opens it', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await page.locator('.card[data-record-id="r01"] .card-title').click()
    await expect(page.locator('#cardModal')).toBeVisible()
})
