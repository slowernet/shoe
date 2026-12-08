import { readFileSync } from 'node:fs'
import { expect } from '@playwright/test'
import { USERS, signInAs, createTestBoard } from './helpers.js'

export const sample = () => JSON.parse(readFileSync(new URL('./fixtures/roadmap.json', import.meta.url)))

export const storedProperties = (schema, extra = {}) => ({
    ...Object.fromEntries(schema.map((p, i) => {
        const stored = { name: p.name, type: p.type, order: p.order ?? i, options: p.options ?? [], optionColors: p.optionColors ?? {}, columnOrder: p.columnOrder ?? [] }
        return [p.id, p.isTitle ? { ...stored, isTitle: true } : stored]
    })),
    ...extra
})

export const storedCards = records => records.map(({ id, title, description, position, values }) => ({ id, title, description: description ?? '', position: position ?? 0, values }))

export const createSampleBoard = async (page, { cardCount = 5, extraProperties = {}, extraValues = {} } = {}) => {
    const { schema, records } = sample()
    const cards = storedCards(records.slice(0, cardCount)).map(c => ({ ...c, values: { ...c.values, ...(extraValues[c.id] ?? {}) } }))
    return createTestBoard(page, { properties: storedProperties(schema, extraProperties), cards })
}

// signInAs navigates to the board and signs in only when the page is not already signed in as `as`
export const openBoard = async (page, id, { as = USERS.owner } = {}) => {
    await signInAs(page, as, `/b/${id}`)
    await expect(page.locator('#app')).toBeVisible()
}

export const setGroup = (page, propertyId) => page.locator('#groupBySelect').selectOption(propertyId)

export const field = (page, name) => page.locator('#cardPropertiesContainer .property-field', { has: page.locator('.property-field-label', { hasText: new RegExp(`^${name}$`) }) })

export const openCard = async (page, cardId) => {
    await page.locator(`.card[data-record-id="${cardId}"] .card-title`).click()
    await expect(page.locator('#cardDrawer')).toBeVisible()
}

export const openEditor = async (page, cardId, propertyName) => {
    await openCard(page, cardId)
    await field(page, propertyName).locator('.property-field-label').click()
    await expect(page.locator('#propertyEditorDrawer')).toBeVisible()
}

export const record = (page, id) => page.evaluate(id => window.app.getRecord(id), id)

export const importJSON = (page, data) => page.evaluate(text => window.app.loadFromFile(new File([text], 'import.json', { type: 'application/json' })), JSON.stringify(data))

export const dragCard = async (page, cardId, toColumn) => {
    const from = await page.locator(`.card[data-record-id="${cardId}"] .card-title`).boundingBox()
    const to = await page.locator(`.cards-list[data-column-key="${toColumn}"]`).boundingBox()
    await page.mouse.move(from.x + 10, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + 20, { steps: 10 })
    await page.mouse.up()
}
