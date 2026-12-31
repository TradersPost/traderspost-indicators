// What a clock on the wall shows in a time zone, with `Intl` and nothing else.

/** A moment on the clock of a time zone. */
export interface WallClock {
    /** As `2026-12-31`. */
    day: string
    /** Minutes since midnight. */
    minute: number
    /** From 1 for Monday to 7 for Sunday. */
    weekday: number
}

const MINUTE = 60_000
/** Every change of the clocks so far was at a full quarter of an hour in UTC. */
const QUARTER = 15 * MINUTE
const DAY = 86_400_000

const DAY_FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/

/** Whether it is a day as `2026-12-31`, and one that exists. */
export function isDay(text: string): boolean {
    const found = DAY_FORMAT.exec(text)
    if (found === null) {
        return false
    }
    const time = Date.UTC(
        Number(found[1]),
        Number(found[2]) - 1,
        Number(found[3]),
    )

    return new Date(time).toISOString().slice(0, 10) === text
}

function timeOf(day: string): number {
    if (!isDay(day)) {
        throw new Error(`Not a day as 2026-12-31: ${day}`)
    }

    return Date.parse(`${day}T00:00:00Z`)
}

/** The day this many days later, or earlier with a negative count. */
export function addDays(day: string, count: number): string {
    return new Date(timeOf(day) + count * DAY).toISOString().slice(0, 10)
}

/** From 1 for Monday to 7 for Sunday. */
export function weekdayOf(day: string): number {
    return new Date(timeOf(day)).getUTCDay() || 7
}

/**
 * What a clock shows in a time zone, as `America/Chicago`. Make it once: finding out about a zone takes a while.
 * It throws for a zone the runtime does not know.
 */
export function wallClock(timezone: string): (time: number) => WallClock {
    let format: Intl.DateTimeFormat
    try {
        format = new Intl.DateTimeFormat('en-CA', {
            timeZone: timezone,
            hourCycle: 'h23',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        })
    } catch {
        throw new Error(`Not a time zone as America/Chicago: ${timezone}`)
    }
    const offsetAt = (time: number): number => {
        const parts = Object.fromEntries(
            format
                .formatToParts(time)
                .map(({ type, value }) => [type, Number(value)]),
        )

        return (
            Date.UTC(
                parts.year ?? 0,
                (parts.month ?? 1) - 1,
                parts.day ?? 1,
                parts.hour ?? 0,
                parts.minute ?? 0,
            ) - time
        )
    }
    // Most days have one offset from start to end. Only a day on which the clocks change is looked at in quarters of an hour.
    const days = new Map<number, number | null>()
    const quarters = new Map<number, number>()
    const offsetOf = (time: number): number => {
        const day = Math.floor(time / DAY)
        let whole = days.get(day)
        if (whole === undefined) {
            const start = offsetAt(day * DAY)
            whole = start === offsetAt((day + 1) * DAY - MINUTE) ? start : null
            days.set(day, whole)
        }
        if (whole !== null) {
            return whole
        }
        const quarter = Math.floor(time / QUARTER)
        let offset = quarters.get(quarter)
        if (offset === undefined) {
            offset = offsetAt(quarter * QUARTER)
            quarters.set(quarter, offset)
        }

        return offset
    }

    return time => {
        if (!Number.isFinite(time)) {
            throw new Error(`Not a time in milliseconds: ${time}`)
        }
        const there = new Date(time + offsetOf(time))

        return {
            day: there.toISOString().slice(0, 10),
            minute: there.getUTCHours() * 60 + there.getUTCMinutes(),
            weekday: there.getUTCDay() || 7,
        }
    }
}
