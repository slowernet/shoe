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
})

test('card modal has no add-property button', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r01')
    await expect(page.locator('#cardDrawer').getByRole('button', { name: /add a property/i })).toHaveCount(0)
})

test('description has no label', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r01')
    await expect(page.locator('#cardDrawer').getByText(/^description$/i)).toHaveCount(0)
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
    const options = await status.locator('.select-option').evaluateAll(buttons => buttons.map(b => ({
        name: b.textContent.trim(),
        checked: b.classList.contains('checked'),
        background: b.getAttribute('style') ?? ''
    })))
    expect(options.filter(o => o.checked).map(o => o.name)).toEqual(['In progress'])
    options.filter(o => !o.checked).forEach(o => expect(o.background, o.name).toContain('color-mix'))
    const selected = options.find(o => o.checked)
    expect(selected.background).toContain('background-color')
    expect(selected.background).not.toContain('color-mix')
})

test('menu order and theme entry follow the current theme', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await page.evaluate(() => { if (window.app.theme === 'dark') window.app.toggleTheme() })
    await page.locator('.dropdown > .btn').hover()
    const names = (await page.locator('.dropdown-menu .dropdown-item').allTextContents()).map(t => t.trim())
    expect(names).toEqual(['Property visibility...', 'Add a property...', 'Share board...', 'Copy link', 'Export to JSON', 'Import from JSON', 'Delete all cards...', 'Delete board...', 'Your boards', 'Dark mode', 'Sign out'])
    await page.locator('#themeToggleBtn').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('#themeToggleBtn')).toHaveText('Light mode')
    await page.reload()
    await expect(page.locator('#app')).toBeVisible()
    await expect(page.locator('#themeToggleBtn')).toHaveText('Light mode')
    await page.evaluate(() => window.app.toggleTheme())
    await expect(page.locator('#themeToggleBtn')).toHaveText('Dark mode')
})
