import { parseAnswer } from "./answer-parser.js";
import { buildKeyboard, formatQuestion } from "./question-renderer.js";
import { decodeButtonData } from "./button-utils.js";
const ASK_ABORTED = 'ASK_ABORTED';
const ASK_TIMED_OUT = 'ASK_TIMED_OUT';
function isHostAskTimeout(reason) {
    return typeof reason === 'object' && reason !== null && reason.code === ASK_TIMED_OUT;
}
class QuestionChannelError extends Error {
    code;
    constructor(message, code) {
        super(message);
        this.code = code;
        this.name = 'QuestionChannelError';
    }
}
export class QuestionChannel {
    pending = new Map();
    offListen;
    manager;
    sender;
    config;
    logger;
    targets;
    constructor(manager, sender, config, logger, targets) {
        this.manager = manager;
        this.sender = sender;
        this.config = config;
        this.logger = logger;
        this.targets = targets;
    }
    install(ctx) {
        this.offListen = ctx.on('user-questions/request', (request, next) => {
            return this.route(request, next);
        }, { global: true, prepend: true });
        this.logger.info('im-qqbot: QQ question channel installed');
    }
    uninstall() {
        this.offListen?.();
        this.offListen = undefined;
        for (const [, entry] of this.pending) {
            this.clearTimer(entry);
            this.removeAbort(entry);
            entry.reject(new QuestionChannelError('QQ question channel was unloaded before the user answered', ASK_ABORTED));
        }
        this.pending.clear();
    }
    cancelPending(sessionKey) {
        const entry = this.pending.get(sessionKey);
        if (!entry)
            return;
        this.pending.delete(sessionKey);
        this.clearTimer(entry);
        this.removeAbort(entry);
        entry.reject(new QuestionChannelError('ask_user_question was cancelled before the user answered', ASK_ABORTED));
    }
    tryAnswer(scope, peerId, text) {
        const record = this.manager.getSessionRecord(scope, peerId);
        if (!record)
            return false;
        const key = record.sessionKey;
        const entry = this.pending.get(key);
        if (!entry)
            return false;
        if (!text)
            return false; 
        const current = entry.request.questions[entry.index];
        if (!current)
            return false;
        const answer = parseAnswer(current, text);
        this.advance(entry, key, answer);
        return true;
    }
    handleInteraction(event) {
        const peerId = event.group_openid ?? event.user_openid;
        if (!peerId)
            return false;
        const scope = event.group_openid ? 'group' : 'c2c';
        const record = this.manager.getSessionRecord(scope, peerId);
        if (!record)
            return false;
        const entry = this.pending.get(record.sessionKey);
        if (!entry)
            return false;
        const data = event.data?.resolved?.button_data;
        if (!data)
            return false;
        const button = decodeButtonData(data);
        if (!button || button.t !== 'question')
            return false;
        const current = entry.request.questions[entry.index];
        if (!current)
            return false;
        if (button.q !== current.id)
            return false;
        const idx = button.i;
        const opts = current.options ?? [];
        if (idx < 0 || idx >= opts.length)
            return false;
        this.advance(entry, record.sessionKey, { id: current.id, selected: [opts[idx].label] });
        return true;
    }
    async askViaQQ(record, target, request) {
        const key = record.sessionKey;
        if (request.signal?.aborted) {
            throw new QuestionChannelError('ask_user_question was aborted before delivery', ASK_ABORTED);
        }
        this.dismissPending(key, 'superseded by a new question');
        const first = request.questions[0];
        if (!first)
            throw new Error('ask_user_question with empty questions');
        await this.sendQuestion(record, target, first);
        return new Promise((resolve, reject) => {
            const entry = { record, target, request, resolve, reject, index: 0, collected: [] };
            if (request.signal) {
                const onAbort = () => {
                    if (this.pending.get(key) !== entry)
                        return;
                    this.pending.delete(key);
                    this.clearTimer(entry);
                    if (isHostAskTimeout(request.signal?.reason)) {
                        void this.sender.sendMarkdown(entry.target, '⏱ 提问等待已超时，任务将继续进行。').catch(() => { });
                    }
                    reject(new QuestionChannelError('ask_user_question was aborted before the user answered', ASK_ABORTED));
                };
                entry.onAbort = onAbort;
                request.signal.addEventListener('abort', onAbort, { once: true });
            }
            entry.timer = setTimeout(() => this.onTimeout(key), this.config.askTimeoutMs);
            this.pending.set(key, entry);
            this.logger.info(`im-qqbot: question sent to QQ, waiting for answer key=${key}`);
        });
    }
    advance(entry, key, answer) {
        entry.collected.push(answer);
        entry.index += 1;
        if (entry.index < entry.request.questions.length) {
            const next = entry.request.questions[entry.index];
            this.resetTimer(entry, key);
            void this.sendQuestion(entry.record, entry.record.replyTarget, next).catch((err) => {
                this.pending.delete(key);
                this.clearTimer(entry);
                this.removeAbort(entry);
                entry.reject(err instanceof Error ? err : new Error(String(err)));
            });
            return;
        }
        this.pending.delete(key);
        this.clearTimer(entry);
        this.removeAbort(entry);
        this.logger.info(`im-qqbot: question answered via QQ key=${key}`);
        entry.resolve({ answers: entry.collected });
    }
    async sendQuestion(record, target, question) {
        const hint = record.scope === 'group' && this.config.requireMention === true;
        const keyboard = buildKeyboard(question);
        try {
            if (keyboard) {
                try {
                    await this.sender.sendMarkdown(target, formatQuestion(question, hint, true), { keyboard });
                    return;
                }
                catch (err) {
                    this.logger.warn(`im-qqbot: keyboard send failed, fallback to text: ${err instanceof Error ? err.message : String(err)}`);
                }
            }
            await this.sender.sendMarkdown(target, formatQuestion(question, hint, false));
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.logger.error(`im-qqbot: question send failed key=${record.sessionKey}: ${msg}`);
            throw new Error(`failed to deliver question to QQ: ${msg}`);
        }
    }
    onTimeout(key) {
        const entry = this.pending.get(key);
        if (!entry)
            return;
        this.dismissPending(key, 'ask_user_question timed out before the user answered');
        void this.sender.sendMarkdown(entry.target, '⚠️ 提问已超时，未收到回答。').catch(() => { });
    }
    async route(request, next) {
        const sessionId = request?.agent?.id;
        const record = sessionId ? this.manager.findBySessionId(sessionId) : undefined;
        const target = record && sessionId ? this.resolveTarget(sessionId, record) : undefined;
        if (!record || !target)
            return next();
        const turnSignal = request.signal;
        if (turnSignal?.aborted) {
            throw new QuestionChannelError('ask_user_question was aborted before delivery', ASK_ABORTED);
        }
        const question = new AbortController();
        const forwardAbort = () => { question.abort(turnSignal?.reason); };
        turnSignal?.addEventListener('abort', forwardAbort, { once: true });
        request.signal = question.signal;
        const key = record.sessionKey;
        let imAvailable = true;
        let nativeError;
        const errorText = (err) => (err instanceof Error ? err.message : String(err));
        const imPromise = this.askViaQQ(record, target, request).then((value) => value, (err) => {
            if (err instanceof QuestionChannelError)
                throw err;
            imAvailable = false;
            if (nativeError !== undefined)
                throw nativeError;
            return new Promise(() => { });
        });
        const native = Promise.resolve().then(() => next()).catch((err) => {
            nativeError = err;
            if (!imAvailable)
                throw err;
            const code = err.code;
            if (code !== 'NO_PROVIDER' && code !== 'ASK_ABORTED') {
                this.logger.warn(`im-qqbot: host question answerer failed, waiting for QQ answer: ${errorText(err)}`);
            }
            return new Promise(() => { });
        });
        let answeredByIm = false;
        try {
            return await Promise.race([
                native,
                imPromise.then((value) => { answeredByIm = true; return value; }),
            ]);
        }
        finally {
            this.dismissPending(key, 'another client answered this question');
            turnSignal?.removeEventListener('abort', forwardAbort);
            if (answeredByIm) {
                question.abort(new QuestionChannelError('the question was answered on QQ', ASK_ABORTED));
            }
        }
    }
    dismissPending(key, reason) {
        const entry = this.pending.get(key);
        if (!entry)
            return;
        this.pending.delete(key);
        this.clearTimer(entry);
        this.removeAbort(entry);
        entry.reject(new QuestionChannelError(reason, ASK_ABORTED));
    }
    resolveTarget(sessionId, record) {
        return this.targets ? this.targets.targetFor(sessionId) : record.replyTarget;
    }
    resetTimer(entry, key) {
        if (entry.timer)
            clearTimeout(entry.timer);
        entry.timer = setTimeout(() => this.onTimeout(key), this.config.askTimeoutMs);
    }
    clearTimer(entry) {
        if (entry.timer)
            clearTimeout(entry.timer);
        entry.timer = undefined;
    }
    removeAbort(entry) {
        if (entry.onAbort && entry.request.signal) {
            entry.request.signal.removeEventListener('abort', entry.onAbort);
        }
    }
}
//# sourceMappingURL=question-channel.js.map