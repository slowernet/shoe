import * as store from '/store.js'
import { utilMethods } from '/utils.js'
import { boardMethods } from '/board.js'
import { cardModalMethods } from '/card-modal.js'
import { propertyEditorMethods } from '/property-editor.js'
import { importExportMethods } from '/import-export.js'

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
        this.initMicromodal()
        this.route()
        window.appStarted = true
        qs('#loadFailure').classList.add('hidden')
    }

    // ===== Routing and screens =====
    route() {
        const match = location.pathname.match(/^\/b\/(.*)$/)
        if (!match) return this.showScreen('start')
        const { id, redirect } = store.normalizeBoardId(decodeURIComponent(match[1]))
        if (redirect) return location.replace(`/b/${redirect}`)
        if (!id) return this.showScreen('notFound')
        this.boardId = id
        this.startBoard()
    }

    showScreen(name) {
        const screens = { start: '#startScreen', loading: '#loadingScreen', notFound: '#notFoundScreen', board: '#app' }
        Object.entries(screens).forEach(([key, selector]) => qs(selector).classList.toggle('hidden', key !== name))
    }

    startBoard() {
        this.showScreen('loading')
        this.loadViewSettings()
        window.addEventListener('offline', () => this.setOnline(false))
        window.addEventListener('online', () => {
            if (!Object.values(this.latestFromCache).some(Boolean)) this.setOnline(true)
        })
        this.unsubscribe = store.subscribe(this.boardId, {
            onBoard: p => this.applyRemoteBoard(p),
            onCards: c => this.applyRemoteCards(c),
            onStatus: s => this.applyStatus(s),
            onError: e => this.handleListenerError(e)
        })
    }

    applyRemoteBoard(properties) {
        if (properties === null) return this.showScreen('notFound')
        this.schema = Object.entries(properties)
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

    handleListenerError(error) {
        console.error(error)
        this.listenerFailed = true
        this.showBanner(`Can't reach the board: ${error.message}. Reload to try again.`, 0, 'listener')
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
        qsa('.modal input, .modal textarea, .modal select, .modal button').forEach(control => {
            if (control.matches('.close-btn, [data-micromodal-close]')) return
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
        if (this.listenerFailed || this.bannerTimer) return
        if (!this.online) return this.showBanner('Offline, editing paused', 0, 'offline')
        if (this.bannerKind === 'offline') this.hideBanner()
    }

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
        store.createBoard({ [title.id]: this.toStoredProperty(title, 0) }).then(boardId => {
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

    initMicromodal() {
        if (typeof MicroModal !== 'undefined') {
            MicroModal.init({
                onShow: (modal) => {
                    if (modal.id === 'propertyNameModal') {
                        qs('#newPropertyNameInput').focus()
                        qs('#newPropertyNameInput').value = ''
                        qs('#newPropertyTypeSelect').value = 'text'
                    }
                }
            })
        }
    }

    // ===== Storage Management =====
    loadFromStorage() {
        this.theme = localStorage.getItem('kanban_theme') ?? 'light'
    }

    saveToStorage() {
        localStorage.setItem('kanban_theme', this.theme)
    }

    // ===== Property Management =====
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

    // ===== Record Management =====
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

    // ===== Theme Management =====
    setupTheme() {
        const htmlElement = document.documentElement
        if (this.theme === 'dark') {
            htmlElement.setAttribute('data-theme', 'dark')
        } else {
            htmlElement.removeAttribute('data-theme')
        }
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

    // ===== Helper Methods =====
    saveAndRender() {
        this.saveToStorage()
        this.renderBoard()
    }

    setupModalClose(modalId) {
        const modal = qs(modalId)
        if (!modal) return
        const closeBtn = modal.querySelector('.close-btn, [data-micromodal-close]')
        const overlay = modal.querySelector('.modal-overlay')
        
        const closeHandler = () => {
            if (modalId === '#propertyEditorModal') this.propertyEditorBase = null
            modal.classList.add('hidden')
            if (typeof MicroModal !== 'undefined') {
                MicroModal.close(modalId.substring(1))
            }
        }
        
        if (closeBtn) closeBtn.onclick = closeHandler
        if (overlay) overlay.onclick = closeHandler
    }

    // ===== Settings Panel =====
    openSettingsPanel() {
        const panel = qs('#settingsPanel')
        panel.classList.remove('hidden')
        this.renderPropertiesSettings()
    }

    closeSettingsPanel() {
        const panel = qs('#settingsPanel')
        panel.classList.add('hidden')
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

    // ===== Event Listeners =====
    setupEventListeners() {
        // Drag and drop for JSON import
        this.setupDragAndDrop()

        // Close color palettes when clicking outside
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.option-color-container')) {
                document.querySelectorAll('.color-palette').forEach(p => p.classList.remove('open'))
            }
        })

        // Toolbar
        qs('#groupBySelect').onchange = (e) => {
            this.viewState.groupBy = e.target.value || null
            this.saveViewSettings()
            this.renderBoard()
            this.updateGroupByDropdown()
        }

        qs('#newCardBtn').onclick = () => {
            this.pendingOpenCardId = this.createRecord()
        }

        qs('#copyLinkBtn').onclick = () => {
            navigator.clipboard.writeText(location.href).then(() => this.showBanner('Link copied', 2000))
        }

        qs('#settingsBtn').onclick = () => {
            this.openSettingsPanel()
        }

        qs('#closeSettingsBtn').onclick = () => {
            this.closeSettingsPanel()
        }

        qs('#hideAllBtn').onclick = () => {
            this.setHidden(this.schema.filter(p => !p.isTitle).map(p => p.id))
        }

        qs('#showAllBtn').onclick = () => {
            this.setHidden([])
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

        // Card Modal
        qs('#cardTitle').onchange = () => {
            if (this.currentCardId) {
                this.updateRecord(this.currentCardId, {
                    title: qs('#cardTitle').value.trim()
                })
                this.showSavedIndicator()
                this.renderBoard()
            }
        }

        qs('#cardDescription').onchange = () => {
            if (this.currentCardId) {
                this.updateRecord(this.currentCardId, {
                    description: qs('#cardDescription').value || ''
                })
                this.showSavedIndicator()
            }
        }

        qs('#deleteCardBtn').onclick = () => {
            if (!this.currentCardId) return
            const record = this.getRecord(this.currentCardId)
            if (!record) return
            
            if (confirm(`Delete "${record.title || 'Untitled'}"?`)) {
                this.deleteRecord(this.currentCardId)
                this.closeCardModal()
            }
        }

        qs('#addPropertyBtn').onclick = () => {
            MicroModal.show('propertyNameModal')
        }

        qs('#confirmPropertyNameBtn').onclick = () => {
            const name = qs('#newPropertyNameInput').value.trim()
            const type = qs('#newPropertyTypeSelect').value
            if (name) {
                const property = this.addProperty(name, type, [])
                this.updateGroupByDropdown()
                if (this.isSelectType(type)) {
                    this.openPropertyEditorModal(null, property)
                }
                MicroModal.close('propertyNameModal')
                if (this.currentCardId) {
                    this.openCardModal(this.currentCardId)
                }
            }
        }

        qs('#newPropertyNameInput').onkeypress = (e) => {
            if (e.key === 'Enter') {
                qs('#confirmPropertyNameBtn').click()
            }
        }

        // Modal close handlers
        this.setupModalClose('#cardModal')
        this.setupModalClose('#propertyEditorModal')

        qs('#savePropertyBtn').onclick = () => {
            if (!this.currentPropertyId) return

            const property = this.getProperty(this.currentPropertyId)
            if (!property) return

            const name = qs('#propertyNameInput').value
            const type = qs('#propertyTypeSelect').value
            this.closePropertyEditor()
            this.saveProperty(this.currentPropertyId, name, type, this.optionDraft)
            
            this.updateGroupByDropdown()
            
            if (this.currentCardId) {
                this.openCardModal(this.currentCardId)
            }
            this.renderBoard()
        }

        qs('#addOptionBtn').onclick = () => {
            if (!this.currentPropertyId) return
            this.optionDraft.push({ original: null, value: 'New option' })
            this.renderOptionsEditor()
            const input = qs('#optionsList .option-item:last-child input[type="text"]')
            input.focus()
            input.select()
        }

        qs('#duplicatePropertyBtn').onclick = () => {
            if (!this.currentPropertyId) return
            const property = this.getProperty(this.currentPropertyId)
            if (!property) return

            this.closePropertyEditor()
            this.addProperty(
                property.name + ' (copy)',
                property.type,
                property.options ? [...property.options] : [],
                { ...property.optionColors },
                [...(property.columnOrder || [])]
            )

            qs('#propertyEditorModal').classList.add('hidden')
            this.updateGroupByDropdown()
            if (this.currentCardId) {
                this.openCardModal(this.currentCardId)
            }
        }

        qs('#deletePropertyBtn').onclick = () => {
            if (!this.currentPropertyId) return
            const property = this.getProperty(this.currentPropertyId)
            if (!property || property.isTitle) {
                alert('Cannot delete the Title field')
                return
            }

            if (confirm(`Delete property "${property.name}"?`)) {
                this.closePropertyEditor()
                this.deleteProperty(this.currentPropertyId)
            }
        }

        this.updateGroupByDropdown()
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

    // ===== Utility =====
    isSelectType(type) {
        return type === 'select' || type === 'multi-select'
    }

    closeModal(modal) {
        if (typeof modal === 'string') {
            const modalEl = qs(modal)
            if (modalEl) modalEl.classList.add('hidden')
        } else {
            if (modal.parentNode) {
                modal.parentNode.removeChild(modal)
            }
        }
    }

    createModal(title, bodyContent, actions) {
        const modal = el('div', { class: 'modal' })
        const overlay = el('div', { class: 'modal-overlay' })
        const content = el('div', { class: 'modal-content modal-content-sm' })
        
        const header = el('div', { class: 'modal-header' }, el('h2', { text: title }))
        const body = el('div', { class: 'modal-body' }, ...bodyContent)
        const actionContainer = el('div', { class: 'form-actions' }, ...actions)
        
        content.appendChild(header)
        content.appendChild(body)
        content.appendChild(actionContainer)
        
        modal.appendChild(overlay)
        modal.appendChild(content)
        
        overlay.onclick = () => this.closeModal(modal)
        
        return modal
    }
}

Object.assign(KanbanApp.prototype, utilMethods, boardMethods, cardModalMethods, propertyEditorMethods, importExportMethods)

// Initialize app when DOM is ready
ready(() => {
    window.app = new KanbanApp()
})
