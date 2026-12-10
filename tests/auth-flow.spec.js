import { test, expect } from '@playwright/test'
import { USERS, signInAs, createTestBoard, readBoard, trackBoard, defaultBoardName, cleanupBoards } from './helpers.js'

const PATTERN = /\/b\/([a-z0-9]{5}(?:-[a-z0-9]{5}){3})$/
const signInButton = page => page.getByRole('button', { name: 'Sign in with Google' })
const row = (page, id) => page.locator(`#boardList a[href="/b/${id}"]`)

test.afterEach(async ({ page }) => { await cleanupBoards(page) })

test('signed out sees the sign-in screen', async ({ page }) => {
    const id = await createTestBoard(page)
    for (const path of ['/', `/b/${id}`]) {
        await page.goto(path)
        await expect(signInButton(page)).toBeVisible()
        await expect(page.locator('#app')).toBeHidden()
        await expect(page.locator('#startScreen')).toBeHidden()
    }
})

test('board list shows own and shared boards only', async ({ page }) => {
    const suffix = Math.random().toString(36).slice(2, 8)
    const a = await createTestBoard(page, { name: `Own ${suffix}`, createdAt: new Date(2026, 0, 1) })
    const b = await createTestBoard(page, { name: `Shared ${suffix}`, owner: USERS.outsider, members: [USERS.outsider, USERS.owner], createdAt: new Date(2026, 0, 2) })
    const c = await createTestBoard(page, { name: `Other ${suffix}`, owner: USERS.outsider })
    await signInAs(page, USERS.owner)
    await expect(row(page, a)).toBeVisible()
    await expect(row(page, a)).toContainText(`Own ${suffix}`)
    await expect(row(page, a)).not.toContainText(USERS.owner)
    await expect(row(page, b)).toContainText(`Shared ${suffix}`)
    await expect(row(page, b)).toContainText(USERS.outsider)
    await expect(row(page, c)).toHaveCount(0)
    const hrefs = await page.locator('#boardList a').evaluateAll(links => links.map(l => l.getAttribute('href')))
    expect(hrefs.indexOf(`/b/${b}`)).toBeLessThan(hrefs.indexOf(`/b/${a}`))
})

test('new board is owned by the creator', async ({ page }) => {
    await signInAs(page, USERS.owner)
    const before = new Date()
    await page.getByRole('button', { name: 'New board' }).click()
    await page.waitForURL(PATTERN)
    const after = new Date()
    const id = page.url().match(PATTERN)[1]
    trackBoard(id)
    const board = await readBoard(page, id)
    expect([defaultBoardName(before), defaultBoardName(after)]).toContain(board.name)
    expect(board).toMatchObject({ ownerEmail: USERS.owner, memberEmails: [USERS.owner] })
})

test('sign out returns to the sign-in screen', async ({ page }) => {
    await signInAs(page, USERS.owner)
    await expect(page.locator('#startScreen')).toContainText(USERS.owner)
    await page.locator('#startScreen').getByRole('button', { name: 'Sign out' }).click()
    await expect(signInButton(page)).toBeVisible()

    const id = await createTestBoard(page)
    await signInAs(page, USERS.owner, `/b/${id}`)
    await expect(page.locator('#app')).toBeVisible()
    await page.locator('.dropdown > .btn').hover()
    await expect(page.locator('.dropdown-menu')).toContainText(USERS.owner)
    await page.locator('#signOutBtn').click()
    await expect(signInButton(page)).toBeVisible()
})

test('signing out in another page reloads this one', async ({ page }) => {
    await signInAs(page, USERS.owner)
    const second = await page.context().newPage()
    await signInAs(second, USERS.owner)
    await second.evaluate(async () => (await import('/auth.js')).signOut()).catch(() => {})
    await expect(signInButton(page)).toBeVisible()
    await expect(page.locator('#startScreen')).toBeHidden()
    await second.close()
})

test('sign-in error messages', async ({ page }) => {
    await page.goto('/')
    await expect(signInButton(page)).toBeVisible()
    const cases = [
        [{ code: 'auth/popup-closed-by-user' }, 'Sign-in was cancelled'],
        [{ code: 'auth/cancelled-popup-request' }, 'Sign-in was cancelled'],
        [{ code: 'auth/popup-blocked' }, 'Allow pop-ups to sign in'],
        [{ code: 'auth/internal-error', message: 'boom' }, "Couldn't sign in: boom"]
    ]
    for (const [error, text] of cases) {
        await page.evaluate(error => window.app.showSignInError(error), error)
        await expect(page.locator('#signInScreen')).toContainText(text)
    }
    await expect(signInButton(page)).toBeVisible()
})
