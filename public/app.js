import * as store from '/store.js'
import { currentEmail, onUserChange, signIn, signOut } from '/auth.js'
import { utilMethods, boardDisplayName, isNetworkError } from '/utils.js'
import { boardMethods } from '/board.js'
import { cardModalMethods } from '/card-modal.js'
import { propertyEditorMethods } from '/property-editor.js'
import { importExportMethods } from '/import-export.js'
import { sharingMethods } from '/sharing.js'

class KanbanApp {
    constructor() {
        this.schema = []
        this.records = []
        this.viewState = {
            groupBy: null
        }
        this.hidden = []
        this.latestFromCache = {}
        this.serverSeen = {}
        this.online = true
        this.listenerFailed = false
        this.currentCardId = null
        this.currentPropertyId = null
        this.theme = 'light'

        this.init()
    }

    init() {
        this.loadFromStorage()
        this.setupTheme()
        this.setupEventListeners()
        this.setupStartScreen()
        this.setupDrawers()
        this.showLoading('Loading...')
        window.appStarted = true
        qs('#loadFailure').classList.add('hidden')
        let firstUser = true
        onUserChange(user => {
            if (!firstUser) return location.reload()
            firstUser = false
            if (!user) return this.showScreen('signIn')
            qs('#startEmail').textContent = user.email
            qs('#menuEmail').textContent = user.email
            this.route()
        })
    }

    // ===== Routing and screens =====
    route() {
        const match = location.pathname.match(/^\/b\/(.*)$/)
        if (!match) {
            this.showScreen('start')
            return this.renderBoardList()
        }
        const { id, redirect } = store.normalizeBoardId(decodeURIComponent(match[1]))
        if (redirect) return location.replace(`/b/${redirect}`)
        if (!id) return this.showScreen('notFound')
        this.boardId = id
        this.startBoard()
    }

    showScreen(name) {
        const screens = { signIn: '#signInScreen', start: '#startScreen', loading: '#loadingScreen', notFound: '#notFoundScreen', noAccess: '#noAccessScreen', board: '#app' }
        Object.entries(screens).forEach(([key, selector]) => qs(selector).classList.toggle('hidden', key !== name))
    }

    showLoading(text) {
        qs('#loadingScreen .screen-text').textContent = text
        this.showScreen('loading')
    }

    showSignInError(error) {
        const cancelled = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(error.code)
        const message = qs('#signInError')
        message.textContent = cancelled ? 'Sign-in was cancelled' : error.code === 'auth/popup-blocked' ? 'Allow pop-ups to sign in' : `Couldn't sign in: ${error.message}`
        message.classList.remove('hidden')
    }

    async startBoard() {
        this.showLoading('Loading board...')
        this.loadViewSettings()
        if (!this.connectionListeners) {
            this.connectionListeners = true
            window.addEventListener('offline', () => this.setOnline(false))
            window.addEventListener('online', () => {
                if (!Object.values(this.latestFromCache).some(Boolean)) this.setOnline(true)
            })
        }
        let result
        try {
            result = await store.getBoard(this.boardId)
        } catch (error) {
            if (error.code === 'permission-denied') return this.showScreen('noAccess')
            console.error(error)
            if (!isNetworkError(error)) return this.showLoading(`Couldn't open the board: ${error.message}`)
            this.setOnline(false)
            return this.scheduleBoardRetry()
        }
        if (!result.exists) return this.showScreen('notFound')
        if ('ownerEmail' in result.data) return this.subscribeBoard()
        if (!confirm('Claim this board? Only you will have access until you invite others.')) return location.assign('/')
        try {
            await store.claimBoard(this.boardId, currentEmail())
        } catch (error) {
            if (error.code === 'permission-denied') return this.showScreen('noAccess')
            return this.showLoading(`Couldn't open the board: ${error.message}`)
        }
        this.subscribeBoard()
        this.showBanner('You now own this board', 5000)
    }

    handleSignOut() {
        this.unsubscribe?.()
        signOut()
    }

    scheduleBoardRetry() {
        if (this.boardRetry) return
        const retry = () => {
            clearTimeout(timer)
            window.removeEventListener('online', retry)
            this.boardRetry = false
            this.startBoard()
        }
        const timer = setTimeout(retry, 5000)
        window.addEventListener('online', retry)
        this.boardRetry = true
    }

    subscribeBoard() {
        this.unsubscribe = store.subscribe(this.boardId, {
            onBoard: p => this.applyRemoteBoard(p),
            onCards: c => this.applyRemoteCards(c),
            onStatus: s => this.applyStatus(s),
            onError: e => this.handleListenerError(e)
        })
    }

