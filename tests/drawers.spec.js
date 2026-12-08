import { test, expect } from '@playwright/test'
import { cleanupBoards } from './helpers.js'
import { createSampleBoard, openBoard, setGroup, openCard, field } from './board-helpers.js'

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })

const box = page => async selector => {
    const drawer = page.locator(selector)
    await drawer.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    return drawer.boundingBox()
}
const viewportWidth = page => page.viewportSize().width

const openMenuItem = async (page, name) => {
    await page.locator('.dropdown > .btn').hover()
    await page.getByRole('button', { name }).click()
}

const openSampleCard = async page => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r01')
    return id
}

const openEditorFromCard = async page => {
    await field(page, 'Status').locator('.property-field-label').click()
    await expect(page.locator('#propertyEditorDrawer')).toBeVisible()
}

test('card drawer opens on the left', async ({ page }) => {
    await openSampleCard(page)
    const card = await box(page)('#cardDrawer')
    expect(card.x).toBeLessThanOrEqual(1)
    expect(card.x + card.width).toBeLessThan(viewportWidth(page) * 0.75)
})

test('property editor opens on the right while the card stays open', async ({ page }) => {
    await openSampleCard(page)
    await openEditorFromCard(page)
    const editor = await box(page)('#propertyEditorDrawer')
    expect(Math.abs(editor.x + editor.width - viewportWidth(page))).toBeLessThanOrEqual(1)
    await expect(page.locator('#cardDrawer')).toBeVisible()
})

test('add a property opens on the right and replaces property visibility', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await openMenuItem(page, 'Property visibility...')
    await expect(page.locator('#settingsDrawer')).toBeVisible()
    // The overlay covers the toolbar while a drawer is open, so switch right-side drawers directly
    await page.evaluate(() => window.app.openPropertyNameDrawer())
    await expect(page.locator('#propertyNameDrawer')).toBeVisible()
    await expect(page.locator('#settingsDrawer')).toBeHidden()
    const drawer = await box(page)('#propertyNameDrawer')
    expect(Math.abs(drawer.x + drawer.width - viewportWidth(page))).toBeLessThanOrEqual(1)
    await expect(page.locator('#newPropertyNameInput')).toBeFocused()
})

test('import confirmation is a right drawer with three choices', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await page.evaluate(() => window.app.showImportConfirmation(new File(['{}'], 'board.json', { type: 'application/json' })))
    const drawer = page.locator('#importDrawer')
    await expect(drawer).toBeVisible()
    const position = await box(page)('#importDrawer')
    expect(Math.abs(position.x + position.width - viewportWidth(page))).toBeLessThanOrEqual(1)
    for (const name of ['Cancel', 'Download current & import', 'Import without backup']) {
        await expect(drawer.getByRole('button', { name, exact: true })).toBeVisible()
    }
    await drawer.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(drawer).toBeHidden()
})

test('Escape closes the most recent drawer first', async ({ page }) => {
    await openSampleCard(page)
    await openEditorFromCard(page)
    await page.keyboard.press('Escape')
    await expect(page.locator('#propertyEditorDrawer')).toBeHidden()
    await expect(page.locator('#cardDrawer')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('#cardDrawer')).toBeHidden()
})

test('clicking the overlay closes the most recent drawer first', async ({ page }) => {
    await openSampleCard(page)
    await openEditorFromCard(page)
    const card = await box(page)('#cardDrawer')
    const editor = await box(page)('#propertyEditorDrawer')
    const gap = { x: (card.x + card.width + editor.x) / 2, y: 300 }
    await page.mouse.click(gap.x, gap.y)
    await expect(page.locator('#propertyEditorDrawer')).toBeHidden()
    await expect(page.locator('#cardDrawer')).toBeVisible()
    await page.mouse.click(gap.x, gap.y)
    await expect(page.locator('#cardDrawer')).toBeHidden()
})

test('the dimming overlay shows only while a drawer is open', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    const overlay = page.locator('#drawerOverlay')
    await expect(overlay).toBeHidden()
    await openCard(page, 'r01')
    await expect(overlay).toBeVisible()
    expect(await overlay.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
    await page.locator('#closeCardBtn').click()
    await expect(overlay).toBeHidden()
})

test('MicroModal is not loaded', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    expect(await page.evaluate(() => typeof window.MicroModal)).toBe('undefined')
})
