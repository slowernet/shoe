const pad = n => String(n).padStart(2, '0')

export const defaultBoardName = date => `Untitled - ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`

export const isNetworkError = error => ['unavailable', 'deadline-exceeded'].includes(error?.code)

export const boardDisplayName = board => board.name || (board.createdAt ? defaultBoardName(board.createdAt) : 'Untitled')

export function deepEqual(a, b) {
    if (a === b) return true
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
    if (Array.isArray(a) !== Array.isArray(b)) return false
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && deepEqual(a[key], b[key]))
}

export function getContrastColor(hexColor) {
    // Convert hex to RGB
    const r = parseInt(hexColor.slice(1, 3), 16)
    const g = parseInt(hexColor.slice(3, 5), 16)
    const b = parseInt(hexColor.slice(5, 7), 16)
    // Calculate luminance
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    return luminance > 0.5 ? '#000000' : '#ffffff'
}

export function formatDate(dateStr) {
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

export function getColorPalette() {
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

export function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2)
}

export function pluralize(count, singular, plural = null) {
    if (count === 1) return singular
    return plural || singular + 's'
}

export function getTimestampForFilename() {
    const now = new Date()
    const date = now.toISOString().split('T')[0]
    const time = now.toTimeString().slice(0, 5).replace(':', '-')
    return `${date}-${time}`
}

export function downloadJSON(data, filename) {
    const json = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
}

export const utilMethods = { deepEqual, getContrastColor, formatDate, getColorPalette, generateId, pluralize, getTimestampForFilename, downloadJSON }