    // ===== Snapshots and connection state =====
    applyRemoteBoard(board) {
        if (board === null) {
            this.boardMissing = true
            return this.showScreen('notFound')
        }
        if (!board.memberEmails?.includes(currentEmail())) {
            this.unsubscribe?.()
            return this.showScreen('noAccess')
        }
        const { name, ownerEmail, memberEmails, createdAt } = board
        this.board = { name, ownerEmail, memberEmails, createdAt }
        this.renderBoardName()
        this.refreshOwnerControls()
        this.renderShareDrawer()
        this.schema = Object.entries(board.properties ?? {})
            .map(([id, property]) => ({ id, ...property, visible: !this.hidden.includes(id) }))
            .sort((a, b) => a.order - b.order)
        if (this.viewState.groupBy && !this.getProperty(this.viewState.groupBy)) this.viewState.groupBy = null
        this.boardReceived = true
        this.updateGroupByDropdown()
        this.render()
        this.checkPropertyEditor()
        this.refreshOpenCard()
    }

    applyRemoteCards(cards) {
        this.records = cards.map(({ id, title, description, position, values }) => ({
            id,
            title: title ?? '',
            description: description ?? '',
            position: position ?? 0,
            values: values ?? {}
        }))
        this.render()
        const pending = this.pendingOpenCardId
        if (pending && this.getRecord(pending)) {
            this.pendingOpenCardId = null
            this.openCardModal(pending)
        } else {
            this.refreshOpenCard()
        }
    }

    applyStatus({ source, fromCache }) {
        this.latestFromCache[source] = fromCache
        this.serverSeen[source] ||= !fromCache
        this.setOnline(!fromCache)
        if (!this.boardShown && this.boardReceived && this.serverSeen.board && this.serverSeen.cards) {
            this.boardShown = true
            this.showScreen('board')
        }
    }

    async handleListenerError(error) {
        if (this.boardMissing) return
        console.error(error)
        if (error.code === 'permission-denied') {
            this.unsubscribe?.()
            try {
                const { exists } = await store.getBoard(this.boardId)
                if (!exists) {
                    this.boardMissing = true
                    return this.showScreen('notFound')
                }
            } catch (readError) {
                if (readError.code === 'permission-denied') return this.showScreen('noAccess')
            }
        }
        this.listenerFailed = true
        this.listenerMessage = `Can't reach the board: ${error.message}. Reload to try again.`
        this.showBanner(this.listenerMessage, 0, 'listener')
        this.refreshAvailability()
    }

    setOnline(value) {
        if (this.online === value) return
        this.online = value
        this.refreshAvailability()
    }

    canWrite() {
        return this.online && !this.listenerFailed
    }

    refreshAvailability() {
        const blocked = !this.canWrite()
        document.body.classList.toggle('offline', blocked)
        qsa('.drawer input, .drawer textarea, .drawer select, .drawer button').forEach(control => {
            if (control.matches('.close-btn, .drawer-cancel')) return
            if (blocked && !control.disabled) {
                control.disabled = true
                control.dataset.offlineDisabled = 'true'
            } else if (!blocked && control.dataset.offlineDisabled) {
                control.disabled = false
                delete control.dataset.offlineDisabled
            }
        })
        this.refreshBanner()
    }

    refreshBanner() {
        if (this.bannerTimer) return
        if (this.listenerFailed) return this.showBanner(this.listenerMessage, 0, 'listener')
        if (!this.online) return this.showBanner('Offline, editing paused', 0, 'offline')
        if (this.bannerKind === 'offline') this.hideBanner()
    }

    // ===== Per-person view settings =====
    viewSettingsKey() {
        return `kanban_view_${this.boardId}`
    }

    loadViewSettings() {
        let saved = {}
        try {
            saved = JSON.parse(localStorage.getItem(this.viewSettingsKey())) ?? {}
        } catch {
            saved = {}
        }
        this.viewState = { groupBy: saved.groupBy ?? null }
        this.hidden = Array.isArray(saved.hidden) ? saved.hidden : []
    }

    saveViewSettings() {
        localStorage.setItem(this.viewSettingsKey(), JSON.stringify({ groupBy: this.viewState.groupBy, hidden: this.hidden }))
    }

    // ===== Writes and banners =====
    write(fn) {
        if (!this.canWrite()) return
        const promise = fn()
        promise.catch(e => this.handleWriteError(e))
        return promise
    }

    handleWriteError(error) {
        console.error(error)
        this.showBanner(`Couldn't save your last change: ${error.message}`, 5000)
    }

