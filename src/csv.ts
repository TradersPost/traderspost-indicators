// Reads a daily history file of Cboe: DATE,OPEN,HIGH,LOW,CLOSE with one line a day, or DATE and one column with the values.
import { isDay } from './clock.ts'
import { type IndexClose, IndexHistory, indexName } from './history.ts'

const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/

/** `12/30/2026` as Cboe writes it, or `2026-12-30`. Null for anything else. */
function dayOf(text: string): string | null {
    const found = US_DATE.exec(text)
    const day =
        found === null
            ? text
            : `${found[3]}-${found[1]?.padStart(2, '0')}-${found[2]?.padStart(2, '0')}`

    return isDay(day) ? day : null
}

/**
 * The closes in the text of a history file of Cboe. A line without a close is left out, as the file has for a day without a value. It throws
 * when the text is not such a file, and says which line is wrong.
 */
export function parseHistory(index: string, text: string): IndexHistory {
    const name = indexName(index)
    const lines = text
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .map(line => line.trim())
    const start = lines.findIndex(line => line !== '')
    const columns = (lines[start] ?? '')
        .split(',')
        .map(column => column.trim().toUpperCase())
    const dayAt = columns.indexOf('DATE')
    const closeAt = columns.includes('CLOSE')
        ? columns.indexOf('CLOSE')
        : columns.length === 2
          ? 1 - dayAt
          : -1
    if (dayAt < 0 || closeAt < 0) {
        throw new Error(
            `The file of ${name} does not start with DATE and CLOSE columns: ${(lines[start] ?? '').slice(0, 80)}`,
        )
    }
    const closes: IndexClose[] = []
    for (let at = start + 1; at < lines.length; at++) {
        const line = lines[at] ?? ''
        if (line === '') {
            continue
        }
        const cells = line.split(',')
        const day = dayOf((cells[dayAt] ?? '').trim())
        if (day === null) {
            throw new Error(
                `Line ${at + 1} of the file of ${name} has no date as 12/30/2026: ${line.slice(0, 80)}`,
            )
        }
        const value = (cells[closeAt] ?? '').trim()
        if (value === '') {
            continue
        }
        const close = Number(value)
        if (!Number.isFinite(close) || close <= 0) {
            throw new Error(
                `Line ${at + 1} of the file of ${name} has no close above zero: ${line.slice(0, 80)}`,
            )
        }
        closes.push({ day, close })
    }
    if (closes.length === 0) {
        throw new Error(`The file of ${name} has no closes`)
    }

    return new IndexHistory(name, closes)
}
