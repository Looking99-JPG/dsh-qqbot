export class SessionEpochs {
    map = new Map();
    current(key) {
        return this.map.get(key) ?? 0;
    }
    get(key) {
        return this.current(key);
    }
    bump(key) {
        const next = this.current(key) + 1;
        this.map.set(key, next);
        return next;
    }
    isCurrent(key, epoch) {
        return this.current(key) === epoch;
    }
}
