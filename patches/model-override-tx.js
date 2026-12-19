export async function withModelOverrideRollback({ modelResolver, key, route, rebuild }) {
    const prevOverride = modelResolver.prefs.getOverride(key);
    modelResolver.setOverride(key, route);
    try {
        if (typeof rebuild === 'function')
            return await rebuild();
        return undefined;
    }
    catch (err) {
        if (prevOverride)
            modelResolver.setOverride(key, prevOverride);
        else
            modelResolver.clearOverride(key);
        throw err;
    }
}
