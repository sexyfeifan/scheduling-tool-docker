export function createLoadCoordinator({ request, onData, onStatus }) {
    let revision = 0;
    return {
        invalidate() { revision++; },
        async load() {
            const current = ++revision;
            onStatus('loading');
            try {
                const data = await request();
                if (current !== revision) return false;
                onData(data);
                onStatus('fresh');
                return true;
            } catch (error) {
                if (current === revision) onStatus('error', error);
                return false;
            }
        }
    };
}
