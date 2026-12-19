import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import yaml from 'js-yaml';
import { parseDocument, isMap, isSeq, isScalar } from 'yaml';
import { gifMiddleFramePng } from './gif-frame.mjs';
export const DESCRIBE_IMAGE_TOOL_NAME = 'qqbot_describe_image';
const DEFAULT_VISION_PROVIDER = 'deepseek-account';
const DEFAULT_VISION_MODEL = 'deepseek-flash';
const OFFICIAL_VISION_PROVIDER = 'deepseek-account';
const DESCRIPTION = 'Inspect one image and return the text the user needs. The image is a local absolute path '
    + '(downloaded by the QQ bot) or an http(s) URL. Use this when the user references an image, '
    + 'or when a task needs OCR, chart/diagram reading, screenshot or UI analysis, translation of '
    + 'image text, or photo understanding. Always pass an explicit `prompt` with a precise '
    + 'instruction (e.g. "transcribe all text", "extract the table as CSV", "translate the text '
    + 'into Chinese") instead of relying on the generic default.';
export const DESCRIBE_HARD_RULES = [
    '看不清的细节（道具、文字、颜色）必须写「看不清」，不许猜测或补全。',
    '只描述画面里确凿可见的东西；不要推断情绪、剧情、梗。',
    '最后一行固定写：不确定: <看不清的项，没有就写 无>',
];
export function buildDescribePrompt(userPrompt) {
    const ask = typeof userPrompt === 'string' && userPrompt.trim().length > 0
        ? userPrompt.trim()
        : '描述这张图。';
    return [...DESCRIBE_HARD_RULES, '', `任务：${ask}`].join('\n');
}
function sniffImageMediaType(bytes) {
    if (bytes.length < 12)
        return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
        return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
        return 'image/jpeg';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38)
        return 'image/gif';
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
        && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50)
        return 'image/webp';
    return null;
}
async function loadImageBytes(image, maxBytes, signal) {
    let data;
    if (/^https?:\/\//i.test(image)) {
        const resp = await fetch(image, { signal, redirect: 'error' });
        if (!resp.ok)
            throw new Error(`qqbot_describe_image: download failed (HTTP ${resp.status})`);
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length > maxBytes)
            throw new Error(`qqbot_describe_image: image too large (${buf.length} bytes)`);
        data = new Uint8Array(buf);
    }
    else {
        const info = await stat(image).catch(() => null);
        if (!info?.isFile())
            throw new Error(`qqbot_describe_image: image file not found: ${image}`);
        if (info.size > maxBytes)
            throw new Error(`qqbot_describe_image: image too large (${info.size} bytes)`);
        data = new Uint8Array(await readFile(image));
    }
    const mediaType = sniffImageMediaType(data);
    if (mediaType === null)
        throw new Error('qqbot_describe_image: unrecognized image format (png/jpeg/gif/webp only)');
    return { data, mediaType };
}
function finishError(finish) {
    switch (finish.kind) {
        case 'error':
        case 'aborted':
            return new Error(finish.failure.message);
        default:
            return undefined;
    }
}
function expandHomePath(path) {
    if (path === '~')
        return homedir();
    if (path.startsWith('~/') || path.startsWith('~\\'))
        return join(homedir(), path.slice(2));
    return path;
}
function resolveDshHome() {
    const fromEnv = process.env.DSH_HOME;
    const selected = fromEnv !== undefined && fromEnv.trim().length > 0
        ? fromEnv
        : join(homedir(), '.dsh');
    return resolve(expandHomePath(selected));
}
export function ensureVisionInputModal(vision, logger) {
    if (!vision.enabled || !vision.provider || !vision.model)
        return;
    if (vision.provider === DEFAULT_VISION_PROVIDER)
        return;
    const settingsPath = resolve(resolveDshHome(), 'settings.yaml');
    try {
        if (!existsSync(settingsPath))
            return;
        const before = readFileSync(settingsPath, 'utf8');
        const normalized = before.replace(/^\t+/gm, (tabs) => '  '.repeat(tabs.length));
        const doc = parseDocument(normalized, { intAsBigInt: true });
        if (doc.errors.length > 0)
            throw new Error(`settings.yaml 解析失败: ${doc.errors[0]?.message ?? 'unknown'}`);
        const root = doc.contents;
        if (!isMap(root))
            throw new Error('settings.yaml 顶层不是映射');
        const piAi = root.get('llm-pi-ai', true);
        if (!isMap(piAi)) {
            logger.warn(`im-qqbot: settings.yaml 未找到 llm-pi-ai，请手动确认 vision 模型已声明 image 输入`);
            return;
        }
        const providers = piAi.get('providers', true);
        if (!isMap(providers)) {
            logger.warn(`im-qqbot: settings.yaml 未找到 llm-pi-ai.providers.${vision.provider}，请手动确认 vision 模型已声明 image 输入`);
            return;
        }
        const provider = providers.get(vision.provider, true);
        if (!isMap(provider)) {
            logger.warn(`im-qqbot: settings.yaml 未找到 llm-pi-ai.providers.${vision.provider}，请手动确认 vision 模型已声明 image 输入`);
            return;
        }
        const models = provider.get('models', true);
        if (!isSeq(models)) {
            logger.warn(`im-qqbot: settings.yaml 未找到 llm-pi-ai.providers.${vision.provider}.models，请手动确认 vision 模型已声明 image 输入`);
            return;
        }
        const model = models.items.find((item) => isMap(item) && isScalar(item.get('id', true)) && String(item.get('id', true)) === vision.model);
        if (model === undefined || !isMap(model)) {
            logger.warn(`im-qqbot: settings.yaml 未找到 vision 模型 ${vision.model}，请手动确认已声明 image 输入`);
            return;
        }
        const input = model.get('input', true);
        if (isSeq(input) && input.items.some((i) => isScalar(i) && i.value === 'image'))
            return;
        model.set('input', ['text', 'image']);
        const next = doc.toString({ lineWidth: 0 });
        if (readFileSync(settingsPath, 'utf8') !== before) {
            logger.warn('im-qqbot: settings.yaml 在写入窗口内被外部修改，跳过 vision input 补写（下次启动重试）');
            return;
        }
        const tmpPath = `${settingsPath}.imqqbot.tmp`;
        try {
            writeFileSync(tmpPath, next, 'utf8');
            renameSync(tmpPath, settingsPath);
        }
        catch (err) {
            try {
                unlinkSync(tmpPath);
            }
            catch {  }
            throw err;
        }
        logger.info(`im-qqbot: 已为 vision 模型补充 input: [text, image] (${vision.provider}/${vision.model})`);
    }
    catch (err) {
        logger.warn(`im-qqbot: 检查 settings.yaml vision input 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
}
function withTimeoutSignal(signal, timeoutMs) {
    const controller = new AbortController();
    let timer;
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted === true)
        controller.abort(signal.reason);
    else if (signal !== undefined)
        signal.addEventListener('abort', onAbort, { once: true });
    if (typeof timeoutMs === 'number' && timeoutMs > 0) {
        timer = setTimeout(() => controller.abort(new Error(`vision call timed out after ${timeoutMs}ms`)), timeoutMs);
    }
    return {
        signal: controller.signal,
        dispose() {
            if (timer !== undefined)
                clearTimeout(timer);
            if (signal !== undefined)
                signal.removeEventListener('abort', onAbort);
        },
    };
}
export function registerDescribeImageTool(ctx, vision, logger) {
    if (!vision.enabled)
        return;
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_describe_image 工具未注册');
        return;
    }
    if (ctx.get('llm') === undefined || ctx.get('attachments') === undefined) {
        logger.warn('im-qqbot: llm / attachments 尚未就绪，qqbot_describe_image 仍注册（调用时现取服务）');
    }
    const provider = (typeof vision.provider === 'string' && vision.provider.trim().length > 0)
        ? vision.provider.trim()
        : DEFAULT_VISION_PROVIDER;
    const model = (typeof vision.model === 'string' && vision.model.trim().length > 0)
        ? vision.model.trim()
        : DEFAULT_VISION_MODEL;
    if (provider !== OFFICIAL_VISION_PROVIDER) {
        logger.warn(`[vision-guard] provider=${provider} 不是官方 ${OFFICIAL_VISION_PROVIDER} ⇒ **拒绝注册** ${DESCRIBE_IMAGE_TOOL_NAME}（图不外送第三方）`);
        return;
    }
    const definition = {
        name: DESCRIBE_IMAGE_TOOL_NAME,
        description: DESCRIPTION,
        parameters: {
            type: 'object',
            properties: {
                image: {
                    type: 'string',
                    description: 'Absolute path to a local image file, or an http(s) URL of the image.',
                },
                prompt: {
                    type: 'string',
                    description: 'Your precise instruction for the vision model about this image.',
                },
            },
            required: ['image'],
            additionalProperties: false,
        },
        output: {
            schema: {
                type: 'object',
                properties: {
                    text: { type: 'string' },
                    model: { type: 'string' },
                    image: { type: 'string' },
                    mimeType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] },
                    bytes: { type: 'integer' },
                },
                required: ['text', 'model', 'image', 'mimeType', 'bytes'],
                additionalProperties: false,
            },
            render: (_args, value) => [
                { type: 'text', text: value.text },
            ],
        },
        async execute(args, exec) {
            const { image, prompt } = args;
            if (typeof image !== 'string' || image.length === 0) {
                throw new Error('qqbot_describe_image: `image` must be a non-empty string');
            }
            const llm = ctx.get('llm');
            const attachments = ctx.get('attachments');
            if (llm === undefined || attachments === undefined) {
                throw new Error('qqbot_describe_image: llm / attachments 服务已不可用');
            }
            const guard = withTimeoutSignal(exec.signal, vision.timeoutMs);
            try {
                const loaded = await loadImageBytes(image, vision.maxBytes, guard.signal);
                let sendData = loaded.data;
                let sendType = loaded.mediaType;
                if (loaded.mediaType === 'image/gif') {
                    try {
                        const mid = gifMiddleFramePng(loaded.data);
                        if (mid) {
                            sendData = mid.png;
                            sendType = 'image/png';
                            logger.info(`qqbot_describe_image: GIF ${mid.frames} 帧 ⇒ 取第 ${mid.picked} 帧（${mid.width}×${mid.height} PNG）`);
                        }
                    }
                    catch (err) {
                        logger.warn(`qqbot_describe_image: GIF 取中间帧失败，退回原图: ${err instanceof Error ? err.message : String(err)}`);
                    }
                }
                const attachment = await attachments.saveImage({
                    data: sendData,
                    mediaType: sendType,
                    name: basename(image) || undefined,
                });
                let text = '';
                let failure;
                let truncated = false;
                const stream = llm.stream({
                    provider,
                    model,
                    messages: [{
                            role: 'user',
                            content: [
                                { type: 'image', attachment },
                                { type: 'text', text: buildDescribePrompt(prompt ?? vision.defaultPrompt) },
                            ],
                        }],
                    maxTokens: vision.maxTokens ?? 2048,
                    temperature: 0.2,
                    signal: guard.signal,
                });
                for await (const chunk of stream) {
                    if (chunk.type === 'text-delta') {
                        text += chunk.text;
                    }
                    else if (chunk.type === 'finish') {
                        if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted')
                            failure = chunk.reason.failure;
                        else if (chunk.reason.kind === 'max-tokens')
                            truncated = true; 
                    }
                }
                if (failure !== undefined) {
                    const detail = typeof failure?.message === 'string' && failure.message.length > 0
                        ? failure.message
                        : 'vision call failed';
                    throw new Error(`qqbot_describe_image: ${detail}`);
                }
                let trimmed = text.trim();
                if (truncated) {
                    logger.warn(`qqbot_describe_image: 输出撞 maxTokens(${vision.maxTokens ?? 2048}) 被截断`);
                    trimmed = `${trimmed}\n[注意：本段描述因 maxTokens 上限被截断，图可能没看完]`.trim();
                }
                if (trimmed.length === 0)
                    throw new Error('qqbot_describe_image: vision model returned no text');
                return {
                    text: trimmed,
                    model: `${provider}/${model}`,
                    image,
                    mimeType: sendType,
                    bytes: sendData.length,
                };
            }
            finally {
                guard.dispose();
            }
        },
    };
    tools.register(definition);
    logger.info(`im-qqbot: qqbot_describe_image 工具已注册 (via llm ${provider}/${model} · 官方原生视觉 · 隐私闸③已过)`);
}
//# sourceMappingURL=vision-tool.js.map
