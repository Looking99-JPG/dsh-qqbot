import { deflateSync } from 'node:zlib';

const GIF_MAX_CODES = 4096;

export function pickGifFrame(frames) {
    const n = Array.isArray(frames) ? frames.length : Number(frames);
    if (!Number.isFinite(n) || n <= 0) return -1;
    return Math.floor(n / 2);
}

const u16le = (b, i) => b[i] | (b[i + 1] << 8);

function readSubBlocks(bytes, pos) {
    const parts = [];
    let p = pos;
    while (p < bytes.length) {
        const n = bytes[p++];
        if (n === 0) break;
        parts.push(bytes.subarray(p, p + n));
        p += n;
    }
    let total = 0;
    for (const part of parts) total += part.length;
    const data = new Uint8Array(total);
    let o = 0;
    for (const part of parts) {
        data.set(part, o);
        o += part.length;
    }
    return { data, pos: p };
}

export function parseGif(bytes) {
    if (!bytes || bytes.length < 13) return null;
    if (bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x38) return null; 
    const width = u16le(bytes, 6);
    const height = u16le(bytes, 8);
    if (!width || !height) return null;
    const packed = bytes[10];
    const bgIndex = bytes[11];
    const gctFlag = (packed & 0x80) !== 0;
    const gctSize = 3 * (1 << ((packed & 0x07) + 1));
    let p = 13;
    let gct = null;
    if (gctFlag && p + gctSize <= bytes.length) {
        gct = bytes.subarray(p, p + gctSize);
        p += gctSize;
    }
    const frames = [];
    let gce = null; 
    while (p < bytes.length) {
        const marker = bytes[p];
        if (marker === 0x3b) break; 
        if (marker === 0x21) {
            const label = bytes[p + 1];
            const sub = readSubBlocks(bytes, p + 2);
            if (label === 0xf9 && sub.data.length >= 4) {
                const flags = sub.data[0];
                gce = {
                    disposal: (flags >> 2) & 0x07,
                    transparent: (flags & 0x01) === 1,
                    transparentIndex: sub.data[3],
                    delay: sub.data[1] | (sub.data[2] << 8),
                };
            }
            p = sub.pos;
            continue;
        }
        if (marker === 0x2c) {
            if (p + 10 > bytes.length) break;
            const left = u16le(bytes, p + 1);
            const top = u16le(bytes, p + 3);
            const fw = u16le(bytes, p + 5);
            const fh = u16le(bytes, p + 7);
            const ip = bytes[p + 9];
            let q = p + 10;
            const lctFlag = (ip & 0x80) !== 0;
            const interlaced = (ip & 0x40) !== 0;
            const lctSize = 3 * (1 << ((ip & 0x07) + 1));
            let lct = null;
            if (lctFlag && q + lctSize <= bytes.length) {
                lct = bytes.subarray(q, q + lctSize);
                q += lctSize;
            }
            if (q >= bytes.length) break;
            const minCodeSize = bytes[q];
            const sub = readSubBlocks(bytes, q + 1);
            frames.push({
                left,
                top,
                width: fw,
                height: fh,
                interlaced,
                palette: lct ?? gct,
                minCodeSize,
                data: sub.data,
                disposal: gce ? gce.disposal : 0,
                transparent: gce ? gce.transparent : false,
                transparentIndex: gce ? gce.transparentIndex : -1,
            });
            gce = null;
            p = sub.pos;
            continue;
        }
        break; 
    }
    return { width, height, gct, bgIndex, frames };
}

function lzwDecode(minCodeSize, data, pixelCount) {
    if (minCodeSize < 2 || minCodeSize > 11) return null;
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    const out = new Uint8Array(pixelCount);
    let dict = null;
    let codeSize = 0;
    let next = 0;
    const reset = () => {
        dict = new Array(GIF_MAX_CODES);
        for (let i = 0; i < clearCode; i++) dict[i] = [i];
        codeSize = minCodeSize + 1;
        next = eoiCode + 1;
    };
    reset();
    let bitBuf = 0;
    let bitCnt = 0;
    let dp = 0;
    let o = 0;
    let prev = null;
    while (o < pixelCount) {
        while (bitCnt < codeSize) {
            if (dp >= data.length) return out; 
            bitBuf |= data[dp++] << bitCnt;
            bitCnt += 8;
        }
        const code = bitBuf & ((1 << codeSize) - 1);
        bitBuf >>>= codeSize;
        bitCnt -= codeSize;
        if (code === clearCode) {
            reset();
            prev = null;
            continue;
        }
        if (code === eoiCode) break;
        let entry;
        if (code < next && dict[code]) entry = dict[code];
        else if (code === next && prev) entry = prev.concat([prev[0]]);
        else break; 
        for (let i = 0; i < entry.length && o < pixelCount; i++) out[o++] = entry[i];
        if (prev && next < GIF_MAX_CODES) {
            dict[next++] = prev.concat([entry[0]]);
            if (next === (1 << codeSize) && codeSize < 12) codeSize += 1;
        }
        prev = entry;
    }
    return out;
}