    showBanner(text, hideAfter = 0, kind = 'message') {
        const banner = qs('#banner')
        banner.textContent = text
        banner.classList.remove('hidden')
        this.bannerKind = kind
        clearTimeout(this.bannerTimer)
        this.bannerTimer = null
        if (hideAfter) this.bannerTimer = setTimeout(() => {
            this.bannerTimer = null
            this.hideBanner()
            this.refreshBanner()
        }, hideAfter)
    }

    hideBanner() {
        qs('#banner').classList.add('hidden')
        this.bannerKind = null
    }

    toStoredCard(record) {
        const values = Object.fromEntries(Object.entries(record.values ?? {}).filter(([, v]) => v !== undefined))
        return {
            title: record.title ?? '',
            description: record.description ?? '',
            position: record.position ?? 0,
            values
        }
    }

    // ===== Start screen =====
    setupStartScreen() {
        const buttons = [qs('#newBoardBtn'), ...qsa('.new-board-btn')]
        const syncOnline = () => buttons.forEach(b => { b.disabled = !navigator.onLine || this.creatingBoard })
        buttons.forEach(b => { b.onclick = () => this.createNewBoard(syncOnline) })
        window.addEventListener('online', syncOnline)
        window.addEventListener('offline', syncOnline)
        syncOnline()

        const legacyBtn = qs('#downloadOldBoardBtn')
        legacyBtn.classList.toggle('hidden', !localStorage.getItem('kanban_schema') && !localStorage.getItem('kanban_records'))
        legacyBtn.onclick = () => this.downloadLegacyBoard()

        qs('#signInBtn').onclick = () => {
            qs('#signInError').classList.add('hidden')
            signIn().catch(error => this.showSignInError(error))
        }
        qs('#startSignOutBtn').onclick = () => this.handleSignOut()
        qsa('#backToBoardsBtn, .back-to-boards-btn, #yourBoardsBtn').forEach(button => { button.onclick = () => location.assign('/') })
    }

    async renderBoardList() {
        const list = qs('#boardList')
        const email = currentEmail()
        const message = text => list.replaceChildren(el('p', { class: 'board-list-message', text }))
        let boards
        try {
            boards = await store.listMyBoards(email)
        } catch (error) {
            if (error.code !== 'permission-denied') return message(`Couldn't load your boards: ${error.message}`)
            boards = []
        }
        if (!boards.length) return message('No boards yet')
        const time = board => board.createdAt?.getTime() ?? 0
        list.replaceChildren(...boards.sort((a, b) => time(b) - time(a)).map(board => el('a', { class: 'board-list-item', href: `/b/${board.id}` },
            el('span', { class: 'board-list-name', text: boardDisplayName(board) }),
            board.ownerEmail === email ? null : el('span', { class: 'board-list-owner', text: board.ownerEmail })
        )))
    }

    createNewBoard(syncButtons) {
        const title = this.createTitleProperty()
        let settled = false
        const finish = () => {
            settled = true
            this.creatingBoard = false
            syncButtons()
        }
        this.creatingBoard = true
        syncButtons()
        const timer = setTimeout(() => {
            if (settled) return
            finish()
            alert("Couldn't create the board: no connection.")
        }, 10000)
        store.createBoard({ [title.id]: this.toStoredProperty(title, 0) }, [], currentEmail()).then(boardId => {
            if (settled) return
            clearTimeout(timer)
            location.assign(`/b/${boardId}`)
        }, error => {
            if (settled) return
            clearTimeout(timer)
            finish()
            alert(`Couldn't create the board: ${error.message}`)
        })
    }

    toStoredProperty(property, index) {
        const stored = {
            name: property.name ?? '',
            type: property.type ?? 'text',
            order: property.order ?? index,
            options: property.options ?? [],
            optionColors: property.optionColors ?? {},
            columnOrder: property.columnOrder ?? []
        }
        return property.isTitle ? { ...stored, isTitle: true } : stored
    }

    // ===== Theme preference =====
    loadFromStorage() {
        this.theme = localStorage.getItem('kanban_theme') ?? 'light'
    }

    saveToStorage() {
        localStorage.setItem('kanban_theme', this.theme)
    }

    // ===== Properties and records =====
    createTitleProperty() {
        return {
            id: this.generateId(),
            name: 'Title',
            type: 'text',
            visible: true,
            order: 0,
            isTitle: true
        }
    }

    getProperty(propertyId) {
        return this.schema.find(p => p.id === propertyId)
    }

    getGroupableProperties() {
        return this.schema.filter(p => 
            ['select', 'multi-select', 'checkbox', 'number'].includes(p.type) && !p.isTitle
        )
    }

