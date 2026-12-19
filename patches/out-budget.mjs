const DEFAULT_MAX_CHARS = 6000;
const DEFAULT_HEAD_RATIO = 0.6;

export function markerOf(omitted, note = true) {
    return note ? `…〔省略 ${omitted} 字〕…` : '…';
}

export function budgetText(text, opts = {}) {
    const src = text == null ? '' : String(text);

    const rawMax = opts.maxChars === undefined ? DEFAULT_MAX_CHARS : Number(opts.maxChars);
    if (!Number.isFinite(rawMax) || rawMax <= 0) {
        throw new RangeError(
            `budgetText: maxChars 必须是正有限数（收到 ${JSON.stringify(opts.maxChars)}）`
            + ' —— 0/负数/非法值不退化成"全丢"，请调用方显式给预算',
        );
    }
    const limit = Math.max(1, Math.floor(rawMax));   

    let headRatio = opts.headRatio === undefined ? DEFAULT_HEAD_RATIO : Number(opts.headRatio);
    if (!Number.isFinite(headRatio)) headRatio = DEFAULT_HEAD_RATIO;
    headRatio = Math.min(1, Math.max(0, headRatio)); 

    const note = opts.note !== false;

    if (src.length <= limit) return { text: src, truncated: false, omitted: 0 };

    const cps = Array.from(src);
    const total = cps.length;
    if (total <= limit) return { text: src, truncated: false, omitted: 0 };

    const headChars = Math.min(limit, Math.floor(limit * headRatio));
    const tailChars = limit - headChars;
    const omitted = total - headChars - tailChars;   
    const head = headChars ? cps.slice(0, headChars).join('') : '';
    const tail = tailChars ? cps.slice(total - tailChars).join('') : '';
    return { text: head + markerOf(omitted, note) + tail, truncated: true, omitted };
}

export function budgetLines(lines, opts = {}) {
    const arr = Array.isArray(lines) ? lines : (lines == null ? [] : [lines]);
    return budgetText(arr.join('\n'), opts);
}
