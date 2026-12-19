import { PrefsStore } from "./prefs-store.js";
import { SettingsReader } from "./settings-reader.js";

const QQBOT_EFFORT = (() => {
    const raw = process.env.QQBOT_REASONING_EFFORT;
    if (raw === undefined) return 'high';
    const v = String(raw).trim().toLowerCase();
    return v === '' || v === '0' || v === 'off' ? '' : v;
})();

export class ModelResolver {
    prefs;
    settings;
    config;
    logger;
    host;
    constructor(ctx, config, logger, host = undefined) {
        this.config = config;
        this.logger = logger;
        this.host = host;
        this.prefs = new PrefsStore(config.debug ? (msg) => this.logger?.debug(msg) : undefined, { onError: (msg) => this.logger?.warn(`im-qqbot: ${msg}`) });
        this.settings = new SettingsReader();
    }
    getEffectiveRoute(sessionKey) {
        return this.withEffort(this.prefs.getOverride(sessionKey) ?? this.resolveDefault());
    }
    withEffort(route) {
        if (!route || !QQBOT_EFFORT) return route;
        if (String(route.provider || '').toLowerCase().startsWith('qwen-local')) return route;
        return { ...route, reasoningEffort: QQBOT_EFFORT };
    }
    getResumeRoute(sessionKey) {
        const override = this.prefs.getOverride(sessionKey);
        if (override)
            return this.withEffort(override);
        if (this.config.provider && this.config.model) {
            return this.withEffort({ provider: this.config.provider, model: this.config.model });
        }
        return this.withEffort(this.resolveDefault());
    }
    setOverride(sessionKey, route) {
        this.prefs.setOverride(sessionKey, route);
    }
    clearOverride(sessionKey) {
        this.prefs.clearOverride(sessionKey);
    }
    hasOverride(sessionKey) {
        return this.prefs.hasOverride(sessionKey);
    }
    getSessionId(sessionKey) {
        return this.prefs.getSessionId(sessionKey);
    }
    findSessionKey(sessionId) {
        return this.prefs.findSessionKey(sessionId);
    }
    setSessionId(sessionKey, sessionId) {
        this.prefs.setSessionId(sessionKey, sessionId);
    }
    clearSessionId(sessionKey) {
        this.prefs.clearSessionId(sessionKey);
    }
    getPreset(sessionKey) {
        return this.prefs.getPreset(sessionKey);
    }
    setPreset(sessionKey, presetId) {
        this.prefs.setPreset(sessionKey, presetId);
    }
    clearPreset(sessionKey) {
        return this.prefs.clearPreset(sessionKey);
    }
    resolveDefault() {
        if (this.config.provider && this.config.model) {
            return this.withEffort({ provider: this.config.provider, model: this.config.model });
        }
        const fromSettings = this.settings.readDefaultRoute();
        if (fromSettings)
            return this.withEffort(fromSettings);
        const fromHost = this.readFromHost();
        if (fromHost)
            return this.withEffort(fromHost);
        if (!this._fallbackWarned) {
            this._fallbackWarned = true;
            this.logger?.warn('ModelResolver: 宿主 agentDefaultModel 不可用，使用本机兜底路由 deepseek-account/deepseek-flash');
        }
        return this.withEffort({ provider: 'deepseek-account', model: 'deepseek-flash' });
    }
    async listModels() {
        const llm = this.getLlmService();
        if (!llm)
            return this.settings.readModels();
        try {
            const providers = llm.listProviders();
            const entries = [];
            for (const provider of providers) {
                const providerId = typeof provider === 'string' ? provider : provider.id;
                try {
                    const models = await llm.listModels(providerId);
                    for (const model of models) {
                        entries.push({ provider: providerId, id: model.id, name: model.name });
                    }
                }
                catch (err) {
                    this.logger?.debug(`ModelResolver: provider ${providerId} 模型列表获取失败: ${err instanceof Error ? err.message : String(err)}`);
                }
            }
            if (entries.length > 0)
                return entries;
        }
        catch (err) {
            this.logger?.warn(`ModelResolver: 动态发现模型失败，回退 settings.yaml: ${err instanceof Error ? err.message : String(err)}`);
        }
        return this.settings.readModels();
    }
    listProviders() {
        const llm = this.getLlmService();
        if (llm) {
            const providers = llm.listProviders();
            if (providers.length > 0) {
                const first = providers[0];
                if (typeof first === 'string')
                    return providers;
                return providers.map((p) => p.id);
            }
        }
        return this.settings.readProviders();
    }
    readFromHost() {
        try {
            const host = this.host;
            const agentDefaultModel = host && typeof host.agentDefaultModel === 'function' ? host.agentDefaultModel() : undefined;
            if (agentDefaultModel && typeof agentDefaultModel.currentSelection === 'function') {
                const selection = agentDefaultModel.currentSelection();
                if (selection?.provider && selection?.model) {
                    return { provider: selection.provider, model: selection.model };
                }
            }
        }
        catch (err) {
            if (this.config.debug) {
                this.logger?.debug(`ModelResolver: host service failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        return undefined;
    }
    getLlmService() {
        try {
            const host = this.host;
            const llm = host && typeof host.llm === 'function' ? host.llm() : undefined;
            if (llm && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
                return llm;
            }
        }
        catch (err) {
            this.logger?.warn(`ModelResolver: host llm 服务访问失败: ${err instanceof Error ? err.message : String(err)}`);
        }
        return undefined;
    }
}
//# sourceMappingURL=model-resolver.js.map