function drawFrame(canvas, cw, ch, frame) {
    const fw = frame.width;
    const fh = frame.height;
    const idx = lzwDecode(frame.minCodeSize, frame.data, fw * fh);
    if (!idx) return;
    const palette = frame.palette;
    if (!palette) return;
    let rows;
    if (frame.interlaced) {
        rows = new Array(fh);
        let r = 0;
        for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
            for (let y = start; y < fh && r < fh; y += step) rows[r++] = y;
        }
        for (let y = r; y < fh; y++) rows[y] = y;
    } else {
        rows = null;
    }
    for (let seq = 0; seq < fh; seq++) {
        const sy = rows ? rows[seq] : seq;
        const dy = frame.top + sy;
        if (dy < 0 || dy >= ch) continue;
        const sBase = seq * fw;
        for (let x = 0; x < fw; x++) {
            const dx = frame.left + x;
            if (dx < 0 || dx >= cw) continue;
            const ci = idx[sBase + x];
            if (frame.transparent && ci === frame.transparentIndex) continue;
            const pi = ci * 3;
            if (pi + 2 >= palette.length) continue;
            const o = (dy * cw + dx) * 4;
            canvas[o] = palette[pi];
            canvas[o + 1] = palette[pi + 1];
            canvas[o + 2] = palette[pi + 2];
            canvas[o + 3] = 255;
        }
    }
}

function restoreRect(canvas, cw, ch, frame, bg) {
    const x0 = Math.max(0, frame.left);
    const y0 = Math.max(0, frame.top);
    const x1 = Math.min(cw, frame.left + frame.width);
    const y1 = Math.min(ch, frame.top + frame.height);
    for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
            const o = (y * cw + x) * 4;
            canvas[o] = bg[0];
            canvas[o + 1] = bg[1];
            canvas[o + 2] = bg[2];
            canvas[o + 3] = bg[3];
        }
    }
}

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crc]);
}

export function encodePng(width, height, rgba) {
    const stride = width * 4;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
        raw[y * (stride + 1)] = 0; 
        raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;  
    ihdr[9] = 6;  
    ihdr[10] = 0; 
    ihdr[11] = 0; 
    ihdr[12] = 0; 
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', deflateSync(raw, { level: 6 })),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

export function gifMiddleFramePng(bytes) {
    const gif = parseGif(bytes);
    if (!gif) return null;
    const total = gif.frames.length;
    if (total <= 1) return null;
    const picked = pickGifFrame(gif.frames);
    if (picked < 0) return null;
    const W = gif.width;
    const H = gif.height;
    const canvas = new Uint8Array(W * H * 4);
    let bg = [0, 0, 0, 0];
    if (gif.gct && gif.bgIndex * 3 + 2 < gif.gct.length) {
        bg = [gif.gct[gif.bgIndex * 3], gif.gct[gif.bgIndex * 3 + 1], gif.gct[gif.bgIndex * 3 + 2], 255];
        for (let i = 0; i < canvas.length; i += 4) {
            canvas[i] = bg[0];
            canvas[i + 1] = bg[1];
            canvas[i + 2] = bg[2];
            canvas[i + 3] = 255;
        }
    }
    let saved = null; 
    let prev = null;
    for (let i = 0; i <= picked; i++) {
        const f = gif.frames[i];
        if (prev) {
            if (prev.disposal === 2) restoreRect(canvas, W, H, prev, bg);
            else if (prev.disposal === 3 && saved) canvas.set(saved);
        }
        if (f.disposal === 3) saved = canvas.slice();
        drawFrame(canvas, W, H, f);
        if (i === picked) return { png: encodePng(W, H, canvas), width: W, height: H, frames: total, picked };
        prev = f;
    }
    return null;
}
