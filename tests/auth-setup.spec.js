import { test, expect } from '@playwright/test'
import { USERS, signInAs, createTestBoard, readBoard, cleanupBoards } from './helpers.js'

test.afterEach(async ({ page }) => { await cleanupBoards(page) })

const claims = page => page.evaluate(async () => {
    const { auth } = await import('/auth.js')
    const { claims } = await auth.currentUser.getIdTokenResult()
    return { email: claims.email, email_verified: claims.email_verified }
})

const pageCurrentEmail = page => page.evaluate(async () => (await import('/auth.js')).currentEmail())

test('custom-token users carry a verified email', async ({ page, browser }) => {
    await signInAs(page, USERS.owner)
    expect(await claims(page)).toEqual({ email: USERS.owner, email_verified: true })

    const other = await (await browser.newContext()).newPage()
    await signInAs(other, USERS.unverified)
    expect(await claims(other)).toEqual({ email: USERS.unverified, email_verified: false })
    await other.context().close()
})

test('auth.js maps users and reports sign-in changes', async ({ page }) => {
    await page.goto('/')
    const mapped = await page.evaluate(async () => {
        const { toAppUser } = await import('/auth.js')
        return [toAppUser({ email: 'Mixed.Case@Example.COM', displayName: 'X', photoURL: null }), toAppUser(null)]
    })
    expect(mapped).toEqual([{ email: 'mixed.case@example.com', name: 'X', photoURL: null }, null])

    await signInAs(page, USERS.owner)
    const signedIn = await page.evaluate(async () => {
        const { onUserChange, currentEmail } = await import('/auth.js')
        const first = await new Promise(resolve => { const stop = onUserChange(user => { stop(); resolve(user) }) })
        return { email: first?.email, current: currentEmail() }
    })
    expect(signedIn).toEqual({ email: USERS.owner, current: USERS.owner })

    // The app reloads on sign-out, so the callback reports through an exposed function that survives the reload
    const seen = []
    await page.exposeFunction('reportUser', user => seen.push(user))
    await page.evaluate(async () => {
        const { onUserChange, signOut } = await import('/auth.js')
        onUserChange(user => window.reportUser(user))
        await signOut()
    }).catch(() => {})
    await expect.poll(() => seen.at(-1)).toBeNull()
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
    expect(await pageCurrentEmail(page)).toBeNull()
})

test('admin helpers write ownership fields', async ({ page }) => {
    await page.goto('/')
    const named = await createTestBoard(page, { createdAt: new Date(2026, 11, 8, 17, 32) })
    expect(await readBoard(page, named)).toMatchObject({ ownerEmail: USERS.owner, memberEmails: [USERS.owner], name: 'Untitled - 2026-12-08 17:32' })

    const unnamed = await readBoard(page, await createTestBoard(page, { name: null }))
    expect(unnamed.ownerEmail).toBe(USERS.owner)
    expect(unnamed).not.toHaveProperty('name')

    const ownerless = await readBoard(page, await createTestBoard(page, { owner: null }))
    expect(ownerless.exists).toBe(true)
    for (const field of ['ownerEmail', 'memberEmails', 'name']) expect(ownerless).not.toHaveProperty(field)
})
