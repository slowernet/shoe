import { test, expect } from '@playwright/test'
import { readBoard, readCards, cleanupBoards } from './helpers.js'
import { createSampleBoard, openBoard, setGroup, field, openCard, openEditor } from './board-helpers.js'

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })

const storedCard = async (page, id, cardId) => (await readCards(page, id)).find(c => c.id === cardId)

const openMenuItem = async (page, name) => {
    await page.locator('.dropdown > .btn').hover()
    await page.getByRole('button', { name }).click()
}

const optionRow = async (page, value) => {
    const rows = page.locator('#optionsList .option-item')
    const index = await rows.locator('input[type="text"]').evaluateAll((inputs, value) => inputs.findIndex(i => i.value === value), value)
    expect(index, value).toBeGreaterThanOrEqual(0)
    return rows.nth(index)
}

test('deleting a card from its drawer removes it once confirmed', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')

    await openCard(page, 'r02')
    page.once('dialog', dialog => dialog.dismiss())
    await page.locator('#deleteCardBtn').click()
    await expect(page.locator('#cardDrawer')).toBeVisible()
    await expect(page.locator('.card[data-record-id="r02"]')).toHaveCount(1)
    expect(await page.evaluate(() => Boolean(window.app.getRecord('r02')))).toBe(true)
    await page.locator('#closeCardBtn').click()

    await openCard(page, 'r01')
    page.once('dialog', dialog => dialog.accept())
    await page.locator('#deleteCardBtn').click()
    await expect(page.locator('#cardDrawer')).toBeHidden()
    await expect.poll(async () => storedCard(page, id, 'r01')).toBeUndefined()
    await expect(page.locator('.card[data-record-id="r01"]')).toHaveCount(0)
})

test('changing a property type converts card values', async ({ page }) => {
    const id = await createSampleBoard(page, {
        extraProperties: { p_score: { name: 'Score', type: 'text', order: 20, options: [], optionColors: {}, columnOrder: [] } },
        extraValues: { r01: { p_score: '3' }, r02: { p_score: 'high' } }
    })
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')

    await openEditor(page, 'r01', 'Score')
    await page.locator('#propertyTypeSelect').selectOption('number')
    await page.locator('#savePropertyBtn').click()
    await expect.poll(async () => (await readBoard(page, id)).properties.p_score.type).toBe('number')
    await expect.poll(async () => (await storedCard(page, id, 'r01')).values.p_score).toBe(3)
    expect((await storedCard(page, id, 'r02')).values.p_score).toBeNull()

    await field(page, 'Status').locator('.property-field-label').click()
    await expect(page.locator('#propertyEditorDrawer')).toBeVisible()
    await page.locator('#propertyTypeSelect').selectOption('multi-select')
    await page.locator('#savePropertyBtn').click()
    await expect.poll(async () => (await readBoard(page, id)).properties.p_status.type).toBe('multi-select')
    await expect.poll(async () => (await storedCard(page, id, 'r01')).values.p_status).toEqual(['Shipped'])
})

test('removing and adding options updates the property and its cards', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')

    await openEditor(page, 'r01', 'Status')
    await (await optionRow(page, 'Shipped')).getByRole('button', { name: 'Delete option' }).click()
    await page.locator('#addOptionBtn').click()
    await expect(page.locator('#optionsList .option-item:last-child input[type="text"]')).toBeFocused()
    await page.locator('#optionsList .option-item:last-child input[type="text"]').fill('Review')
    await page.locator('#savePropertyBtn').click()

    await expect.poll(async () => (await readBoard(page, id)).properties.p_status.options).toEqual(['Not started', 'Discovery', 'In progress', 'Blocked', 'Review'])
    await expect.poll(async () => (await readCards(page, id)).filter(c => c.values.p_status === 'Shipped').length).toBe(0)
    for (const cardId of ['r01', 'r02', 'r03', 'r04']) {
        expect((await storedCard(page, id, cardId)).values.p_status, cardId).toBeNull()
    }
    expect((await storedCard(page, id, 'r05')).values.p_status).toBe('In progress')
})

test('number, checkbox and date fields save typed values', async ({ page }) => {
    const id = await createSampleBoard(page, {
        extraProperties: { p_points: { name: 'Points', type: 'number', order: 20, options: [], optionColors: {}, columnOrder: [] } }
    })
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r03')

    const points = field(page, 'Points').locator('input')
    await points.fill('7')
    await points.blur()
    await expect.poll(async () => (await storedCard(page, id, 'r03')).values.p_points).toBe(7)
    await points.fill('')
    await points.blur()
    await expect.poll(async () => (await storedCard(page, id, 'r03')).values.p_points).toBeNull()

    await field(page, 'Customer-facing').locator('input').click()
    await expect.poll(async () => (await storedCard(page, id, 'r03')).values.p_external).toBe(true)

    const date = field(page, 'Target date').locator('input')
    await date.fill('2027-02-03')
    await date.blur()
    await expect.poll(async () => (await storedCard(page, id, 'r03')).values.p_target).toBe('2027-02-03')
})

test('reordering cards within a column saves their positions', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    const doneOrder = p => p.locator('.cards-list[data-column-key="Done"] .card').evaluateAll(cards => cards.map(c => c.dataset.recordId))
    expect(await doneOrder(page)).toEqual(['r01', 'r02', 'r03', 'r04'])

    const from = await page.locator('.card[data-record-id="r02"] .card-title').boundingBox()
    const target = await page.locator('.card[data-record-id="r01"]').boundingBox()
    await page.mouse.move(from.x + 10, from.y + 5)
    await page.mouse.down()
    await page.mouse.move(from.x + 10, target.y + 10, { steps: 10 })
    await page.mouse.up()
    await expect.poll(async () => {
        const cards = (await readCards(page, id)).filter(c => c.values.p_horizon === 'Done')
        return cards.sort((a, b) => a.position - b.position).map(c => c.id)
    }).toEqual(['r02', 'r01', 'r03', 'r04'])

    await page.reload()
    await expect(page.locator('#app')).toBeVisible()
    await expect.poll(() => doneOrder(page)).toEqual(['r02', 'r01', 'r03', 'r04'])
})

test('Delete all cards removes every card once confirmed', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    page.once('dialog', dialog => dialog.accept())
    await openMenuItem(page, 'Delete all cards...')
    await expect.poll(async () => (await readCards(page, id)).length).toBe(0)
    expect((await readBoard(page, id)).exists).toBe(true)
})

test('Duplicate copies a property with its options', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openEditor(page, 'r01', 'Status')
    await page.locator('#duplicatePropertyBtn').click()
    await expect(page.locator('#propertyEditorDrawer')).toBeHidden()

    await expect.poll(async () => Object.values((await readBoard(page, id)).properties).some(p => p.name === 'Status (copy)')).toBe(true)
    const properties = Object.values((await readBoard(page, id)).properties)
    const original = properties.find(p => p.name === 'Status')
    const copy = properties.find(p => p.name === 'Status (copy)')
    expect(copy.type).toBe('select')
    expect(copy.options).toEqual(original.options)
    expect(copy.optionColors).toEqual(original.optionColors)
})
