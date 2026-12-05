function cloneState(state) {
    return JSON.parse(JSON.stringify(state || {}));
}

// Only the dates owned by this mutation belong in its undo record. A response
// may also include unrelated changes made by another client while saving.
export function createUndoSnapshot(label, before, after, dates) {
    const changedDates = [...new Set(dates)].filter(date => JSON.stringify(before[date] || []) !== JSON.stringify(after[date] || []));
    if (!changedDates.length) return null;
    return {
        label,
        before: Object.fromEntries(changedDates.map(date => [date, cloneState(before[date] || [])])),
        after: Object.fromEntries(changedDates.map(date => [date, cloneState(after[date] || [])]))
    };
}

export function createUndoManager(limit = 30) {
    const stack = [];

    return {
        clear() {
            stack.length = 0;
        },
        canUndo() {
            return stack.length > 0;
        },
        push(entry) {
            stack.push({
                ...entry,
                before: cloneState(entry.before),
                after: cloneState(entry.after),
                time: Date.now()
            });

            if (stack.length > limit) {
                stack.shift();
            }
        },
        pop() {
            return stack.pop() || null;
        },
        getEntries() {
            return stack.slice();
        }
    };
}
