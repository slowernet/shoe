import * as store from '/store.js'
import { currentEmail } from '/auth.js'
import { boardDisplayName } from '/utils.js'

export const sharingMethods = {
    renderBoardName() {
        if (this.editingBoardName) return
        qs('#boardName').textContent = boardDisplayName(this.board)
    },

    startBoardNameEdit() {
        if (!this.canWrite()) return
        const input = qs('#boardNameInput')
        this.editingBoardName = true
        input.value = boardDisplayName(this.board)
        qs('#boardName').classList.add('hidden')
        input.classList.remove('hidden')
        input.focus()
        input.select()
    },

    finishBoardNameEdit(save) {
        if (!this.editingBoardName) return
        this.editingBoardName = false
        const name = qs('#boardNameInput').value.trim()
        qs('#boardNameInput').classList.add('hidden')
        qs('#boardName').classList.remove('hidden')
        if (save && name && name !== boardDisplayName(this.board) && this.canWrite()) {
            this.board = { ...this.board, name }
            this.write(() => store.updateBoard(this.boardId, { name }))
        }
        this.renderBoardName()
    },

    refreshOwnerControls() {
        qs('#deleteBoardBtn').classList.toggle('hidden', this.board.ownerEmail !== currentEmail())
    },

    openShareDrawer() {
        qs('#inviteEmail').value = ''
        qs('#inviteError').classList.add('hidden')
        this.openDrawer('#shareDrawer')
        this.renderShareDrawer()
    },

    renderShareDrawer() {
        if (qs('#shareDrawer').classList.contains('hidden')) return
        const { ownerEmail, memberEmails = [] } = this.board
        const isOwner = ownerEmail === currentEmail()
        qs('#shareInvite').classList.toggle('hidden', !isOwner)
        if (!isOwner) qs('#inviteError').classList.add('hidden')
        qs('#shareMemberList').replaceChildren(...memberEmails.map(email => el('div', { class: 'share-member' },
            el('span', { class: 'share-member-email', text: email }),
            email === ownerEmail ? el('span', { class: 'share-owner', text: 'Owner' }) : null,
            isOwner && email !== ownerEmail
                ? el('button', { class: 'btn-icon share-remove', ariaLabel: `Remove ${email}`, html: icon('x', 16), onclick: () => this.removeMember(email) })
                : null
        )))
        this.refreshAvailability()
    },

    invite(rawEmail) {
        const email = rawEmail.trim().toLowerCase()
        const valid = /^[^@]+@[^@]+$/.test(email)
        qs('#inviteError').classList.toggle('hidden', valid)
        if (!valid) return
        qs('#inviteEmail').value = ''
        const { memberEmails } = this.board
        if (memberEmails.includes(email)) return
        this.write(() => store.updateBoard(this.boardId, { memberEmails: [...memberEmails, email] }))
    },

    removeMember(email) {
        const { ownerEmail, memberEmails } = this.board
        if (ownerEmail !== currentEmail() || email === ownerEmail) return
        this.write(() => store.updateBoard(this.boardId, { memberEmails: memberEmails.filter(e => e !== email) }))
    },

    setupShareListeners() {
        qs('#shareBtn').onclick = () => this.openShareDrawer()
        qs('#inviteBtn').onclick = () => this.invite(qs('#inviteEmail').value)
        qs('#inviteEmail').onkeydown = e => { if (e.key === 'Enter') this.invite(qs('#inviteEmail').value) }
    },

    setupBoardNameListeners() {
        const input = qs('#boardNameInput')
        qs('#boardName').onclick = () => this.startBoardNameEdit()
        input.onkeydown = e => {
            if (e.key === 'Enter') input.blur()
            if (e.key === 'Escape') this.finishBoardNameEdit(false)
        }
        input.onblur = () => this.finishBoardNameEdit(true)
    }
}
