import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { USERS, signInAs, createTestBoard, deleteBoardDoc, readBoard, trackBoard, cleanupBoards } from './helpers.js'
import { openBoard } from './board-helpers.js'

const PATTERN = /\/b\/([a-z0-9]{5}(?:-[a-z0-9]{5}){3})$/
const LOAD_FAILURE = "Couldn't load the app. Check your connection and reload."

test.afterEach(async ({ page }) => { await cleanupBoards(page) })

test('start screen creates a board', async ({ page }) => {
    await signInAs(page, USERS.owner)
    await page.getByRole('button', { name: 'New board' }).click()
    await page.waitForURL(PATTERN)
    const id = page.url().match(PATTERN)[1]
    trackBoard(id)
    const board = await readBoard(page, id)
    const properties = Object.values(board.properties)
    expect(properties).toHaveLength(1)
    expect(properties[0]).toMatchObject({ name: 'Title', isTitle: true, type: 'text', order: 0, options: [], optionColors: {}, columnOrder: [] })
})

test('non-canonical link redirects', async ({ page }) => {
    await signInAs(page, USERS.owner)
    await page.goto('/b/K3X9Q2M7P0A8W5R1T6ZC')
    await page.waitForURL('**/b/k3x9q-2m7p0-a8w5r-1t6zc')
    await page.goto('/b/abc')
    await expect(page.getByText('Board not found')).toBeVisible()
})

test('legacy board download', async ({ page }) => {
    await signInAs(page, USERS.owner)
    await expect(page.getByRole('button', { name: 'Download old board' })).toBeHidden()

    const sample = JSON.parse(readFileSync(new URL('./fixtures/roadmap.json', import.meta.url)))
    await page.evaluate(({ schema, records }) => {
        localStorage.setItem('kanban_schema', JSON.stringify(schema))
        localStorage.setItem('kanban_records', JSON.stringify(records))
    }, sample)
    await page.reload()
    const button = page.getByRole('button', { name: 'Download old board' })
    await expect(button).toBeVisible()
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
    const data = JSON.parse(readFileSync(await download.path(), 'utf8'))
    expect(data.records).toHaveLength(32)
    expect(await page.evaluate(d => window.app.validateImportData(d), data)).toBe(true)
    await page.evaluate(() => localStorage.clear())
})

test('SDK load failure message', async ({ page }) => {
    await page.route('https://www.gstatic.com/firebasejs/**', r => r.abort())
    await page.goto('/', { waitUntil: 'commit' })
    await expect(page.getByText(LOAD_FAILURE)).toBeVisible({ timeout: 2000 })
})

test('SDK hang message', async ({ page }) => {
    await page.clock.install()
    await page.route('https://www.gstatic.com/firebasejs/**', () => {})
    await page.goto('/', { waitUntil: 'commit' })
    // The 10 s timer is registered by an inline script; advance the clock only once it has run
    await expect.poll(() => page.evaluate(() => typeof showLoadFailure)).toBe('function')
    await page.clock.fastForward(9000)
    await expect(page.getByText(LOAD_FAILURE)).toBeHidden()
    await page.clock.fastForward(2000)
    await expect(page.getByText(LOAD_FAILURE)).toBeVisible()
})

test('new board offline', async ({ page, context }) => {
    await signInAs(page, USERS.owner)
    const button = page.getByRole('button', { name: 'New board' })
    await expect(button).toBeEnabled()
    await context.setOffline(true)
    await expect(button).toBeDisabled()
    await context.setOffline(false)
    await expect(button).toBeEnabled()
})

test('no load failure message when the app loads', async ({ page }) => {
    await page.clock.install()
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
    await page.clock.fastForward(11000)
    await expect(page.getByText(LOAD_FAILURE)).toBeHidden()
})

test('pages and assets are served with Cache-Control: no-cache', async ({ request }) => {
    for (const path of ['/', '/b/k3x9q-2m7p0-a8w5r-1t6zc', '/app.js', '/card-modal.js', '/store.js', '/style.css', '/icons.js', '/favicon.svg']) {
        const response = await request.get(path)
        expect(response.status(), path).toBe(200)
        expect(response.headers()['cache-control'], path).toBe('no-cache')
    }
})

test('a board that does not exist shows Board not found', async ({ page }) => {
    await signInAs(page, USERS.owner)
    const id = await page.evaluate(async () => (await import('/store.js')).newBoardId())
    await page.goto(`/b/${id}`)
    await expect(page.getByText('Board not found')).toBeVisible()
})

test('a board deleted while open shows Board not found', async ({ page }) => {
    await signInAs(page, USERS.owner)
    const id = await createTestBoard(page)
    await page.goto(`/b/${id}`)
    await expect(page.locator('#app')).toBeVisible()
    await deleteBoardDoc(page, id)
    await expect(page.getByText('Board not found')).toBeVisible()
})

test('Your boards in the menu returns to the board list', async ({ page }) => {
    const id = await createTestBoard(page, { name: 'Menu return' })
    await openBoard(page, id)
    await page.locator('.dropdown > .btn').hover()
    await page.locator('#yourBoardsBtn').click()
    await page.waitForURL(url => url.pathname === '/')
    await expect(page.locator(`#boardList a[href="/b/${id}"]`)).toBeVisible()
})

test('Board not found offers a way back to the board list', async ({ page }) => {
    await signInAs(page, USERS.owner)
    const id = await page.evaluate(async () => (await import('/store.js')).newBoardId())
    await page.goto(`/b/${id}`)
    await page.locator('#notFoundScreen').getByRole('button', { name: 'Back to your boards' }).click()
    await page.waitForURL(url => url.pathname === '/')
    await expect(page.locator('#startScreen')).toBeVisible()
})