    createRecord(values = {}) {
        const id = this.generateId()
        this.write(() => store.setCard(this.boardId, { id, ...this.toStoredCard({ title: '', values }) }))
        return id
    }

    updateRecord(recordId, updates) {
        this.write(() => store.updateCard(this.boardId, recordId, updates))
    }

    deleteRecord(recordId) {
        this.write(() => store.deleteCard(this.boardId, recordId))
    }

    getRecord(recordId) {
        return this.records.find(r => r.id === recordId)
    }

    setRecordPropertyValue(recordId, propertyId, value) {
        this.write(() => store.updateCard(this.boardId, recordId, { [`values.${propertyId}`]: value }))
    }

    // ===== Theme and saved indicator =====
    setupTheme() {
        const htmlElement = document.documentElement
        if (this.theme === 'dark') {
            htmlElement.setAttribute('data-theme', 'dark')
        } else {
            htmlElement.removeAttribute('data-theme')
        }
        qs('#themeToggleBtn').textContent = this.theme === 'dark' ? 'Light mode' : 'Dark mode'
    }

    toggleTheme() {
        this.theme = this.theme === 'light' ? 'dark' : 'light'
        this.setupTheme()
        this.saveToStorage()
    }

    showSavedIndicator() {
        const indicator = qs('#savedIndicator')
        if (indicator) {
            indicator.classList.remove('hidden')
            setTimeout(() => {
                indicator.classList.add('hidden')
            }, 1500)
        }
    }

