import { test, expect } from '@playwright/test'
import { readCards, cleanupBoards } from './helpers.js'
import { createSampleBoard, openBoard, setGroup, field, openCard, openEditor, record } from './board-helpers.js'

let other

const statusButton = (page, name) => field(page, 'Status').getByRole('button', { name, exact: true })

const renameOption = async (page, from, to) => {
    const inputs = page.locator('#optionsList input[type="text"]')
    const index = await inputs.evaluateAll((els, from) => els.findIndex(e => e.value === from), from)
    expect(index).toBeGreaterThanOrEqual(0)
    await inputs.nth(index).fill(to)
    await page.locator('#savePropertyBtn').click()
}

const collectDialogs = page => {
    const messages = []
    page.on('dialog', dialog => {
        messages.push({ type: dialog.type(), message: dialog.message() })
        dialog.accept()
    })
    return messages
}

const bothOnBoard = async (page, id) => {
    await openBoard(page, id)
    await openBoard(other, id)
    await setGroup(page, 'p_horizon')
    await setGroup(other, 'p_horizon')
}

test.beforeEach(async ({ page, browser }) => {
    await page.goto('/')
    other = await (await browser.newContext()).newPage()
})
test.afterEach(async ({ page }) => {
    await other.context().close()
    await cleanupBoards(page)
})

test('focused fields keep unsaved text', async ({ page }) => {
    const id = await createSampleBoard(page)
    await bothOnBoard(page, id)
    await openCard(page, 'r05')
    await openCard(other, 'r05')

    await other.locator('#cardDescription').fill('draft description')
    await statusButton(page, 'Blocked').click()
    await expect(statusButton(other, 'Blocked')).toHaveClass(/checked/)
    await expect(other.locator('#cardDescription')).toHaveValue('draft description')

    const metric = field(other, 'Success metric').locator('input')
    await metric.fill('draft metric')
    await statusButton(page, 'Shipped').click()
    await expect(statusButton(other, 'Shipped')).toHaveClass(/checked/)
    await expect(metric).toHaveValue('draft metric')
    await expect(metric).toBeFocused()
})

test('stale button click uses current record', async ({ page }) => {
    const id = await createSampleBoard(page, { extraValues: { r05: { p_team: null } } })
    await bothOnBoard(page, id)
    await openCard(page, 'r05')
    await openCard(other, 'r05')
    const team = (p, name) => field(p, 'Team').getByRole('button', { name, exact: true })

    await team(other, 'Platform').click()
    await expect.poll(async () => (await record(page, 'r05')).values.p_team).toEqual(['Platform'])
    await team(page, 'Data').click()
    await expect.poll(async () => (await record(other, 'r05')).values.p_team).toEqual(['Platform', 'Data'])
    await team(other, 'Mobile').click()

    await expect.poll(async () => ((await readCards(page, id)).find(c => c.id === 'r05').values.p_team ?? []).sort()).toEqual(['Data', 'Mobile', 'Platform'])
})

test('option rename refreshes open modal', async ({ page }) => {
    const id = await createSampleBoard(page)
    await bothOnBoard(page, id)
    await openCard(other, 'r05')
    await openEditor(page, 'r01', 'Status')
    await renameOption(page, 'In progress', 'Doing')

    await expect(statusButton(other, 'Doing')).toBeVisible()
    await expect(statusButton(other, 'In progress')).toHaveCount(0)
    await expect(other.locator('#cardDrawer')).toBeVisible()
})

test('editor closes on remote change', async ({ page }) => {
    const id = await createSampleBoard(page)
    await bothOnBoard(page, id)
    const dialogs = collectDialogs(other)
    await openEditor(other, 'r05', 'Status')
    await openEditor(page, 'r01', 'Status')
    await renameOption(page, 'Blocked', 'Stuck')

    await expect.poll(() => dialogs.map(d => d.message)).toEqual(['Someone else changed "Status". Reopen it to see their changes.'])
    await expect(other.locator('#propertyEditorDrawer')).toBeHidden()
    await expect.poll(async () => (await readCards(page, id)).map(c => c.values.p_status)).not.toContain('Blocked')
    const statuses = (await readCards(page, id)).map(c => c.values.p_status)
    const expected = (await page.evaluate(() => window.app.records.map(r => r.values.p_status)))
    expect(statuses.sort()).toEqual(expected.sort())
})

test('own save shows no alert', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    const dialogs = collectDialogs(page)

    await openEditor(page, 'r05', 'Status')
    await renameOption(page, 'Shipped', 'Released')
    await expect.poll(async () => (await page.evaluate(() => window.app.getProperty('p_status').options))).toContain('Released')
    await page.locator('#cardDrawer .close-btn').click()

    await openEditor(page, 'r05', 'Effort')
    await page.locator('#deletePropertyBtn').click()
    await expect.poll(async () => page.evaluate(() => !!window.app.getProperty('p_effort'))).toBe(false)
    await page.waitForTimeout(1000)

    expect(dialogs).toEqual([{ type: 'confirm', message: 'Delete property "Effort"?' }])
})

test('editor stays open on unrelated change', async ({ page }) => {
    const id = await createSampleBoard(page)
    await bothOnBoard(page, id)
    const dialogs = collectDialogs(other)
    await openEditor(other, 'r05', 'Status')

    await page.evaluate(() => window.app.addProperty('Extra', 'text'))
    await expect.poll(async () => other.evaluate(() => window.app.schema.some(p => p.name === 'Extra'))).toBe(true)
    await page.evaluate(async id => {
        const store = await import('/store.js')
        await store.updateBoard(id, { 'properties.p_status.columnOrder': ['Shipped', 'Blocked'] })
    }, id)
    await expect.poll(async () => other.evaluate(() => window.app.getProperty('p_status').columnOrder)).toEqual(['Shipped', 'Blocked'])

    await expect(other.locator('#propertyEditorDrawer')).toBeVisible()
    expect(dialogs).toEqual([])
})

test('open card deleted remotely closes modal', async ({ page }) => {
    const id = await createSampleBoard(page)
    await bothOnBoard(page, id)
    await openCard(other, 'r05')
    await page.evaluate(() => window.app.deleteRecord('r05'))
    await expect(other.locator('#cardDrawer')).toBeHidden()
})

test('remote change during drag waits', async ({ page }) => {
    const id = await createSampleBoard(page)
    await bothOnBoard(page, id)
    const handle = other.locator('.card[data-record-id="r01"] .card-drag-handle')
    await other.locator('.card[data-record-id="r01"]').hover()
    const box = await handle.boundingBox()
    await other.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await other.mouse.down()
    await other.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40, { steps: 5 })
    await expect.poll(async () => other.evaluate(() => window.app.dragActive)).toBe(true)

    const titleOf = p => p.locator('.card[data-record-id="r02"] .card-title')
    const before = await titleOf(other).textContent()
    await page.evaluate(() => window.app.updateRecord('r02', { title: 'Changed during drag' }))
    await expect.poll(async () => (await record(other, 'r02')).title).toBe('Changed during drag')
    await other.waitForTimeout(500)
    await expect(titleOf(other)).toHaveText(before)

    await other.mouse.up()
    await expect(titleOf(other)).toHaveText('Changed during drag')
})
