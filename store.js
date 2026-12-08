import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'
import { initializeFirestore, doc, setDoc, writeBatch, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js'
import config from '/firebase-config.js'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const CANONICAL = /^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/
const BATCH_SIZE = 500

export const databaseId = ['localhost', '127.0.0.1'].includes(location.hostname) ? 'shoe-test' : 'shoe-prod'
export const db = initializeFirestore(initializeApp(config), {}, databaseId)

const hyphenate = raw => raw.match(/.{5}/g).join('-')

export const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

export function newBoardId() {
    let raw = ''
    while (raw.length < 20) {
        for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
            if (byte < 252 && raw.length < 20) raw += ALPHABET[byte % 36]
        }
    }
    return hyphenate(raw)
}

export function normalizeBoardId(raw) {
    if (CANONICAL.test(raw)) return { id: raw }
    const cleaned = raw.toLowerCase().replace(/[^a-z0-9]/g, '')
    return cleaned.length === 20 ? { redirect: hyphenate(cleaned) } : { notFound: true }
}

export async function createBoard(properties, cards = []) {
    const boardId = newBoardId()
    await setDoc(doc(db, 'boards', boardId), { version: 1, createdAt: serverTimestamp(), properties })
    for (const group of chunk(cards, BATCH_SIZE)) {
        const batch = writeBatch(db)
        group.forEach(({ id, ...data }) => batch.set(doc(db, 'boards', boardId, 'cards', id), data))
        await batch.commit()
    }
    return boardId
}
