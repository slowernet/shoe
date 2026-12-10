import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'
import { initializeFirestore, doc, collection, query, where, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, onSnapshot, serverTimestamp, deleteField, arrayUnion, arrayRemove } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js'
import config from '/firebase-config.js'
import { defaultBoardName } from '/utils.js'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const CANONICAL = /^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/
const BATCH_SIZE = 500

export const databaseId = ['localhost', '127.0.0.1'].includes(location.hostname) ? 'shoe-test' : 'shoe-prod'
export const app = initializeApp(config)
export const db = initializeFirestore(app, {}, databaseId)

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

export async function createBoard(properties, cards = [], ownerEmail) {
    const boardId = newBoardId()
    await setDoc(doc(db, 'boards', boardId), { version: 1, createdAt: serverTimestamp(), name: defaultBoardName(new Date()), ownerEmail, memberEmails: [ownerEmail], properties })
    await commitBatch(boardId, cards.map(({ id, ...data }) => ({ kind: 'setCard', cardId: id, data })))
    return boardId
}

export { deleteField, arrayUnion, arrayRemove }

const boardRef = boardId => doc(db, 'boards', boardId)
const cardRef = (boardId, cardId) => doc(db, 'boards', boardId, 'cards', cardId)
const toDate = timestamp => timestamp?.toDate() ?? null

export async function listMyBoards(email) {
    const snapshot = await getDocs(query(collection(db, 'boards'), where('memberEmails', 'array-contains', email)))
    return snapshot.docs.map(d => {
        const { name, ownerEmail, createdAt } = d.data()
        return { id: d.id, name, ownerEmail, createdAt: toDate(createdAt) }
    })
}

export const claimBoard = (boardId, email) => updateDoc(boardRef(boardId), { ownerEmail: email, memberEmails: [email] })

export async function getBoard(boardId) {
    const snapshot = await getDoc(boardRef(boardId))
    return snapshot.exists() ? { exists: true, data: snapshot.data() } : { exists: false, data: null }
}

// Firestore may return map keys in a different order between snapshots, so compare with sorted keys
const stableStringify = value => JSON.stringify(value, (key, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
    : v)

export function subscribe(boardId, { onBoard, onCards, onStatus, onError }) {
    let lastBoard
    let cardsSeen = false
    const options = { includeMetadataChanges: true }
    const stopBoard = onSnapshot(boardRef(boardId), options, snapshot => {
        const { fromCache } = snapshot.metadata
        if (snapshot.exists()) {
            const { name, ownerEmail, memberEmails, properties = {}, createdAt } = snapshot.data()
            const json = stableStringify({ name, ownerEmail, memberEmails, properties })
            if (json !== lastBoard) {
                lastBoard = json
                onBoard({ name, ownerEmail, memberEmails, properties, createdAt: toDate(createdAt) })
            }
        } else if (!fromCache && lastBoard !== null) {
            lastBoard = null
            onBoard(null)
        }
        onStatus({ source: 'board', fromCache })
    }, onError)
    const stopCards = onSnapshot(collection(db, 'boards', boardId, 'cards'), options, snapshot => {
        if (!cardsSeen || snapshot.docChanges().length > 0) {
            cardsSeen = true
            onCards(snapshot.docs.map(d => ({ id: d.id, ...d.data() })))
        }
        onStatus({ source: 'cards', fromCache: snapshot.metadata.fromCache })
    }, onError)
    return () => { stopBoard(); stopCards() }
}

export const updateBoard = (boardId, fields) => updateDoc(boardRef(boardId), fields)

export const setCard = (boardId, { id, ...data }) => setDoc(cardRef(boardId, id), data)

export const updateCard = (boardId, cardId, fields) => updateDoc(cardRef(boardId, cardId), fields)

export const deleteCard = (boardId, cardId) => deleteDoc(cardRef(boardId, cardId))

export const deleteBoardDoc = boardId => deleteDoc(boardRef(boardId))

const applyOp = (batch, boardId, { kind, cardId, data }) => {
    if (kind === 'setBoard') return batch.update(boardRef(boardId), { properties: data.properties })
    if (kind === 'updateBoard') return batch.update(boardRef(boardId), data)
    if (kind === 'setCard') return batch.set(cardRef(boardId, cardId), data)
    if (kind === 'updateCard') return batch.update(cardRef(boardId, cardId), data)
    if (kind === 'deleteCard') return batch.delete(cardRef(boardId, cardId))
    throw new Error(`Unknown batch op: ${kind}`)
}

export async function commitBatch(boardId, ops) {
    for (const group of chunk(ops, BATCH_SIZE)) {
        const batch = writeBatch(db)
        group.forEach(op => applyOp(batch, boardId, op))
        await batch.commit()
    }
}
