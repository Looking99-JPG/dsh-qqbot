var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
const WORKSPACE_TITLE = 'QQBot';
function statCapablePersistence(ctx) {
    const persistence = safeGet(ctx, 'sessionPersistence');
    return typeof persistence?.stat === 'function' ? persistence : undefined;
}
function workspaceRegistry(ctx) {
    const registry = safeGet(ctx, 'workspaceRegistry');
    return typeof registry?.create === 'function' ? registry : undefined;
}
function archiveRegistry(ctx) {
    const registry = safeGet(ctx, 'workspaceRegistry');
    if (registry === undefined)
        return undefined;
    return Array.isArray(registry.archivedSessionIds) || typeof registry.unarchiveSession === 'function'
        ? registry
        : undefined;
}
function presetsServiceFor(ctx) {
    const presets = safeGet(ctx, 'agentPresets');
    return typeof presets?.serviceFor === 'function' ? presets.serviceFor.bind(presets) : undefined;
}
const moduleCache = new Map();
const FORK_SEED_MODULES = ['@deepseek-ai/dsh-session', '@deepseek-ai/dsh-session/fork'];
function forkSeedFnOf(mod) {
    try {
        const fn = mod?.buildForkSeed;
        return typeof fn === 'function' ? fn : undefined;
    }
    catch {
        return undefined;
    }
}
async function importModule(spec, logger) {
    if (moduleCache.has(spec))
        return moduleCache.get(spec);
    let mod;
    try {
        mod = (await import(__rewriteRelativeImportExtension(spec)));
    }
    catch {
        mod = undefined;
        logger?.warn(`host adapter: module not resolvable: ${spec}`);
    }
    moduleCache.set(spec, mod);
    return mod;
}
export function createHostAdapter(ctx, logger) {
    const capabilities = [];
    capabilities.push('sessionEvents(s自适应)');
    capabilities.push(statCapablePersistence(ctx)
        ? 'sessionPersistence.stat(可用)'
        : 'sessionPersistence.stat(不可用，会话存在性判定降级)');
    capabilities.push(workspaceRegistry(ctx)
        ? 'workspaceRegistry.create(可用)'
        : 'workspaceRegistry.create(不可用，侧边栏工作区归属降级)');
    capabilities.push(archiveRegistry(ctx)?.archivedSessionIds !== undefined
        ? 'workspaceRegistry.archivedSessionIds(可用)'
        : 'workspaceRegistry.archivedSessionIds(不可用，无法判定会话归档)');
    capabilities.push(typeof archiveRegistry(ctx)?.unarchiveSession === 'function'
        ? 'workspaceRegistry.unarchiveSession(可用)'
        : 'workspaceRegistry.unarchiveSession(不可用，归档只能提示用户手动取消)');
    capabilities.push(presetsServiceFor(ctx)
        ? 'serviceFor(presets实例方法)'
        : 'serviceFor(serviceForAgent动态)');
    return {
        capabilities,
        sessionEvents(session) {
            if (typeof session.snapshotEvents === 'function')
                return session.snapshotEvents();
            const legacy = session.events;
            return Array.isArray(legacy) ? legacy : [];
        },
        async serviceFor(agent, name) {
            const instance = presetsServiceFor(ctx);
            if (instance) {
                try {
                    const found = instance(agent, name);
                    if (found)
                        return found;
                }
                catch {  }
            }
            const mod = await importModule('@deepseek-ai/dsh-agent-presets', logger);
            const fn = mod?.serviceForAgent;
            if (typeof fn !== 'function')
                return undefined;
            try {
                return fn(ctx, agent, name);
            }
            catch {
                return undefined;
            }
        },
        globalService(name) {
            return safeGet(ctx, name);
        },
        agentPresets() {
            return safeGet(ctx, 'agentPresets');
        },
        permissionPresets() {
            return safeGet(ctx, 'permissionPresets');
        },
        approval() {
            return safeGet(ctx, 'approval');
        },
        llm() {
            const llm = safeGet(ctx, 'llm');
            return llm && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function' ? llm : undefined;
        },
        agentDefaultModel() {
            const svc = safeGet(ctx, 'agentDefaultModel');
            return svc && typeof svc.currentSelection === 'function' ? svc : undefined;
        },
        async sessionHeader(sessionId) {
            const persistence = statCapablePersistence(ctx);
            if (!persistence)
                return undefined;
            try {
                return (await persistence.stat(sessionId))?.header;
            }
            catch {
                return undefined; 
            }
        },
        async sessionExists(sessionId) {
            const persistence = statCapablePersistence(ctx);
            if (!persistence)
                return undefined;
            return (await persistence.stat(sessionId)) !== undefined;
        },
        isSessionArchived(sessionId) {
            const registry = archiveRegistry(ctx);
            if (registry === undefined)
                return false;
            const archived = registry.archivedSessionIds;
            return Array.isArray(archived) && archived.includes(sessionId);
        },
        async unarchiveSession(sessionId) {
            const registry = archiveRegistry(ctx);
            if (typeof registry?.unarchiveSession !== 'function')
                return false;
            try {
                await registry.unarchiveSession(sessionId);
                return true;
            }
            catch (err) {
                logger?.warn?.(`host adapter: unarchive failed for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`);
                return false;
            }
        },
        async attachSessionToWorkspace(sessionId, cwd) {
            const registry = workspaceRegistry(ctx);
            if (!registry) {
                logger?.debug?.(`host adapter: workspaceRegistry 未挂载，跳过会话 ${sessionId} 的工作区归属`);
                return;
            }
            try {
                const workspace = await registry.create(cwd, WORKSPACE_TITLE);
                if (!workspace || typeof workspace.attachSession !== 'function') {
                    logger?.warn?.(`host adapter: workspaceRegistry.create 返回了无 attachSession 的对象，跳过会话 ${sessionId}`);
                    return;
                }
                await workspace.attachSession(sessionId);
                logger?.debug?.(`host adapter: attached session ${sessionId} to workspace ${workspace.path ?? cwd}`);
            }
            catch (err) {
                logger?.warn?.(`host adapter: workspace attach failed for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`);
            }
        },
        async buildForkSeed(events, boundary) {
            for (const spec of FORK_SEED_MODULES) {
                const mod = await importModule(spec, logger);
                const fn = forkSeedFnOf(mod);
                if (fn === undefined)
                    continue;
                try {
                    return fn(events, boundary);
                }
                catch {
                    return undefined;
                }
            }
            return undefined;
        },
    };
}
function safeGet(ctx, name) {
    try {
        return ctx.get(name);
    }
    catch {
        return undefined;
    }
}
export function _resetAdapterCache() {
    moduleCache.clear();
}
//# sourceMappingURL=adapter.js.map