export function createMemoryRecall({ importModule = (spec) => import(spec) } = {}) {
    let memoryMod = null;
    let memoryLoadTried = false;
    let summaryMod = null;
    let summaryTried = false;
    let policyMod = null;
    let policyTried = false;
    async function getPolicyGate() {
        if (!policyTried) {
            policyTried = true;
            try {
                const pol = await importModule('@local/dsh-knowledge-policy-host/policy');
                const ad = await importModule('@local/dsh-knowledge-policy-host/adapters');
                if (pol?.admitKnowledge && ad?.buildTicket) policyMod = { pol, ad };
            } catch { policyMod = null; }
        }
        return policyMod;
    }
    async function getSummary() {
        if (!summaryTried) {
            summaryTried = true;
            try { summaryMod = await importModule('./session-summary.mjs'); } catch { summaryMod = null; }
        }
        return summaryMod;
    }
    async function recall({ text, senderId, scope, peerId, logger, crossGroup = false }) {
        let mem = '';
        try {
            if (!memoryLoadTried) {
                memoryLoadTried = true;
                for (const spec of ['./memory-store.js', '../media/memory-store.js']) {
                    try { memoryMod = await importModule(spec); break; } catch {  }
                }
                if (!memoryMod) logger?.info?.('[mem] 模块不在（部署缺 memory-store.js），自动召回关闭');
            }
            if (typeof memoryMod?.recall === 'function') {
                const _recallFn = typeof memoryMod?.recallAsync === 'function' ? memoryMod.recallAsync : memoryMod.recall;
                const out = String(await _recallFn({
                    text: String(text ?? ''), who: String(senderId ?? ''), scope,
                    peerId: String(peerId ?? ''), k: 2, crossGroup,
                }) ?? '');
                if (out) {
                    mem = out.endsWith('\n') ? out : out + '\n';
                    logger?.info?.(`[mem] 注入 ${out.split('\n').filter(Boolean).length} 条（scope=${scope}，不跨群）`);
                }
            }
        } catch (e) {
            try { logger?.warn?.('[mem] 召回失败（已忽略）: ' + (e instanceof Error ? e.message : String(e))); } catch {  }
            mem = '';
        }
        let sum = '';
        try {
            const sm = await getSummary();
            if (sm) {
                const prev = sm.recallSessionSummary?.({ scope, peerId, text: String(text ?? ''), k: 2 }) || '';
                if (prev) { sum = '〔会话摘要〕\n' + prev; logger?.info?.(`[summary] 注入 ${prev.split('\n').filter(Boolean).length} 条（scope=${scope}）`); }
                sm.addSessionNote?.({ scope, peerId, senderId: String(senderId ?? ''), text: String(text ?? ''), logger });
            }
        } catch (e) {
            try { logger?.warn?.('[summary] 失败（已忽略）: ' + (e instanceof Error ? e.message : String(e))); } catch {  }
        }
        try {
            const gate = await getPolicyGate();
            if (gate) {
                let master = '';
                try { const p = await importModule('../features/proactive.js'); master = String(p.masterOpenid?.() ?? ''); } catch {  }
                const ticket = gate.ad.buildTicket({ scope, peerId, senderId, masterOpenid: master, purpose: 'chat' });
                const admit = (txt, kind) => {
                    if (!txt) return '';
                    const env = { id: 'inbound-recall:' + kind, kind, scopeAllowed: [ticket.scope], purposeAllowed: ['chat', 'explicit_lookup'], completeness: 'complete' };
                    const v = gate.pol.admitKnowledge(env, ticket);
                    if (v.decision === 'deny') return '';
                    return v.decision === 'allow_with_frame' && v.frame ? v.frame + '\n' + txt : txt;
                };
                mem = admit(mem, 'memory');
                sum = admit(sum, 'memory');
                logger?.info?.(`[knowledge-policy] inbound-recall role=${ticket.role} scope=${ticket.scope} mem=${mem ? 1 : 0} sum=${sum ? 1 : 0}`);
            }
        } catch {  }
        if (!mem && !sum) return '';
        return mem + sum;
    }
    return { recall };
}
