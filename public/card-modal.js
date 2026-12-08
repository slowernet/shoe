const PROPERTY_TYPE_ICONS = { select: 'circle-chevron-down', 'multi-select': 'list', number: 'hash', date: 'calendar', text: 'text', checkbox: 'square-check' }

export const cardModalMethods = {
    refreshOpenCard() {
        if (this.currentCardId && !qs('#cardDrawer').classList.contains('hidden')) this.updateCardModal(this.getRecord(this.currentCardId))
    },

    saveCardAndRender() {
        this.showSavedIndicator()
    },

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
    },

    buildCardProperties(record) {
        const container = qs('#cardPropertiesContainer')
        const properties = this.schema.filter(p => !p.isTitle)
        container.replaceChildren(...properties.map(property => this.createPropertyFieldElement(record, property)))
        container.dataset.propertyIds = properties.map(p => p.id).join('|')
    },

    definitionKey({ name, type, options, optionColors }) {
        return JSON.stringify([name, type, options ?? [], Object.entries(optionColors ?? {}).sort()])
    },

    isTextEntry(el) {
        return el?.tagName === 'TEXTAREA' || (el?.tagName === 'INPUT' && ['text', 'number', 'date'].includes(el.type))
    },

    focusedTextEntry(scope) {
        const active = document.activeElement
        return scope?.contains(active) && this.isTextEntry(active) ? active : null
    },

    setTextValue(el, value) {
        if (el === document.activeElement) return this.updateOnBlur(el)
        el.value = value
    },

    updateOnBlur(el) {
        if (el.dataset.updateOnBlur) return
        el.dataset.updateOnBlur = 'true'
        el.addEventListener('blur', () => {
            delete el.dataset.updateOnBlur
            this.refreshOpenCard()
        }, { once: true })
    },

    closeCardModal() {
        this.closeDrawer('#cardDrawer')
    },

    openPropertyNameDrawer() {
        qs('#newPropertyNameInput').value = ''
        qs('#newPropertyTypeSelect').value = 'text'
        this.openDrawer('#propertyNameDrawer')
        qs('#newPropertyNameInput').focus()
    },

    createSimpleInput(record, property, type, valueTransform) {
        const input = document.createElement('input')
        input.type = type
        input.className = type === 'checkbox' ? 'property-field-checkbox' : 'property-field-input'
        if (type === 'text' || type === 'number') input.placeholder = 'Empty'
        
        const value = record.values[property.id]
        if (type === 'checkbox') {
            input.checked = Boolean(value)
        } else {
            input.value = value ?? ''
        }
        
        input.onchange = () => {
            this.setRecordPropertyValue(record.id, property.id, valueTransform(input))
            this.saveCardAndRender()
        }
        
        return input
    },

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
            
            const color = property.optionColors?.[option]
            if (isSelected && color) {
                btn.style.backgroundColor = color
                btn.style.color = this.getContrastColor(color)
            } else if (!isSelected && color) {
                btn.style.backgroundColor = `color-mix(in srgb, ${color} 35%, var(--color-bg))`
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
    },

    openCardModal(recordId) {
        this.currentCardId = recordId
        const record = this.getRecord(recordId)
        if (!record) return

        const titleInput = qs('#cardTitle')
        titleInput.value = record.title ?? ''

        const descriptionInput = qs('#cardDescription')
        descriptionInput.value = record.description || ''

        this.buildCardProperties(record)

        this.openDrawer('#cardDrawer')
    },

    createPropertyFieldElement(record, property) {
        const field = document.createElement('div')
        field.className = 'property-field'
        field.dataset.propertyId = property.id
        field.dataset.definition = this.definitionKey(property)

        const header = document.createElement('div')
        header.className = 'property-field-header'

        const label = document.createElement('label')
        label.className = 'property-field-label'
        const typeIcon = el('span', { class: 'property-type-icon', html: icon(PROPERTY_TYPE_ICONS[property.type] ?? 'text', 14) })
        typeIcon.dataset.type = property.type
        label.append(typeIcon, property.name)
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
    },

    setupCardModalListeners() {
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

        qs('#addPropertyBtn').onclick = () => this.openPropertyNameDrawer()
        qs('#cancelPropertyNameBtn').onclick = () => this.closeDrawer('#propertyNameDrawer')

        qs('#confirmPropertyNameBtn').onclick = () => {
            const name = qs('#newPropertyNameInput').value.trim()
            const type = qs('#newPropertyTypeSelect').value
            if (name) {
                const property = this.addProperty(name, type, [])
                this.updateGroupByDropdown()
                if (this.isSelectType(type)) this.openPropertyEditorModal(null, property)
                else this.closeDrawer('#propertyNameDrawer')
            }
        }

        qs('#newPropertyNameInput').onkeypress = (e) => {
            if (e.key === 'Enter') {
                qs('#confirmPropertyNameBtn').click()
            }
        }
    }
}
