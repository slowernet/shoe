import { test, expect } from '@playwright/test'
import { USERS, signInAs, createTestBoard, readBoard, updateBoardDoc, deleteBoardTree, cleanupBoards, newPage, closeContexts } from './helpers.js'
import { createSampleBoard, openBoard } from './board-helpers.js'

const NO_ACCESS = "You don't have access to this board"
const CLAIM_PROMPT = 'Claim this board? Only you will have access until you invite others.'

test.afterEach(async ({ page }) => {
    await closeContexts()
    await cleanupBoards(page)
})

test('non-member sees no access', async ({ page }) => {
    const id = await createTestBoard(page)
    await signInAs(page, USERS.outsider, `/b/${id}`)
    await expect(page.getByText(NO_ACCESS)).toBeVisible()
    await expect(page.locator('#app')).toBeHidden()
    await page.getByRole('button', { name: 'Back to your boards' }).click()
    await page.waitForURL(url => url.pathname === '/')
    await expect(page.locator('#startScreen')).toBeVisible()
})

test('opening an ownerless board claims it', async ({ page, browser }) => {
    const id = await createTestBoard(page, { owner: null })
    let prompt
    page.once('dialog', dialog => { prompt = dialog.message(); dialog.accept() })
    await signInAs(page, USERS.owner, `/b/${id}`)
    await expect(page.locator('#banner')).toHaveText('You now own this board')
    expect(prompt).toBe(CLAIM_PROMPT)
    await expect(page.locator('#app')).toBeVisible()
    const board = await readBoard(page, id)
    expect(board).toMatchObject({ ownerEmail: USERS.owner, memberEmails: [USERS.owner] })
    expect(board).not.toHaveProperty('name')

    const other = await newPage(browser)
    await signInAs(other, USERS.outsider, `/b/${id}`)
    await expect(other.getByText(NO_ACCESS)).toBeVisible()
})

test('removed member is shown no access', async ({ page }) => {
    const id = await createTestBoard(page, { members: [USERS.owner, USERS.editor] })
    await openBoard(page, id, { as: USERS.editor })
    await updateBoardDoc(page, id, { memberEmails: [USERS.owner] })
    await expect(page.getByText(NO_ACCESS)).toBeVisible()
    await expect(page.locator('#app')).toBeHidden()
})

test('board deleted while open shows Board not found', async ({ page }) => {
    const id = await createSampleBoard(page)
    await updateBoardDoc(page, id, { memberEmails: [USERS.owner, USERS.editor] })
    await openBoard(page, id, { as: USERS.editor })
    await deleteBoardTree(page, id)
    await expect(page.getByText('Board not found')).toBeVisible()
    await page.waitForTimeout(3000)
    await expect(page.getByText('Board not found')).toBeVisible()
    await expect(page.getByText(NO_ACCESS)).toBeHidden()
})

test('missing board shows Board not found', async ({ page }) => {
    await signInAs(page, USERS.owner)
    const id = await page.evaluate(async () => (await import('/store.js')).newBoardId())
    await page.goto(`/b/${id}`)
    await expect(page.getByText('Board not found')).toBeVisible()
    await expect(page.getByText(NO_ACCESS)).toBeHidden()
})

test('declining the claim leaves the board ownerless and returns to the list', async ({ page }) => {
    const id = await createTestBoard(page, { owner: null })
    page.once('dialog', dialog => dialog.dismiss())
    await signInAs(page, USERS.owner, `/b/${id}`)
    await page.waitForURL(url => url.pathname === '/')
    await expect(page.locator('#startScreen')).toBeVisible()
    expect(await readBoard(page, id)).not.toHaveProperty('ownerEmail')
})

test('only network errors retry the board read', async ({ page }) => {
    await page.goto('/')
    const results = await page.evaluate(async () => {
        const { isNetworkError } = await import('/utils.js')
        return ['unavailable', 'deadline-exceeded', 'unauthenticated', 'resource-exhausted', 'failed-precondition', undefined].map(code => isNetworkError({ code }))
    })
    expect(results).toEqual([true, true, false, false, false, false])
})

test('unreachable server keeps loading and retries', async ({ page }) => {
    const id = await createTestBoard(page)
    await signInAs(page, USERS.owner)
    await page.route('https://firestore.googleapis.com/**', r => r.abort())
    await page.goto(`/b/${id}`)
    await expect(page.getByText('Loading board...')).toBeVisible()
    await expect(page.locator('#banner')).toHaveText('Offline, editing paused', { timeout: 20000 })
    await expect(page.getByText('Board not found')).toBeHidden()
    await expect(page.getByText(NO_ACCESS)).toBeHidden()
    await expect(page.getByText('Loading board...')).toBeVisible()
    await page.unroute('https://firestore.googleapis.com/**')
    await page.evaluate(() => dispatchEvent(new Event('online')))
    await expect(page.locator('#app')).toBeVisible({ timeout: 20000 })
})
