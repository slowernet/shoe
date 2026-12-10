import { test, expect } from '@playwright/test'
import { USERS, createTestBoard, readBoard, readCards, updateBoardDoc, cleanupBoards, closeContexts, newPage, signInAs } from './helpers.js'
import { openBoard, openCard, createSampleBoard, setGroup } from './board-helpers.js'

const row = (page, id) => page.locator(`#boardList a[href="/b/${id}"]`)

test.afterEach(async ({ page }) => {
    await closeContexts()
    await cleanupBoards(page)
})

test('board name edit persists and shows in the list', async ({ page }) => {
    const id = await createTestBoard(page, { name: 'Old name' })
    await openBoard(page, id)
    await expect(page.locator('#boardName')).toHaveText('Old name')
    await page.locator('#boardName').click()
    await page.locator('#boardNameInput').fill('Roadmap Q1')
    await page.locator('#boardNameInput').press('Enter')
    await expect(page.locator('#boardName')).toHaveText('Roadmap Q1')
    await expect.poll(async () => (await readBoard(page, id)).name).toBe('Roadmap Q1')
    await page.goto('/')
    await expect(row(page, id)).toContainText('Roadmap Q1')
})

test('empty board name reverts', async ({ page }) => {
    const id = await createTestBoard(page, { name: 'Keep me' })
    await openBoard(page, id)
    await page.locator('#boardName').click()
    await page.locator('#boardNameInput').fill('   ')
    await page.locator('#boardNameInput').blur()
    await expect(page.locator('#boardName')).toHaveText('Keep me')
    expect((await readBoard(page, id)).name).toBe('Keep me')
})

test('escape cancels a board name edit', async ({ page }) => {
    const id = await createTestBoard(page, { name: 'Keep me' })
    await openBoard(page, id)
    await page.locator('#boardName').click()
    await page.locator('#boardNameInput').fill('Discarded')
    await page.locator('#boardNameInput').press('Escape')
    await expect(page.locator('#boardName')).toHaveText('Keep me')
    await page.waitForTimeout(500)
    expect((await readBoard(page, id)).name).toBe('Keep me')
})

test('a rename finished while offline keeps the saved name', async ({ page, context }) => {
    const id = await createTestBoard(page, { name: 'Keep me' })
    await openBoard(page, id)
    await page.locator('#boardName').click()
    await page.locator('#boardNameInput').fill('Never saved')
    await context.setOffline(true)
    await expect(page.locator('#banner')).toHaveText('Offline, editing paused', { timeout: 5000 })
    // A pending server snapshot can briefly set the app online again after the offline event
    await expect.poll(() => page.evaluate(() => Object.values(window.app.latestFromCache).every(Boolean))).toBe(true)
    await page.locator('#boardNameInput').press('Enter')
    await expect(page.locator('#boardName')).toHaveText('Keep me')
    await context.setOffline(false)
    expect((await readBoard(page, id)).name).toBe('Keep me')
})

test('unnamed board shows a date-based fallback name', async ({ page }) => {
    const id = await createTestBoard(page, { name: null, createdAt: new Date(2026, 11, 8, 17, 32) })
    await openBoard(page, id)
    await expect(page.locator('#boardName')).toHaveText('Untitled - 2026-12-08 17:32')
    await page.goto('/')
    await expect(row(page, id)).toContainText('Untitled - 2026-12-08 17:32')
})

test('only the owner sees Delete board', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor] })
    await openBoard(page, id)
    await page.locator('.dropdown > .btn').hover()
    await expect(page.locator('#deleteBoardBtn')).toBeVisible()

    await openBoard(page, id, { as: USERS.editor })
    await page.locator('.dropdown > .btn').hover()
    await expect(page.locator('#deleteAllCardsBtn')).toBeVisible()
    await expect(page.locator('#deleteBoardBtn')).toBeHidden()
})

const openShare = async page => {
    await page.locator('.dropdown > .btn').hover()
    await page.locator('#shareBtn').click()
    await expect(page.locator('#shareDrawer')).toBeVisible()
}
const memberRow = (page, email) => page.locator('#shareMemberList .share-member', { hasText: email })
const invite = async (page, email) => {
    await page.locator('#inviteEmail').fill(email)
    await page.locator('#inviteBtn').click()
}

