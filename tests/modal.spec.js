import { test, expect } from '@playwright/test'
import { readBoard, cleanupBoards } from './helpers.js'
import { createSampleBoard, openBoard, setGroup, openCard } from './board-helpers.js'

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })

test('add a property from the toolbar menu', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await page.locator('.dropdown > .btn').hover()
    const items = await page.locator('.dropdown-menu .dropdown-item').allTextContents()
    const names = items.map(t => t.trim())
    expect(names.indexOf('Add a property...')).toBe(names.indexOf('Property visibility...') + 1)
    await page.getByRole('button', { name: 'Add a property...' }).click()
    await expect(page.locator('#propertyNameDrawer')).toBeVisible()
    await page.locator('#newPropertyNameInput').fill('Owner')
    await page.locator('#confirmPropertyNameBtn').click()
    await expect.poll(async () => Object.values((await readBoard(page, id)).properties).some(p => p.name === 'Owner')).toBe(true)
    await expect(page.locator('#cardDrawer')).toBeHidden()
})

test('card modal has no add-property button', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r01')
    await expect(page.locator('#cardDrawer').getByText('Add a property')).toHaveCount(0)
})

test('description has no label', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r01')
    await expect(page.locator('.card-description-label')).toHaveCount(0)
})

test('adding a select property from the menu does not reopen a closed card', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r01')
    await page.locator('#closeCardBtn').click()
    await expect(page.locator('#cardDrawer')).toBeHidden()
    await page.locator('.dropdown > .btn').hover()
    await page.getByRole('button', { name: 'Add a property...' }).click()
    await page.locator('#newPropertyNameInput').fill('Stage')
    await page.locator('#newPropertyTypeSelect').selectOption('select')
    await page.locator('#confirmPropertyNameBtn').click()
    await expect(page.locator('#propertyEditorDrawer')).toBeVisible()
    await page.locator('#savePropertyBtn').click()
    await expect(page.locator('#propertyEditorDrawer')).toBeHidden()
    await expect.poll(async () => Object.values((await readBoard(page, id)).properties).some(p => p.name === 'Stage' && p.type === 'select')).toBe(true)
    await expect(page.locator('#cardDrawer')).toBeHidden()
})

test('unselected options are tinted with their colour; the selected one is filled', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r05')
    const status = page.locator('#cardPropertiesContainer .property-field[data-property-id="p_status"]')
    const background = name => status.locator('.select-option', { hasText: name }).evaluate(el => getComputedStyle(el).backgroundColor)
    const plainGrey = await page.evaluate(() => { const probe = document.createElement('div'); probe.style.backgroundColor = 'var(--color-bg-secondary)'; document.body.append(probe); const c = getComputedStyle(probe).backgroundColor; probe.remove(); return c })
    const blocked = await background('Blocked')
    const discovery = await background('Discovery')
    expect(blocked).not.toBe(plainGrey)
    expect(blocked).not.toBe(discovery)
    expect(blocked).not.toBe('rgb(254, 202, 202)')
    const selected = status.locator('.select-option.checked')
    await expect(selected).toHaveText('In progress')
    await expect(selected).toHaveCSS('background-color', 'rgb(165, 243, 252)')
})

