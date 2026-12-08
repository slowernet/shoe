import { test, expect } from '@playwright/test'
import { readBoard, readCards, cleanupBoards } from './helpers.js'
import { sample, createSampleBoard, openBoard, setGroup, openCard, record } from './board-helpers.js'

const OFFLINE = 'Offline, editing paused'
const banner = page => page.locator('#banner')

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page, context }) => {
    await context.setOffline(false)
    await cleanupBoards(page)
})

test('offline banner and blocked editing', async ({ page, context }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    const card = page.locator('.card').first()
    const cardId = await card.getAttribute('data-record-id')

    await context.setOffline(true)
    await expect(banner(page)).toHaveText(OFFLINE, { timeout: 5000 })
    expect(await card.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none')
    await card.locator('.card-title').click({ force: true })
    await expect(page.locator('#cardModal')).toBeHidden()

    await context.setOffline(false)
    await expect(banner(page)).toBeHidden({ timeout: 30000 })
    await openCard(page, cardId)
    await page.locator('#cardTitle').fill('Edited online')
    await page.locator('#cardTitle').dispatchEvent('change')
    await expect.poll(async () => (await readCards(page, id)).find(c => c.id === cardId).title).toBe('Edited online')
})

test('cache-only load stays loading', async ({ page, browser }) => {
    const id = await createSampleBoard(page)
    const blocked = await (await browser.newContext()).newPage()
    await blocked.route('https://firestore.googleapis.com/**', r => r.abort())
    const started = Date.now()
    await blocked.goto(`/b/${id}`)
    await expect(blocked.getByText('Loading board...')).toBeVisible()
    await expect(blocked.locator('#banner')).toHaveText(OFFLINE, { timeout: 15000 })
    await blocked.waitForTimeout(Math.max(0, 15000 - (Date.now() - started)))
    await expect(blocked.getByText('Board not found')).toBeHidden()
    await expect(blocked.getByText('Loading board...')).toBeVisible()
    await blocked.context().close()
})

test('offline drop writes nothing', async ({ page, context }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    const boardBefore = await readBoard(page, id)
    const cardsBefore = await readCards(page, id)

    await context.setOffline(true)
    await expect(banner(page)).toHaveText(OFFLINE, { timeout: 5000 })
    await page.evaluate(text => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([text], 'roadmap.json', { type: 'application/json' }))
        document.body.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
    }, JSON.stringify(sample()))
    await page.waitForTimeout(500)
    await expect(page.locator('.import-confirmation-modal')).toHaveCount(0)

    await context.setOffline(false)
    await expect(banner(page)).toBeHidden({ timeout: 30000 })
    expect(await readBoard(page, id)).toEqual(boardBefore)
    expect(await readCards(page, id)).toEqual(cardsBefore)
})

test('short drop clears banner', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await page.evaluate(() => {
        dispatchEvent(new Event('offline'))
        setTimeout(() => dispatchEvent(new Event('online')), 500)
    })
    await expect(banner(page)).toHaveText(OFFLINE)
    await page.waitForTimeout(1000)
    await expect(banner(page)).toBeHidden()
})

test('listener error banner', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    const cardId = sample().records[0].id
    const before = (await record(page, cardId)).title

    await page.evaluate(() => window.app.handleListenerError(new Error('boom')))
    await expect(banner(page)).toHaveText("Can't reach the board: boom. Reload to try again.")
    await page.evaluate(cardId => window.app.updateRecord(cardId, { title: 'x' }), cardId)
    expect((await record(page, cardId)).title).toBe(before)
    for (let i = 0; i < 6; i++) {
        expect((await readCards(page, id)).find(c => c.id === cardId).title).toBe(before)
        await page.waitForTimeout(500)
    }
})

test('open modal controls disabled while offline', async ({ page, context }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, await page.locator('.card').first().getAttribute('data-record-id'))
    await context.setOffline(true)
    await expect(banner(page)).toHaveText(OFFLINE, { timeout: 5000 })
    await expect(page.locator('#cardTitle')).toBeDisabled()
    await expect(page.locator('#cardDescription')).toBeDisabled()
    await expect(page.locator('#deleteCardBtn')).toBeDisabled()
    await expect(page.locator('#closeModalBtn')).toBeEnabled()
    await context.setOffline(false)
    await expect(banner(page)).toBeHidden({ timeout: 30000 })
    await expect(page.locator('#cardTitle')).toBeEnabled()
    await expect(page.locator('#deleteCardBtn')).toBeEnabled()
})

test('listener error banner returns after a timed banner', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await page.evaluate(() => {
        window.app.handleListenerError(new Error('boom'))
        window.app.handleWriteError(new Error('late write'))
    })
    await expect(banner(page)).toHaveText("Couldn't save your last change: late write")
    await expect(banner(page)).toHaveText("Can't reach the board: boom. Reload to try again.", { timeout: 8000 })
})
