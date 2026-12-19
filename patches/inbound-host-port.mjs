function serviceOf(manager, name) {
    try {
        const host = manager?.host;
        if (host && typeof host.globalService === 'function') {
            const viaHost = host.globalService(name);
            if (viaHost !== undefined) return viaHost;
        }
    } catch {  }
    try {
        const ctx = manager?.ctx;
        if (ctx && typeof ctx.get === 'function') return ctx.get(name);
    } catch {  }
    return undefined;
}

export function hostServicesOf(manager) {
    return {
        globalService(name) {
            return serviceOf(manager, name);
        },
    };
}

export function hostServiceOf(manager, name) {
    return serviceOf(manager, name);
}
