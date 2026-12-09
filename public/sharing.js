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
        if (save && name && name !== boardDisplayName(this.board)) {
            this.board = { ...this.board, name }
            this.write(() => store.updateBoard(this.boardId, { name }))
        }
        this.renderBoardName()
    },

    refreshOwnerControls() {
        qs('#deleteBoardBtn').classList.toggle('hidden', this.board.ownerEmail !== currentEmail())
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