test('invite gives access', async ({ page, browser }) => {
    const id = await createSampleBoard(page)
    await openBoard(page, id)
    await openShare(page)
    await invite(page, USERS.editor)
    await expect(memberRow(page, USERS.editor)).toBeVisible()
    await expect.poll(async () => (await readBoard(page, id)).memberEmails).toEqual([USERS.owner, USERS.editor])

    const editor = await newPage(browser)
    await signInAs(editor, USERS.editor)
    await expect(editor.locator(`#boardList a[href="/b/${id}"]`)).toBeVisible()
    await editor.locator(`#boardList a[href="/b/${id}"]`).click()
    await expect(editor.locator('#app')).toBeVisible()
    await setGroup(editor, 'p_horizon')
    const cardId = await editor.locator('.card').first().getAttribute('data-record-id')
    await openCard(editor, cardId)
    await editor.locator('#cardTitle').fill('Edited by editor')
    await editor.locator('#cardTitle').dispatchEvent('change')
    await expect.poll(async () => (await readCards(page, id)).find(c => c.id === cardId).title).toBe('Edited by editor')
})

test('remove takes access away', async ({ page, browser }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor] })
    const editor = await newPage(browser)
    await signInAs(editor, USERS.editor)
    await expect(editor.locator(`#boardList a[href="/b/${id}"]`)).toBeVisible()

    await openBoard(page, id)
    await openShare(page)
    await memberRow(page, USERS.editor).locator('.share-remove').click()
    await expect(memberRow(page, USERS.editor)).toHaveCount(0)
    await expect.poll(async () => (await readBoard(page, id)).memberEmails).toEqual([USERS.owner])

    await editor.reload()
    await expect(editor.locator('#boardList .board-list-item, #boardList .board-list-message').first()).toBeVisible()
    await expect(editor.locator(`#boardList a[href="/b/${id}"]`)).toHaveCount(0)
})

test('invalid and duplicate invites write nothing', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor] })
    await openBoard(page, id)
    await openShare(page)
    for (const bad of ['bob', 'a@', '@b', 'a@b@c', 'alice @example.com', 'a@b', 'alice@example.com bob']) {
        await invite(page, bad)
        await expect(page.locator('#inviteError')).toHaveText('Enter a valid email address')
    }
    await invite(page, '  Shoe-Test-Editor@Example.com ')
    await expect(page.locator('#inviteError')).toBeHidden()
    await page.waitForTimeout(1000)
    expect((await readBoard(page, id)).memberEmails).toEqual([USERS.owner, USERS.editor])
    await expect(page.locator('#shareMemberList .share-member')).toHaveCount(2)
})

// Simulates a second tab: the app's member list is stale when the owner invites or removes
const makeStale = (page, memberEmails) => page.evaluate(memberEmails => { window.app.board = { ...window.app.board, memberEmails } }, memberEmails)

test('inviting from a stale member list keeps members added elsewhere', async ({ page }) => {
    const id = await createTestBoard(page)
    await openBoard(page, id)
    await updateBoardDoc(page, id, { memberEmails: [USERS.owner, USERS.editor] })
    await expect.poll(() => page.evaluate(() => window.app.board.memberEmails.length)).toBe(2)
    await makeStale(page, [USERS.owner])
    await openShare(page)
    await invite(page, USERS.outsider)
    await expect.poll(async () => (await readBoard(page, id)).memberEmails).toEqual([USERS.owner, USERS.editor, USERS.outsider])
})

test('removing from a stale member list does not restore members removed elsewhere', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor, USERS.outsider] })
    await openBoard(page, id)
    await openShare(page)
    await updateBoardDoc(page, id, { memberEmails: [USERS.owner, USERS.editor] })
    await expect.poll(() => page.evaluate(() => window.app.board.memberEmails.length)).toBe(2)
    await makeStale(page, [USERS.owner, USERS.editor, USERS.outsider])
    await page.evaluate(editor => window.app.removeMember(editor), USERS.editor)
    await expect.poll(async () => (await readBoard(page, id)).memberEmails).toEqual([USERS.owner])
})

test('editors see the member list read-only', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor] })
    await openBoard(page, id, { as: USERS.editor })
    await openShare(page)
    await expect(memberRow(page, USERS.owner)).toContainText('Owner')
    await expect(memberRow(page, USERS.editor)).toBeVisible()
    await expect(memberRow(page, USERS.editor)).not.toContainText('Owner')
    await expect(page.locator('#inviteEmail')).toBeHidden()
    await expect(page.locator('#inviteBtn')).toBeHidden()
    await expect(page.locator('#shareDrawer .share-remove')).toHaveCount(0)
})