    // ===== Drawers =====
    setupDrawers() {
        this.drawerStack = []
        const closeButtons = {
            '#cardDrawer': '#closeCardBtn',
            '#settingsDrawer': '#closeSettingsBtn',
            '#propertyEditorDrawer': '#closePropertyEditorBtn',
            '#propertyNameDrawer': '#closePropertyNameBtn',
            '#importDrawer': '#closeImportBtn',
            '#shareDrawer': '#closeShareBtn'
        }
        Object.entries(closeButtons).forEach(([drawer, button]) => { qs(button).onclick = () => this.closeDrawer(drawer) })
        qs('#drawerOverlay').onclick = () => this.closeTopDrawer()
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape' || !this.drawerStack.length) return
            // Blur first so a text field being edited fires its change (save) before the drawer closes
            document.activeElement?.blur?.()
            this.closeTopDrawer()
        })
    }

    openDrawer(selector) {
        const isRight = drawer => qs(drawer).classList.contains('drawer-right')
        if (isRight(selector)) this.drawerStack.filter(open => open !== selector && isRight(open)).forEach(open => this.closeDrawer(open))
        this.drawerStack = [...this.drawerStack.filter(open => open !== selector), selector]
        qs(selector).classList.remove('hidden')
        qs('#drawerOverlay').classList.remove('hidden')
    }

    closeDrawer(selector) {
        if (selector === '#cardDrawer') this.currentCardId = null
        if (selector === '#propertyEditorDrawer') this.propertyEditorBase = null
        qs(selector).classList.add('hidden')
        this.drawerStack = this.drawerStack.filter(open => open !== selector)
        qs('#drawerOverlay').classList.toggle('hidden', this.drawerStack.length === 0)
    }

    closeTopDrawer() {
        const top = this.drawerStack.at(-1)
        if (top) this.closeDrawer(top)
    }

    // ===== Settings panel =====
    setupSettingsPanelListeners() {
        qs('#settingsBtn').onclick = () => {
            this.openSettingsPanel()
        }

        qs('#hideAllBtn').onclick = () => {
            this.setHidden(this.schema.filter(p => !p.isTitle).map(p => p.id))
        }

        qs('#showAllBtn').onclick = () => {
            this.setHidden([])
        }
    }

    openSettingsPanel() {
        this.openDrawer('#settingsDrawer')
        this.renderPropertiesSettings()
    }

    renderPropertiesSettings() {
        const visibleList = qs('#visiblePropertiesList')
        const hiddenList = qs('#hiddenPropertiesList')

        visibleList.innerHTML = ''
        hiddenList.innerHTML = ''

        const visible = this.schema.filter(p => p.visible && !p.isTitle)
        const hidden = this.schema.filter(p => !p.visible && !p.isTitle)

        visible.forEach(property => {
            const item = this.createPropertySettingItem(property)
            visibleList.appendChild(item)
        })

        hidden.forEach(property => {
            const item = this.createPropertySettingItem(property)
            hiddenList.appendChild(item)
        })
    }

    createPropertySettingItem(property) {
        const item = document.createElement('div')
        item.className = 'property-item'
        item.draggable = true

        const label = document.createElement('span')
        label.className = 'property-item-label'
        label.textContent = property.name

        const toggle = document.createElement('input')
        toggle.type = 'checkbox'
        toggle.className = 'property-item-toggle'
        toggle.checked = property.visible
        toggle.onchange = () => this.setHidden(toggle.checked ? this.hidden.filter(id => id !== property.id) : [...this.hidden, property.id])

        item.appendChild(label)
        item.appendChild(toggle)

        return item
    }

    setHidden(hidden) {
        this.hidden = hidden
        this.schema.forEach(p => { p.visible = !hidden.includes(p.id) })
        this.saveViewSettings()
        this.renderPropertiesSettings()
        this.renderBoard()
    }

    // ===== Board deletion =====
    async runSteps(steps) {
        for (const step of steps) {
            const promise = this.write(step)
            if (!promise) return false
            try {
                await promise
            } catch {
                return false
            }
        }
        return true
    }

    async deleteBoard() {
        const deletes = this.records.map(r => ({ kind: 'deleteCard', cardId: r.id }))
        const done = await this.runSteps([() => store.commitBatch(this.boardId, deletes), () => store.deleteBoardDoc(this.boardId)])
        if (done) location.assign('/')
    }

    // ===== Event listeners =====
    setupEventListeners() {
        // Drag and drop for JSON import
        this.setupDragAndDrop()

        // Close color palettes when clicking outside
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.option-color-container')) {
                document.querySelectorAll('.color-palette').forEach(p => p.classList.remove('open'))
            }
        })

        this.setupToolbarListeners()
        this.setupMenuListeners()
        this.setupSettingsPanelListeners()
        this.setupCardModalListeners()
        this.setupPropertyEditorListeners()
        this.setupBoardNameListeners()
        this.setupShareListeners()
        this.updateGroupByDropdown()
    }

    setupToolbarListeners() {
        qs('#groupBySelect').onchange = (e) => {
            this.viewState.groupBy = e.target.value || null
            this.saveViewSettings()
            this.renderBoard()
            this.updateGroupByDropdown()
        }

        qs('#newCardBtn').onclick = () => {
            this.pendingOpenCardId = this.createRecord()
        }
    }

    setupMenuListeners() {
        qs('#copyLinkBtn').onclick = () => {
            navigator.clipboard.writeText(location.href).then(() => this.showBanner('Link copied', 2000))
        }

        qs('#exportBtn').onclick = () => {
            const json = this.exportToJSON()
            this.downloadJSON(json, `kanban-${this.getTimestampForFilename()}.json`)
        }

        qs('#importBtn').onclick = () => {
            qs('#fileInput').click()
        }

        qs('#fileInput').onchange = (e) => {
            const file = e.target.files[0]
            if (file && this.canWrite()) this.showImportConfirmation(file)
            e.target.value = ''
        }

        qs('#themeToggleBtn').onclick = () => {
            this.toggleTheme()
        }

        qs('#signOutBtn').onclick = () => this.handleSignOut()

        qs('#deleteAllCardsBtn').onclick = () => {
            if (this.records.length === 0) {
                alert('No cards to delete')
                return
            }
            
            const count = this.records.length
            if (confirm(`Delete all ${count} ${this.pluralize(count, 'card')}? This cannot be undone.`)) {
                const deletes = this.records.map(r => ({ kind: 'deleteCard', cardId: r.id }))
                this.write(() => store.commitBatch(this.boardId, deletes))
            }
        }

        qs('#deleteBoardBtn').onclick = () => {
            const cardCount = this.records.length
            const propertyCount = this.schema.filter(p => !p.isTitle).length
            if (confirm(`Delete this board for everyone?\n\nThis will remove:\n- ${cardCount} ${this.pluralize(cardCount, 'card')}\n- ${propertyCount} custom ${this.pluralize(propertyCount, 'property', 'properties')}\n\nThis cannot be undone.`)) {
                this.deleteBoard()
            }
        }
    }

    updateGroupByDropdown() {
        const select = qs('#groupBySelect')
        select.innerHTML = '<option value="">Select a field to group by...</option>'

        this.getGroupableProperties().forEach(property => {
            const option = document.createElement('option')
            option.value = property.id
            option.textContent = property.name
            select.appendChild(option)
        })

        if (this.viewState.groupBy) {
            select.value = this.viewState.groupBy
        }
    }

    // ===== Shared helpers =====
    isSelectType(type) {
        return type === 'select' || type === 'multi-select'
    }
}

Object.assign(KanbanApp.prototype, utilMethods, boardMethods, cardModalMethods, propertyEditorMethods, importExportMethods, sharingMethods)

// Initialize app when DOM is ready
ready(() => {
    window.app = new KanbanApp()
})
