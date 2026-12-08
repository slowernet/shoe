import * as store from '/store.js'

export const boardMethods = {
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
    },

    columnKeyToValue(property, columnKey, currentValue = null, sourceKey = null) {
        if (columnKey === '__empty__') return null
        if (property.type === 'number') return Number(columnKey)
        if (property.type === 'checkbox') return columnKey === 'true'
        if (property.type !== 'multi-select') return columnKey
        const rest = Array.isArray(currentValue) ? currentValue.filter(v => v !== columnKey && v !== sourceKey) : []
        return [columnKey, ...rest]
    },

    render() {
        if (this.dragActive) {
            this.renderPending = true
            return
        }
        this.renderBoard()
    },

    startDrag() {
        this.dragActive = true
    },

    endDrag() {
        this.dragActive = false
        if (!this.renderPending) return
        this.renderPending = false
        this.render()
    },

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
    },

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
    },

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
    },

    createPill(property, value) {
        const pill = el('span', { class: 'card-property-pill', text: value })
        const color = property.optionColors?.[value]
        if (color) {
            pill.style.backgroundColor = color
            pill.style.color = this.getContrastColor(color)
        }
        return pill
    },

    isCompactProperty(property) {
        return property.type === 'select' && property.options?.length > 0 && property.options.every(o => o.length <= 3)
    },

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
                delay: 150,
                delayOnTouchOnly: true,
                forceFallback: true,
                fallbackTolerance: 4,
                fallbackClass: 'card-dragging',
                fallbackOnBody: true,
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
}
