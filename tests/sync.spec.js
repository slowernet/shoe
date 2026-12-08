import { test, expect } from '@playwright/test'
import { readBoard, readCards, cleanupBoards } from './helpers.js'
import { createSampleBoard, openBoard, setGroup, field, openCard, openEditor, record, dragCard } from './board-helpers.js'

let other

test.beforeEach(async ({ page, browser }) => {
    await page.goto('/')
    other = await (await browser.newContext()).newPage()
})
test.afterEach(async ({ page }) => {
    await other.context().close()
    await cleanupBoards(page)
})

test('edits to different fields both survive', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await openBoard(other, id)
    await setGroup(page, 'p_horizon')
    await setGroup(other, 'p_horizon')
    await openCard(page, 'r05')
    await openCard(other, 'r05')
    await Promise.all([
        field(page, 'Status').getByRole('button', { name: 'Blocked', exact: true }).click(),
        field(other, 'Priority').getByRole('button', { name: 'P3', exact: true }).click()
    ])
    for (const p of [page, other]) {
        await expect.poll(async () => (await record(p, 'r05')).values).toMatchObject({ p_status: 'Blocked', p_priority: 'P3' })
    }
    const stored = (await readCards(page, id)).find(c => c.id === 'r05')
    expect(stored.values).toMatchObject({ p_status: 'Blocked', p_priority: 'P3', p_theme: 'Activation' })
})

test('drag appears in the other window with typed value', async ({ page }) => {
    const id = await createSampleBoard(page, {
        extraProperties: { p_points: { name: 'Points', type: 'number', order: 20, options: [], optionColors: {}, columnOrder: [] } },
        extraValues: { r01: { p_points: 1 }, r02: { p_points: 2 } }
    })
    await openBoard(page, id)
    await openBoard(other, id)
    const drag = async (cardId, toColumn) => {
        await dragCard(page, cardId, toColumn)
        await expect(other.locator(`.cards-list[data-column-key="${toColumn}"] .card[data-record-id="${cardId}"]`)).toBeVisible()
    }

    await setGroup(page, 'p_external')
    await setGroup(other, 'p_external')
    await drag('r01', 'false')
    await expect.poll(async () => (await readCards(page, id)).find(c => c.id === 'r01').values.p_external).toBe(false)

    await setGroup(page, 'p_team')
    await setGroup(other, 'p_team')
    await drag('r01', 'Growth')
    await expect.poll(async () => (await readCards(page, id)).find(c => c.id === 'r01').values.p_team).toEqual(['Growth'])

    await setGroup(page, 'p_points')
    await setGroup(other, 'p_points')
    await drag('r01', '2')
    await expect.poll(async () => (await readCards(page, id)).find(c => c.id === 'r01').values.p_points).toBe(2)
})

test('option rename updates cards everywhere', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await openBoard(other, id)
    await setGroup(page, 'p_horizon')
    await openEditor(page, 'r01', 'Status')
    await page.locator('#optionsList input[type="text"]').nth(4).fill('Done')
    await page.locator('#savePropertyBtn').click()
    await expect.poll(async () => other.evaluate(() => window.app.getProperty('p_status').options)).toContain('Done')
    await expect.poll(async () => (await readCards(page, id)).filter(c => c.values.p_status === 'Shipped').length).toBe(0)
    expect((await readCards(page, id)).filter(c => c.values.p_status === 'Done').length).toBe(4)
})

test('view settings are per person and survive a reload', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await openBoard(other, id)
    await setGroup(other, 'p_horizon')
    await setGroup(page, 'p_status')
    const r05 = p => p.locator('.card[data-record-id="r05"]')
    await expect(r05(page)).toContainText('Activation')
    await page.evaluate(() => window.app.openSettingsPanel())
    await page.locator('.property-item', { hasText: 'Theme' }).locator('.property-item-toggle').uncheck()
    await expect(r05(page)).not.toContainText('Activation')

    await page.reload()
    await expect(page.locator('#app')).toBeVisible()
    await expect(page.locator('#groupBySelect')).toHaveValue('p_status')
    await expect(r05(page)).toBeVisible()
    await expect(r05(page)).not.toContainText('Activation')

    await expect(other.locator('#groupBySelect')).toHaveValue('p_horizon')
    await expect(r05(other)).toContainText('Activation')
    const board = await readBoard(page, id)
    expect(Object.values(board.properties).some(p => 'visible' in p)).toBe(false)
})

test('delete property clears values', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    page.on('dialog', d => d.accept())
    await openEditor(page, 'r01', 'Effort')
    await page.locator('#deletePropertyBtn').click()
    await expect.poll(async () => 'p_effort' in (await readBoard(page, id)).properties).toBe(false)
    await expect.poll(async () => (await readCards(page, id)).some(c => 'p_effort' in c.values)).toBe(false)
})

test('write error banner', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    const result = await page.evaluate(() => window.app.write(() => Promise.reject(new Error('boom'))).then(() => 'resolved', e => e.message))
    expect(result).toBe('boom')
    await expect(page.getByText("Couldn't save your last change: boom")).toBeVisible()
    await expect(page.getByText("Couldn't save your last change: boom")).toBeHidden({ timeout: 8000 })
})

test('column New card keeps the column value', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_status')
    await page.locator('.column[data-column-key="Blocked"] .new-card-button').click()
    await expect.poll(async () => (await readCards(page, id)).filter(c => c.values.p_status === 'Blocked').length).toBe(1)
    await page.locator('#cardDrawer .close-btn').first().click()
    await setGroup(page, 'p_external')
    const before = (await readCards(page, id)).filter(c => c.values.p_external === false).length
    await page.locator('.column[data-column-key="false"] .new-card-button').click()
    await expect.poll(async () => (await readCards(page, id)).filter(c => c.values.p_external === false).length).toBe(before + 1)
})

test('option rename keeps custom column order', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_status')
    await page.locator('.column[data-column-key="Shipped"] .column-header').dragTo(page.locator('.column[data-column-key="Not started"] .column-header'))
    await expect.poll(async () => (await readBoard(page, id)).properties.p_status.columnOrder.length).toBeGreaterThan(0)
    const order = (await readBoard(page, id)).properties.p_status.columnOrder
    const index = order.indexOf('Shipped')
    expect(index).toBeGreaterThanOrEqual(0)
    await expect.poll(async () => page.evaluate(() => window.app.getProperty('p_status').columnOrder.length)).toBeGreaterThan(0)
    await openEditor(page, 'r05', 'Status')
    await page.locator('#optionsList input[type="text"]').nth(4).fill('Done')
    await page.locator('#savePropertyBtn').click()
    await expect.poll(async () => (await readBoard(page, id)).properties.p_status.columnOrder[index]).toBe('Done')
})

test('new card text fields start empty', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await page.locator('#newCardBtn').click()
    await expect(page.locator('#cardDrawer')).toBeVisible()
    const input = field(page, 'Success metric').locator('input')
    await expect(input).toHaveValue('')
    await input.fill('Activation +5%')
    await input.blur()
    const cardId = await page.evaluate(() => window.app.currentCardId)
    await expect.poll(async () => (await readCards(page, id)).find(c => c.id === cardId)?.values?.p_metric).toBe('Activation +5%')
})
