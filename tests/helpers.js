const SDK = 'https://www.gstatic.com/firebasejs/13.4.0'
const tracked = []
const contexts = []

export const trackBoard = id => { tracked.push(id) }

export const firestoreClient = page => page.evaluate(async sdk => {
    if (window.__testDb) return
    const { initializeApp } = await import(`${sdk}/firebase-app.js`)
    const fs = await import(`${sdk}/firebase-firestore.js`)
    const config = (await import('/firebase-config.js')).default
    const app = initializeApp(config, 'test-client')
    window.__fs = fs
    window.__testDb = fs.initializeFirestore(app, {}, 'shoe-test')
}, SDK)

export const titleProperties = () => ({ p_title: { name: 'Title', type: 'text', order: 0, isTitle: true, options: [], optionColors: {}, columnOrder: [] } })

// Writes the board through the test client so its id is tracked before anything is written
export const createTestBoard = async (page, { properties = titleProperties(), cards = [] } = {}) => {
    const id = await page.evaluate(async () => (await import('/store.js')).newBoardId())
    trackBoard(id)
    await firestoreClient(page)
    await page.evaluate(async ({ id, properties, cards }) => {
        const { doc, setDoc, writeBatch, serverTimestamp } = window.__fs
        const db = window.__testDb
        await setDoc(doc(db, 'boards', id), { version: 1, createdAt: serverTimestamp(), properties })
        for (let i = 0; i < cards.length; i += 500) {
            const batch = writeBatch(db)
            cards.slice(i, i + 500).forEach(({ id: cardId, ...data }) => batch.set(doc(db, 'boards', id, 'cards', cardId), data))
            await batch.commit()
        }
    }, { id, properties, cards })
    return id
}

export const readBoard = async (page, id) => {
    await firestoreClient(page)
    return page.evaluate(async id => {
        const { getDoc, doc } = window.__fs
        const snap = await getDoc(doc(window.__testDb, 'boards', id))
        return snap.exists() ? { exists: true, ...snap.data(), createdAt: null } : { exists: false }
    }, id)
}

export const readCards = async (page, id) => {
    await firestoreClient(page)
    return page.evaluate(async id => {
        const { getDocs, collection } = window.__fs
        const snap = await getDocs(collection(window.__testDb, 'boards', id, 'cards'))
        return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    }, id)
}

// Card documents exactly as stored, without the document id merged in
export const readRawCards = async (page, id) => {
    await firestoreClient(page)
    return page.evaluate(async id => {
        const { getDocs, collection } = window.__fs
        const snap = await getDocs(collection(window.__testDb, 'boards', id, 'cards'))
        return snap.docs.map(d => d.data())
    }, id)
}

export const deleteBoardDoc = async (page, id) => {
    await firestoreClient(page)
    await page.evaluate(async id => {
        const { doc, deleteDoc } = window.__fs
        await deleteDoc(doc(window.__testDb, 'boards', id))
    }, id)
}

export const newPage = async browser => {
    const context = await browser.newContext()
    contexts.push(context)
    return context.newPage()
}

export const closeContexts = async () => {
    await Promise.all(contexts.splice(0).map(context => context.close().catch(() => {})))
}

export const cleanupBoards = async page => {
    if (tracked.length === 0) return
    if (!page.url().startsWith('http')) await page.goto('/')
    await firestoreClient(page)
    let failure
    for (const id of [...tracked]) {
        try {
            await page.evaluate(async id => {
                const { getDocs, collection, doc, writeBatch, deleteDoc } = window.__fs
                const snap = await getDocs(collection(window.__testDb, 'boards', id, 'cards'))
                for (let i = 0; i < snap.docs.length; i += 500) {
                    const batch = writeBatch(window.__testDb)
                    snap.docs.slice(i, i + 500).forEach(d => batch.delete(d.ref))
                    await batch.commit()
                }
                await deleteDoc(doc(window.__testDb, 'boards', id))
            }, id)
            tracked.splice(tracked.indexOf(id), 1)
        } catch (error) {
            failure ??= error
        }
    }
    if (failure) throw failure
}
