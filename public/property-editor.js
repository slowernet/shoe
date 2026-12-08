import * as store from '/store.js'

export const propertyEditorMethods = {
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
    },

    closePropertyEditor() {
        this.propertyEditorBase = null
        qs('#propertyEditorModal').classList.add('hidden')
    },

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
    },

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
    },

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
    },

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
    },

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
    },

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
    },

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
    },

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
    },

    setupPropertyEditorListeners() {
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
    }
}
