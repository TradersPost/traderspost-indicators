// What each chart shows of an indicator, for an app that says so beside the chart.

/** Keeps what each chart shows, by the id Vela gives the indicator on it, and tells when it changes. */
export class Shown<What> {
    #of = new Map<string, What>()
    #listeners = new Set<() => void>()

    get all(): readonly What[] {
        return [...this.#of.values()]
    }

    /** Null when the chart does not show it any more. */
    tell(id: string, what: What | null): void {
        if (what === null) {
            this.#of.delete(id)
        } else {
            this.#of.set(id, what)
        }
        for (const listener of this.#listeners) {
            listener()
        }
    }

    /** Calls back when what a chart shows has changed. What comes back ends that. */
    subscribe(listener: () => void): () => void {
        this.#listeners.add(listener)

        return () => {
            this.#listeners.delete(listener)
        }
    }
}
