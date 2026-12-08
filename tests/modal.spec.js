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

test('description has no label and no border until focused', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r01')
    await expect(page.locator('.card-description-label')).toHaveCount(0)
    const description = page.locator('#cardDescription')
    const borderColor = () => description.evaluate(el => getComputedStyle(el).borderTopColor)
    expect(await borderColor()).toBe('rgba(0, 0, 0, 0)')
    await description.focus()
    await expect.poll(borderColor).not.toBe('rgba(0, 0, 0, 0)')
})

test('property label column is 120px wide', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await openCard(page, 'r01')
    const columns = await page.locator('#cardPropertiesContainer .property-field').first().evaluate(el => getComputedStyle(el).gridTemplateColumns)
    expect(columns.split(' ')[0]).toBe('120px')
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
