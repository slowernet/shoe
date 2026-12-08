import * as store from '/store.js'

export const LEGACY_KEYS = ['kanban_schema', 'kanban_records', 'kanban_view']

export const importExportMethods = {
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
    },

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
    },

    coerceTypedValues(schema, records) {
        schema.forEach(({ id, type }) => {
            if (type !== 'checkbox' && type !== 'number') return
            records.forEach(({ values }) => {
                const v = values?.[id]
                if (typeof v !== 'string') return
                values[id] = type === 'checkbox' ? v === 'true' : (v.trim() === '' || isNaN(v) ? null : Number(v))
            })
        })
    },

    exportToJSON() {
        const data = {
            version: '1.0',
            schema: this.schema,
            records: this.records,
            viewState: this.viewState,
            exportedAt: new Date().toISOString()
        }
        return JSON.stringify(data, null, 2)
    },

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
    },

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
    },

    downloadCurrentDatabase() {
        const json = this.exportToJSON()
        this.downloadJSON(json, `kanban-backup-${this.getTimestampForFilename()}.json`)
    },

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
    },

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
}
