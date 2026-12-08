const SDK = 'https://www.gstatic.com/firebasejs/13.4.0'
const tracked = []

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

export const createTestBoard = async (page, { properties = titleProperties(), cards = [] } = {}) => {
    const id = await page.evaluate(async ({ properties, cards }) => {
        const store = await import('/store.js')
        return store.createBoard(properties, cards)
    }, { properties, cards })
    trackBoard(id)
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

export const cleanupBoards = async page => {
    if (tracked.length === 0) return
    if (!page.url().startsWith('http')) await page.goto('/')
    await firestoreClient(page)
    const ids = tracked.splice(0)
    await page.evaluate(async ids => {
        const { getDocs, collection, doc, writeBatch, deleteDoc } = window.__fs
        for (const id of ids) {
            const snap = await getDocs(collection(window.__testDb, 'boards', id, 'cards'))
            for (let i = 0; i < snap.docs.length; i += 500) {
                const batch = writeBatch(window.__testDb)
                snap.docs.slice(i, i + 500).forEach(d => batch.delete(d.ref))
                await batch.commit()
            }
            await deleteDoc(doc(window.__testDb, 'boards', id))
        }
    }, ids)
}
