import * as store from '/store.js'

const LEGACY_KEYS = ['kanban_schema', 'kanban_records', 'kanban_view']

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

    refreshOpenCard() {
        if (this.currentCardId && !qs('#cardModal').classList.contains('hidden')) this.updateCardModal(this.getRecord(this.currentCardId))
    }

    checkPropertyEditor() {
        const base = this.propertyEditorBase
        if (!base) return
        const current = this.getProperty(base.id)
        if (!current) {
            this.closePropertyEditor()
            return alert(`Someone else deleted "${base.name}".`)
        }
        if (['name', 'type', 'options', 'optionColors'].some(key => !this.deepEqual(base[key] ?? null, current[key] ?? null))) {
            this.closePropertyEditor()
            alert(`Someone else changed "${base.name}". Reopen it to see their changes.`)
        }
    }

    closePropertyEditor() {
        this.propertyEditorBase = null
        qs('#propertyEditorModal').classList.add('hidden')
    }

    deepEqual(a, b) {
        if (a === b) return true
        if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
        if (Array.isArray(a) !== Array.isArray(b)) return false
        const keys = Object.keys(a)
        return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && this.deepEqual(a[key], b[key]))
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

    downloadLegacyBoard() {
        const [schema, records, viewState] = LEGACY_KEYS.map(key => localStorage.getItem(key))
        const data = {
            version: '1.0',
            schema: JSON.parse(schema ?? '[]'),
            records: JSON.parse(records ?? '[]'),
            viewState: JSON.parse(viewState ?? '{"groupBy":null}'),
            exportedAt: new Date().toISOString()
        }
        this.downloadJSON(data, `kanban-legacy-${this.getTimestampForFilename()}.json`)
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

    coerceTypedValues(schema, records) {
        schema.forEach(({ id, type }) => {
            if (type !== 'checkbox' && type !== 'number') return
            records.forEach(({ values }) => {
                const v = values?.[id]
                if (typeof v !== 'string') return
                values[id] = type === 'checkbox' ? v === 'true' : (v.trim() === '' || isNaN(v) ? null : Number(v))
            })
        })
    }

    saveToStorage() {
        localStorage.setItem('kanban_theme', this.theme)
    }

    exportToJSON() {
        const data = {
            version: '1.0',
            schema: this.schema,
            records: this.records,
            viewState: this.viewState,
            exportedAt: new Date().toISOString()
        }
        return JSON.stringify(data, null, 2)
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

    addProperty(name, type = 'text', options = [], optionColors = {}, columnOrder = []) {
        const order = Math.max(-1, ...this.schema.map(p => p.order ?? 0)) + 1
        const property = {
            id: this.generateId(),
            name,
            type,
            visible: true,
            order,
            options: this.isSelectType(type) ? options : [],
            optionColors,
            columnOrder
        }
        this.write(() => store.updateBoard(this.boardId, { [`properties.${property.id}`]: this.toStoredProperty(property, order) }))
        return property
    }

    deleteProperty(propertyId) {
        const property = this.getProperty(propertyId)
        if (!property || property.isTitle) return
        const ops = [
            { kind: 'updateBoard', data: { [`properties.${propertyId}`]: store.deleteField() } },
            ...this.records
                .filter(r => r.values[propertyId] !== undefined)
                .map(r => ({ kind: 'updateCard', cardId: r.id, data: { [`values.${propertyId}`]: store.deleteField() } }))
        ]
        this.write(() => store.commitBatch(this.boardId, ops))
    }

    saveProperty(propertyId, name, type, draft) {
        const property = this.getProperty(propertyId)
        if (!property) return
        const stored = this.toStoredProperty(property, 0)
        const copies = structuredClone(this.records)
        const changed = new Map()
        let next = { name, type, options: [], optionColors: stored.optionColors, columnOrder: stored.columnOrder }

        if (this.isSelectType(type)) {
            const { options, optionColors, columnOrder, changedValues } = this.applyOptionChanges(property, draft, copies)
            next = { ...next, options, optionColors, columnOrder }
            changedValues.forEach(({ cardId, value }) => changed.set(cardId, value))
        }
        if (type !== property.type) {
            this.convertPropertyType(propertyId, property.type, type, copies).forEach(({ cardId, value }) => changed.set(cardId, value))
        }

        const boardFields = Object.fromEntries(Object.entries(next)
            .filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(stored[key]))
            .map(([key, value]) => [`properties.${propertyId}.${key}`, value]))
        const ops = [
            ...(Object.keys(boardFields).length ? [{ kind: 'updateBoard', data: boardFields }] : []),
            ...[...changed].map(([cardId, value]) => ({ kind: 'updateCard', cardId, data: { [`values.${propertyId}`]: value } }))
        ]
        if (ops.length) this.write(() => store.commitBatch(this.boardId, ops))
    }

    convertPropertyType(propertyId, oldType, newType, records) {
        const changedValues = []
        records.forEach(record => {
            const value = record.values[propertyId]
            if (value === null || value === undefined) return

            let converted = value
            
            if (newType === 'number') {
                converted = isNaN(value) ? null : Number(value)
            } else if (newType === 'text') {
                converted = String(value)
            } else if (newType === 'select') {
                // Keep if it's a string, otherwise clear
                converted = typeof value === 'string' ? value : null
            } else if (newType === 'multi-select') {
                // Convert single value to array
                if (Array.isArray(value)) {
                    converted = value
                } else if (typeof value === 'string') {
                    converted = [value]
                } else {
                    converted = []
                }
            } else if (newType === 'checkbox') {
                converted = Boolean(value)
            } else if (newType === 'date') {
                // Keep if valid date string, otherwise clear
                converted = /^\d{4}-\d{2}-\d{2}/.test(value) ? value : null
            } else {
                converted = null
            }

            record.values[propertyId] = converted
            if (JSON.stringify(converted) !== JSON.stringify(value)) changedValues.push({ cardId: record.id, value: converted })
        })
        return changedValues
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

    // ===== Board Logic =====
    getColumns() {
        if (!this.viewState.groupBy) return null

        const groupProperty = this.getProperty(this.viewState.groupBy)
        if (!groupProperty) return null

        const columns = {}
        let columnValues = new Set()

        // Collect all unique values
        this.records.forEach(record => {
            const value = record.values[this.viewState.groupBy]
            
            if (groupProperty.type === 'multi-select') {
                if (Array.isArray(value)) {
                    value.forEach(v => columnValues.add(v))
                }
            } else if (value !== null && value !== undefined) {
                columnValues.add(String(value))
            }
        })

        // For select fields, also include defined options
        if (groupProperty.type === 'select') {
            groupProperty.options.forEach(opt => columnValues.add(opt))
        }

        // Sort values - use custom order if available
        let sortedValues
        if (groupProperty.columnOrder && groupProperty.columnOrder.length > 0) {
            // Use custom order, adding any new values at the end
            const ordered = groupProperty.columnOrder.filter(val => columnValues.has(val))
            const unordered = Array.from(columnValues).filter(val => !groupProperty.columnOrder.includes(val))
            sortedValues = [...ordered, ...unordered.sort((a, b) => {
                if (groupProperty.type === 'number') {
                    return Number(a) - Number(b)
                }
                return String(a).localeCompare(String(b))
            })]
        } else {
            sortedValues = Array.from(columnValues).sort((a, b) => {
                if (groupProperty.type === 'number') {
                    return Number(a) - Number(b)
                }
                return String(a).localeCompare(String(b))
            })
        }

        // Create columns
        sortedValues.forEach(value => {
            columns[value] = {
                label: String(value),
                records: []
            }
        })

        // Always add "No value" column
        columns['__empty__'] = {
            label: 'No value',
            records: []
        }

        // Distribute records to columns
        this.records.forEach(record => {
            const value = record.values[this.viewState.groupBy]
            let columnKey = '__empty__'

            if (groupProperty.type === 'multi-select' && Array.isArray(value)) {
                if (value.length > 0) {
                    columnKey = value[0]
                }
            } else if (value !== null && value !== undefined) {
                columnKey = String(value)
            }

            if (columns[columnKey]) {
                columns[columnKey].records.push(record)
            }
        })

        // Sort records within each column by position
        Object.values(columns).forEach(column => {
            column.records.sort((a, b) => a.position - b.position)
        })

        return {
            property: groupProperty,
            columns: columns,
            columnOrder: sortedValues.concat(['__empty__'])
        }
    }

    columnKeyToValue(property, columnKey, currentValue = null, sourceKey = null) {
        if (columnKey === '__empty__') return null
        if (property.type === 'number') return Number(columnKey)
        if (property.type === 'checkbox') return columnKey === 'true'
        if (property.type !== 'multi-select') return columnKey
        const rest = Array.isArray(currentValue) ? currentValue.filter(v => v !== columnKey && v !== sourceKey) : []
        return [columnKey, ...rest]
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
    saveCardAndRender() {
        this.showSavedIndicator()
    }

    updateCardModal(record) {
        if (!record) return this.closeCardModal()
        this.setTextValue(qs('#cardTitle'), record.title ?? '')
        this.setTextValue(qs('#cardDescription'), record.description ?? '')

        const container = qs('#cardPropertiesContainer')
        const properties = this.schema.filter(p => !p.isTitle)
        if (properties.map(p => p.id).join('|') !== container.dataset.propertyIds) {
            const focused = this.focusedTextEntry(container)
            return focused ? this.updateOnBlur(focused) : this.buildCardProperties(record)
        }
        properties.forEach(property => {
            const fieldEl = [...container.children].find(el => el.dataset.propertyId === property.id)
            const focused = this.focusedTextEntry(fieldEl)
            if (focused) return this.updateOnBlur(focused)
            const input = fieldEl.querySelector('.property-field-input')
            const sameDefinition = fieldEl.dataset.definition === this.definitionKey(property)
            if (sameDefinition && input) return this.setTextValue(input, record.values[property.id] ?? '')
            fieldEl.replaceWith(this.createPropertyFieldElement(record, property))
        })
    }

    buildCardProperties(record) {
        const container = qs('#cardPropertiesContainer')
        const properties = this.schema.filter(p => !p.isTitle)
        container.replaceChildren(...properties.map(property => this.createPropertyFieldElement(record, property)))
        container.dataset.propertyIds = properties.map(p => p.id).join('|')
    }

    definitionKey({ name, type, options, optionColors }) {
        return JSON.stringify([name, type, options ?? [], Object.entries(optionColors ?? {}).sort()])
    }

    isTextEntry(el) {
        return el?.tagName === 'TEXTAREA' || (el?.tagName === 'INPUT' && ['text', 'number', 'date'].includes(el.type))
    }

    focusedTextEntry(scope) {
        const active = document.activeElement
        return scope?.contains(active) && this.isTextEntry(active) ? active : null
    }

    setTextValue(el, value) {
        if (el === document.activeElement) return this.updateOnBlur(el)
        el.value = value
    }

    updateOnBlur(el) {
        if (el.dataset.updateOnBlur) return
        el.dataset.updateOnBlur = 'true'
        el.addEventListener('blur', () => {
            delete el.dataset.updateOnBlur
            this.refreshOpenCard()
        }, { once: true })
    }

    closeCardModal() {
        qs('#cardModal').classList.add('hidden')
        this.currentCardId = null
    }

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

    createSimpleInput(record, property, type, valueTransform) {
        const input = document.createElement('input')
        input.type = type
        input.className = type === 'checkbox' ? 'property-field-checkbox' : 'property-field-input'
        if (type === 'text' || type === 'number') input.placeholder = 'Empty'
        
        const value = record.values[property.id]
        if (type === 'checkbox') {
            input.checked = Boolean(value)
        } else {
            input.value = value !== null && value !== '' ? value : ''
        }
        
        input.onchange = () => {
            this.setRecordPropertyValue(record.id, property.id, valueTransform(input))
            this.saveCardAndRender()
        }
        
        return input
    }

    createSelectButtons(record, property, isMulti = false) {
        const container = document.createElement('div')
        container.className = 'property-field-select'
        
        property.options.forEach(option => {
            const btn = document.createElement('button')
            btn.className = 'select-option'
            btn.textContent = option
            
            // Check current state and apply checked class
            const currentValue = record.values[property.id]
            const isSelected = isMulti 
                ? (Array.isArray(currentValue) && currentValue.includes(option))
                : currentValue === option
            
            if (isSelected) {
                btn.classList.add('checked')
            }
            
            // Apply color if selected, otherwise light gray
            const color = property.optionColors?.[option]
            if (isSelected && color) {
                btn.style.backgroundColor = color
                btn.style.color = this.getContrastColor(color)
            } else if (!isSelected) {
                btn.style.backgroundColor = 'var(--color-bg-secondary)'
                btn.style.color = 'var(--color-text-secondary)'
            }
            
            btn.onclick = (e) => {
                e.preventDefault()
                const currentValue = this.getRecord(record.id)?.values[property.id]
                const values = isMulti ? (Array.isArray(currentValue) ? currentValue : []) : null
                const isSelected = isMulti ? (values && values.includes(option)) : currentValue === option
                
                let newValue
                if (isMulti) {
                    newValue = isSelected
                        ? values.filter(v => v !== option)
                        : [...(values || []), option]
                    newValue = newValue.length > 0 ? newValue : null
                } else {
                    newValue = isSelected ? null : option
                }
                
                this.setRecordPropertyValue(record.id, property.id, newValue)
                this.saveCardAndRender()
            }
            container.appendChild(btn)
        })
        
        return container
    }

    getContrastColor(hexColor) {
        // Convert hex to RGB
        const r = parseInt(hexColor.slice(1, 3), 16)
        const g = parseInt(hexColor.slice(3, 5), 16)
        const b = parseInt(hexColor.slice(5, 7), 16)
        // Calculate luminance
        const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
        return luminance > 0.5 ? '#000000' : '#ffffff'
    }

    formatDate(dateStr) {
        if (!dateStr) return ''
        const date = new Date(dateStr + 'T00:00:00')
        const now = new Date()
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
        const yesterday = new Date(today)
        yesterday.setDate(yesterday.getDate() - 1)
        const tomorrow = new Date(today)
        tomorrow.setDate(tomorrow.getDate() + 1)
        
        if (date.getTime() === today.getTime()) return 'Today'
        if (date.getTime() === yesterday.getTime()) return 'Yesterday'
        if (date.getTime() === tomorrow.getTime()) return 'Tomorrow'
        
        // Format as "Mon, Jan 15" or "Mon, Jan 15, 2024" if not this year
        const options = { weekday: 'short', month: 'short', day: 'numeric' }
        if (date.getFullYear() !== now.getFullYear()) {
            options.year = 'numeric'
        }
        return date.toLocaleDateString('en-US', options)
    }

    getColorPalette() {
        return {
            'Default': '#e5e7eb',
            'Gray': '#d1d5db',
            'Brown': '#e7d7c9',
            'Orange': '#fed7aa',
            'Yellow': '#fef3c7',
            'Lime': '#d9f99d',
            'Green': '#bbf7d0',
            'Teal': '#99f6e4',
            'Cyan': '#a5f3fc',
            'Blue': '#bfdbfe',
            'Indigo': '#c7d2fe',
            'Purple': '#e9d5ff',
            'Pink': '#fbcfe8',
            'Rose': '#fecdd3',
            'Red': '#fecaca',
            'Amber': '#fde68a'
        }
    }

    createOptionItem(item, onDelete) {
        const itemEl = document.createElement('div')
        itemEl.className = 'option-item'

        const dragHandle = document.createElement('div')
        dragHandle.className = 'option-drag-handle'
        dragHandle.innerHTML = icon('grip-vertical', 14)

        const input = document.createElement('input')
        input.type = 'text'
        input.value = item.value
        input.oninput = () => { item.value = input.value }

        const colorButton = document.createElement('button')
        colorButton.className = 'option-color-button'
        colorButton.type = 'button'
        colorButton.style.backgroundColor = item.color || '#e5e7eb'
        
        const colorPalette = document.createElement('div')
        colorPalette.className = 'color-palette'
        
        const colors = this.getColorPalette()
        Object.entries(colors).forEach(([name, color]) => {
            const colorOption = document.createElement('button')
            colorOption.type = 'button'
            colorOption.className = 'color-option'
            colorOption.style.backgroundColor = color
            colorOption.title = name
            colorOption.onclick = () => {
                item.color = color
                colorButton.style.backgroundColor = color
                colorPalette.classList.remove('open')
            }
            colorPalette.appendChild(colorOption)
        })
        
        colorButton.onclick = (e) => {
            e.stopPropagation()
            const isOpen = colorPalette.classList.contains('open')
            document.querySelectorAll('.color-palette').forEach(p => p.classList.remove('open'))
            if (!isOpen) {
                colorPalette.classList.add('open')
            }
        }
        
        const deleteBtn = document.createElement('button')
        deleteBtn.type = 'button'
        deleteBtn.innerHTML = icon('x', 14)
        deleteBtn.setAttribute('aria-label', 'Delete option')
        deleteBtn.onclick = onDelete
        
        const colorContainer = document.createElement('div')
        colorContainer.className = 'option-color-container'
        colorContainer.appendChild(colorButton)
        colorContainer.appendChild(colorPalette)
        
        itemEl.appendChild(dragHandle)
        itemEl.appendChild(input)
        itemEl.appendChild(colorContainer)
        itemEl.appendChild(deleteBtn)
        return itemEl
    }

    // ===== UI Rendering =====
    render() {
        if (this.dragActive) {
            this.renderPending = true
            return
        }
        this.renderBoard()
    }

    startDrag() {
        this.dragActive = true
    }

    endDrag() {
        this.dragActive = false
        if (!this.renderPending) return
        this.renderPending = false
        this.render()
    }

    renderBoard() {
        const container = qs('#boardContainer')
        
        if (!this.viewState.groupBy) {
            container.innerHTML = `
                <div class="board-empty">
                    <div class="board-empty-icon">${icon('kanban', 40)}</div>
                    <div class="board-empty-title">No grouping selected</div>
                    <div class="board-empty-text">Select a field to group by from the dropdown above</div>
                </div>
            `
            return
        }

        const boardData = this.getColumns()
        if (!boardData) {
            container.innerHTML = '<div class="board-empty"><div class="board-empty-text">Select a valid grouping field</div></div>'
            return
        }

        const wrapper = document.createElement('div')
        wrapper.className = 'columns-wrapper'

        boardData.columnOrder.forEach(columnKey => {
            const column = boardData.columns[columnKey]
            const columnEl = this.createColumnElement(columnKey, column)
            wrapper.appendChild(columnEl)
        })

        container.innerHTML = ''
        container.appendChild(wrapper)
        this.setupSortables()
    }

    createColumnElement(columnKey, column) {
        const columnEl = document.createElement('div')
        columnEl.className = 'column'
        columnEl.dataset.columnKey = columnKey

        const header = document.createElement('div')
        header.className = 'column-header'
        
        const isEmptyColumn = columnKey === '__empty__'
        const titleClass = isEmptyColumn ? 'column-title column-title-empty' : 'column-title'
        
        header.appendChild(el('div', { class: titleClass }, column.label, el('span', { class: 'column-count', text: String(column.records.length) })))

        const cardsList = document.createElement('div')
        cardsList.className = 'cards-list'
        cardsList.dataset.columnKey = columnKey

        column.records.forEach(record => {
            const cardEl = this.createCardElement(record)
            cardsList.appendChild(cardEl)
        })

        const newCardBtn = document.createElement('button')
        newCardBtn.className = 'new-card-button'
        newCardBtn.innerHTML = `${icon('plus', 14)} New card`
        newCardBtn.onclick = () => {
            const groupProperty = this.getProperty(this.viewState.groupBy)
            const values = groupProperty && columnKey !== '__empty__' ? { [groupProperty.id]: this.columnKeyToValue(groupProperty, columnKey) } : {}
            this.pendingOpenCardId = this.createRecord(values)
        }

        columnEl.appendChild(header)
        columnEl.appendChild(cardsList)
        columnEl.appendChild(newCardBtn)

        return columnEl
    }

    createCardElement(record) {
        const dragHandle = el('div', {
            class: 'card-drag-handle',
            html: icon('grip-vertical', 14)
        })

        const title = el('div', {
            class: 'card-title',
            text: record.title || 'Untitled'
        })

        const contentWrapper = el('div', { class: 'card-content' }, title)

        const visibleProperties = this.schema.filter(p => p.visible && !p.isTitle && p.id !== this.viewState.groupBy)
        if (visibleProperties.length > 0) {
            const propsContainer = el('div', { class: 'card-properties-preview' })
            let compactRow = null

            visibleProperties.forEach(property => {
                const value = record.values[property.id]
                if (value !== null && value !== undefined && value !== '' && (!Array.isArray(value) || value.length > 0)) {
                    const isCompact = this.isCompactProperty(property)
                    if (isCompact && compactRow) return compactRow.appendChild(this.createPill(property, value))
                    const propEl = el('div', { class: 'card-property' })
                    if (isCompact) compactRow = propEl

                    if (property.type === 'checkbox') {
                        const checkbox = el('span', {
                            class: value ? 'card-checkbox checked' : 'card-checkbox',
                            html: icon('check', 12)
                        })
                        const label = el('span', { text: property.name })
                        propEl.appendChild(checkbox)
                        propEl.appendChild(label)
                    } else if (this.isSelectType(property.type)) {
                        const values = Array.isArray(value) ? value : [value]
                        values.forEach(val => propEl.appendChild(this.createPill(property, val)))
                    } else if (Array.isArray(value)) {
                        propEl.textContent = value.join(', ')
                    } else if (property.type === 'date') {
                        propEl.textContent = this.formatDate(value)
                    } else {
                        propEl.textContent = String(value)
                    }

                    propsContainer.appendChild(propEl)
                }
            })

            if (propsContainer.children.length > 0) {
                contentWrapper.appendChild(propsContainer)
            }
        }

        const cardEl = el('div', {
            class: 'card',
            onclick: (e) => {
                if (e.target === dragHandle || dragHandle.contains(e.target)) return
                this.openCardModal(record.id)
            }
        }, dragHandle, contentWrapper)
        
        cardEl.dataset.recordId = record.id
        return cardEl
    }

    createPill(property, value) {
        const pill = el('span', { class: 'card-property-pill', text: value })
        const color = property.optionColors?.[value]
        if (color) {
            pill.style.backgroundColor = color
            pill.style.color = this.getContrastColor(color)
        }
        return pill
    }

    isCompactProperty(property) {
        return property.type === 'select' && property.options?.length > 0 && property.options.every(o => o.length <= 3)
    }

    // ===== Modal Management =====
    openCardModal(recordId) {
        this.currentCardId = recordId
        const record = this.getRecord(recordId)
        if (!record) return

        const titleInput = qs('#cardTitle')
        titleInput.value = record.title ?? ''

        const descriptionInput = qs('#cardDescription')
        descriptionInput.value = record.description || ''

        this.buildCardProperties(record)

        const modal = qs('#cardModal')
        modal.classList.remove('hidden')
    }

    createPropertyFieldElement(record, property) {
        const field = document.createElement('div')
        field.className = 'property-field'
        field.dataset.propertyId = property.id
        field.dataset.definition = this.definitionKey(property)

        const header = document.createElement('div')
        header.className = 'property-field-header'

        const label = document.createElement('label')
        label.className = 'property-field-label'
        label.textContent = property.name
        label.onclick = () => this.openPropertyEditorModal(record, this.getProperty(property.id) ?? property)

        header.appendChild(label)
        field.appendChild(header)

        const valueContainer = document.createElement('div')
        valueContainer.className = 'property-field-value'

        switch (property.type) {
            case 'text':
                valueContainer.appendChild(this.createSimpleInput(record, property, 'text', i => i.value || null))
                break
            case 'number':
                valueContainer.appendChild(this.createSimpleInput(record, property, 'number', i => i.value ? Number(i.value) : null))
                break
            case 'date':
                valueContainer.appendChild(this.createSimpleInput(record, property, 'date', i => i.value || null))
                break
            case 'checkbox':
                valueContainer.appendChild(this.createSimpleInput(record, property, 'checkbox', i => i.checked ? true : false))
                break
            case 'select':
                valueContainer.appendChild(this.createSelectButtons(record, property, false))
                break
            case 'multi-select':
                valueContainer.appendChild(this.createSelectButtons(record, property, true))
                break
        }

        field.appendChild(valueContainer)
        return field
    }

    openPropertyEditorModal(record, property) {
        this.currentPropertyId = property.id
        this.propertyEditorBase = structuredClone(property)

        const title = qs('#propertyEditorTitle')
        title.textContent = `Edit "${property.name}"`

        const nameInput = qs('#propertyNameInput')
        nameInput.value = property.name

        const typeSelect = qs('#propertyTypeSelect')
        typeSelect.value = property.type

        this.optionDraft = (property.options || []).map(value => ({ original: value, value, color: property.optionColors?.[value] }))
        this.renderOptionsEditor()

        const optionsContainer = qs('#optionsContainer')
        const toggleOptions = () => optionsContainer.classList.toggle('hidden', !this.isSelectType(typeSelect.value))
        toggleOptions()
        typeSelect.onchange = toggleOptions

        const modal = qs('#propertyEditorModal')
        modal.classList.remove('hidden')
    }

    renderOptionsEditor() {
        const optionsList = qs('#optionsList')
        optionsList.innerHTML = ''

        this.optionDraft.forEach(item => {
            optionsList.appendChild(this.createOptionItem(item, () => {
                this.optionDraft = this.optionDraft.filter(i => i !== item)
                this.renderOptionsEditor()
            }))
        })

        this.optionsSortable ??= window.Sortable?.create(optionsList, {
            handle: '.option-drag-handle',
            animation: 150,
            ghostClass: 'sortable-ghost',
            onEnd: ({ oldIndex, newIndex }) => {
                const [moved] = this.optionDraft.splice(oldIndex, 1)
                this.optionDraft.splice(newIndex, 0, moved)
            }
        })
    }

    applyOptionChanges(property, draft, records) {
        const kept = draft.map(i => ({ ...i, value: i.value.trim() || i.original })).filter(i => i.value)
        const keptValues = new Set(kept.map(i => i.value))
        const renames = new Map(kept.filter(i => i.original != null).map(i => [i.original, i.value]))
        const removed = new Set((property.options || []).filter(o => !renames.has(o) && !keptValues.has(o)))
        const mapValue = v => removed.has(v) ? null : (renames.get(v) ?? v)
        const mapList = list => [...new Set(list.map(mapValue).filter(v => v !== null))]

        const changedValues = []
        records.forEach(record => {
            const value = record.values[property.id]
            if (value === null || value === undefined) return
            const mapped = Array.isArray(value) ? mapList(value) : mapValue(value)
            const next = Array.isArray(mapped) && mapped.length === 0 ? null : mapped
            record.values[property.id] = next
            if (JSON.stringify(next) !== JSON.stringify(value)) changedValues.push({ cardId: record.id, value: next })
        })

        return {
            options: [...new Set(kept.map(i => i.value))],
            optionColors: Object.fromEntries(kept.filter(i => i.color).map(i => [i.value, i.color])),
            columnOrder: mapList(property.columnOrder || []),
            changedValues
        }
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

    showImportConfirmation(file) {
        const cardCount = this.records.length
        const propertyCount = this.schema.filter(p => !p.isTitle).length
        
        const bodyContent = [
            el('p', { 
                class: 'import-warning',
                text: 'This will replace your current database:'
            }),
            el('ul', { class: 'import-stats' },
                el('li', { text: `${cardCount} ${this.pluralize(cardCount, 'card')}` }),
                el('li', { text: `${propertyCount} custom ${this.pluralize(propertyCount, 'property', 'properties')}` })
            ),
            el('p', { 
                class: 'import-info',
                text: 'Would you like to download a backup before importing?'
            })
        ]
        
        const actions = [
            el('button', { 
                class: 'btn',
                text: 'Cancel',
                onclick: () => this.closeModal(modal)
            }),
            el('button', { 
                class: 'btn btn-secondary',
                text: 'Download current & import',
                onclick: () => {
                    this.downloadCurrentDatabase()
                    this.loadFromFile(file)
                    this.closeModal(modal)
                }
            }),
            el('button', { 
                class: 'btn btn-primary',
                text: 'Import without backup',
                onclick: () => {
                    this.loadFromFile(file)
                    this.closeModal(modal)
                }
            })
        ]
        
        const modal = this.createModal('Import database?', bodyContent, actions)
        modal.classList.add('import-confirmation-modal')
        document.body.appendChild(modal)
    }

    downloadCurrentDatabase() {
        const json = this.exportToJSON()
        this.downloadJSON(json, `kanban-backup-${this.getTimestampForFilename()}.json`)
    }

    async loadFromFile(file) {
        let data
        try {
            data = JSON.parse(await file.text())
            this.validateImportData(data)
            this.normalizeImportedData(data)
        } catch (error) {
            alert('Error loading JSON: ' + error.message)
            return
        }
        const properties = Object.fromEntries(data.schema.map((p, i) => [p.id, this.toStoredProperty(p, i)]))
        const ops = [
            { kind: 'setBoard', data: { properties } },
            ...this.records.map(r => ({ kind: 'deleteCard', cardId: r.id })),
            ...data.records.map(r => ({ kind: 'setCard', cardId: r.id, data: this.toStoredCard(r) }))
        ]
        const promise = this.write(() => store.commitBatch(this.boardId, ops))
        if (!promise) return
        try {
            await promise
        } catch (error) {
            this.showBanner(`Import stopped partway: ${error.message}. Import the file again to finish.`, 5000)
            return
        }
        this.viewState.groupBy = data.viewState?.groupBy ?? null
        this.saveViewSettings()
        this.updateGroupByDropdown()
        this.render()
        const cardCount = data.records.length
        alert(`Database loaded successfully!\n${cardCount} ${this.pluralize(cardCount, 'card')} imported`)
    }

    setupDragAndDrop() {
        const body = document.body
        
        // Check if drag contains files
        const hasFiles = (e) => {
            return e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.includes('Files')
        }
        
        // Prevent default drag behaviors only for file drops
        ;['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
            body.addEventListener(eventName, (e) => {
                if (hasFiles(e)) {
                    e.preventDefault()
                    e.stopPropagation()
                }
            }, false)
        })

        // Add visual feedback on drag only for file drops
        body.addEventListener('dragenter', (e) => {
            if (hasFiles(e)) {
                body.classList.add('drag-active')
            }
        })

        body.addEventListener('dragleave', (e) => {
            if (hasFiles(e) && e.target === body) {
                body.classList.remove('drag-active')
            }
        })

        body.addEventListener('drop', (e) => {
            if (!hasFiles(e)) return
            
            body.classList.remove('drag-active')
            
            const files = e.dataTransfer.files
            if (files.length === 0 || !this.canWrite()) return

            const file = files[0]
            
            // Check if it's a JSON file
            if (!file.name.endsWith('.json')) {
                alert('Please drop a JSON file')
                return
            }

            // Show confirmation modal
            this.showImportConfirmation(file)
        })
    }

    setupSortables() {
        // Setup column reordering
        const columnsWrapper = qs('.columns-wrapper')
        if (columnsWrapper) {
            Sortable.create(columnsWrapper, {
                animation: 150,
                ghostClass: 'sortable-ghost',
                handle: '.column-header',
                onStart: () => this.startDrag(),
                onEnd: (evt) => {
                    this.endDrag()
                    if (!this.viewState.groupBy) return
                    const property = this.getProperty(this.viewState.groupBy)
                    if (!property) return
                    
                    // Get new column order
                    const columns = Array.from(columnsWrapper.querySelectorAll('.column'))
                    const newOrder = columns.map(col => col.dataset.columnKey).filter(key => key !== '__empty__')
                    
                    this.write(() => store.updateBoard(this.boardId, { [`properties.${property.id}.columnOrder`]: newOrder }))
                }
            })
        }

        // Setup card reordering within columns
        const lists = qsa('.cards-list')
        lists.forEach(list => {
            Sortable.create(list, {
                group: 'cards',
                animation: 150,
                ghostClass: 'sortable-ghost',
                handle: '.card-drag-handle',
                onStart: () => this.startDrag(),
                onEnd: (evt) => {
                    this.dragActive = false
                    const recordId = evt.item.dataset.recordId
                    const sourceColumn = evt.from.dataset.columnKey
                    const destColumn = evt.to.dataset.columnKey

                    const record = this.getRecord(recordId)
                    if (!record) return this.endDrag()

                    const updates = new Map()
                    const groupProperty = this.getProperty(this.viewState.groupBy)
                    if (sourceColumn !== destColumn && groupProperty) {
                        const value = this.columnKeyToValue(groupProperty, destColumn, record.values[groupProperty.id], sourceColumn)
                        updates.set(recordId, { [`values.${groupProperty.id}`]: value })
                    }
                    Array.from(evt.to.querySelectorAll('.card')).forEach((cardEl, index) => {
                        const rec = this.getRecord(cardEl.dataset.recordId)
                        if (rec && rec.position !== index) updates.set(rec.id, { ...updates.get(rec.id), position: index })
                    })
                    const ops = [...updates].map(([cardId, data]) => ({ kind: 'updateCard', cardId, data }))
                    if (ops.length) this.write(() => store.commitBatch(this.boardId, ops))
                    this.endDrag()
                }
            })
        })
    }

    // ===== Utility =====
    generateId() {
        return Date.now().toString(36) + Math.random().toString(36).substr(2)
    }

    pluralize(count, singular, plural = null) {
        if (count === 1) return singular
        return plural || singular + 's'
    }

    getTimestampForFilename() {
        const now = new Date()
        const date = now.toISOString().split('T')[0]
        const time = now.toTimeString().slice(0, 5).replace(':', '-')
        return `${date}-${time}`
    }

    downloadJSON(data, filename) {
        const json = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
        const blob = new Blob([json], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = filename
        link.click()
        URL.revokeObjectURL(url)
    }

    isSelectType(type) {
        return type === 'select' || type === 'multi-select'
    }

    validateImportData(data) {
        if (!data.schema || !data.records) {
            throw new Error('Invalid JSON format: missing schema or records')
        }
        const checkIds = (items, label) => {
            const seen = new Set()
            items.forEach(item => {
                const id = item?.id
                if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id) || /^__.*__$/.test(id)) throw new Error(`Invalid ${label} ID: ${JSON.stringify(id)}`)
                if (seen.has(id)) throw new Error(`Duplicate ${label} ID: ${id}`)
                seen.add(id)
            })
        }
        checkIds(data.schema, 'property')
        checkIds(data.records, 'record')
        return true
    }

    normalizeImportedData(data) {
        // For each select/multi-select property, collect all values used in records
        // and add any missing ones to the property's options array
        data.schema.forEach(property => {
            if (!this.isSelectType(property.type)) return
            
            const existingOptions = property.options || []
            const existingSet = new Set(existingOptions)
            const newValues = []
            
            // Collect values from records that aren't already in options
            data.records.forEach(record => {
                const value = record.values?.[property.id]
                if (value === null || value === undefined) return
                
                if (Array.isArray(value)) {
                    value.forEach(v => {
                        if (!existingSet.has(v) && !newValues.includes(v)) {
                            newValues.push(v)
                        }
                    })
                } else {
                    if (!existingSet.has(value) && !newValues.includes(value)) {
                        newValues.push(value)
                    }
                }
            })
            
            // Preserve original order, append new values at the end
            property.options = [...existingOptions, ...newValues]
        })
        this.coerceTypedValues(data.schema, data.records)

        return data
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

// Initialize app when DOM is ready
ready(() => {
    window.app = new KanbanApp()
})
