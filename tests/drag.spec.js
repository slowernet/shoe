import { test, expect } from '@playwright/test'
import { readCards, cleanupBoards } from './helpers.js'
import { createSampleBoard, openBoard, setGroup, dragCard } from './board-helpers.js'

test.beforeEach(async ({ page }) => { await page.goto('/') })
test.afterEach(async ({ page }) => { await cleanupBoards(page) })


test('dragging from the card body moves the card', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await dragCard(page, 'r01', 'Now')
    await expect(page.locator('.cards-list[data-column-key="Now"] .card[data-record-id="r01"]')).toBeVisible()
    await expect.poll(async () => (await readCards(page, id)).find(c => c.id === 'r01').values.p_horizon).toBe('Now')
})

test('dragging a card selects no text and does not open it', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await dragCard(page, 'r01', 'Now')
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

const startDragByTitle = async (page, cardId) => {
    const from = await page.locator(`.card[data-record-id="${cardId}"] .card-title`).boundingBox()
    await page.mouse.move(from.x + 10, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y + from.height / 2 + 60, { steps: 10 })
}

const draggedCardStyle = page => page.evaluate(() => {
    const el = document.querySelector('.card-dragging')
    if (!el) return null
    const style = getComputedStyle(el)
    return { animation: style.animationName, rotate: style.rotate, origin: style.transformOrigin, duration: style.animationDuration, delay: style.animationDelay, direction: style.animationDirection, easing: style.animationTimingFunction, width: el.offsetWidth, height: el.offsetHeight }
})

test('dragged card tilts and rocks', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await startDragByTitle(page, 'r01')
    const style = await draggedCardStyle(page)
    await page.mouse.up()
    expect(style).not.toBeNull()
    expect(style.animation).toBe('card-rock')
    expect(style.rotate).not.toBe('none')
    expect(style.duration).toBe('0.45s')
    expect(style.direction).toBe('alternate')
    expect(style.easing).toBe('cubic-bezier(0.37, 0, 0.63, 1)')
    expect(style.delay).toBe('-0.225s')
    const stops = await page.evaluate(() => {
        const rule = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).find(r => r instanceof CSSKeyframesRule && r.name === 'card-rock')
        return [...rule.cssRules].map(k => [k.keyText, k.style.rotate])
    })
    expect(stops).toEqual([['0%', '0.5deg'], ['100%', '3.5deg']])
    const [originX, originY] = style.origin.split(' ').map(parseFloat)
    expect(Math.abs(originX - style.width * 0.5)).toBeLessThan(0.5)
    expect(Math.abs(originY - style.height * 0.1)).toBeLessThan(0.5)
})

test('dragged card tilts without rocking when motion is reduced', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    await startDragByTitle(page, 'r01')
    const style = await draggedCardStyle(page)
    await page.mouse.up()
    expect(style).not.toBeNull()
    expect(style.animation).toBe('none')
    expect(style.rotate).toBe('2deg')
})

test('dragged card follows the pointer and is opaque', async ({ page }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await setGroup(page, 'p_horizon')
    const card = await page.locator('.card[data-record-id="r01"]').boundingBox()
    const start = { x: card.x + 30, y: card.y + 20 }
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 200, start.y + 60, { steps: 8 })
    const clone = await page.evaluate(() => {
        const el = document.querySelector('.card-dragging')
        const box = el.getBoundingClientRect()
        return { centerX: box.left + box.width / 2, centerY: box.top + box.height / 2, opacity: getComputedStyle(el).opacity }
    })
    await page.mouse.up()
    expect(Math.abs(clone.centerX - (card.x + card.width / 2 + 200))).toBeLessThan(15)
    expect(Math.abs(clone.centerY - (card.y + card.height / 2 + 60))).toBeLessThan(15)
    expect(clone.opacity).toBe('1')
})
