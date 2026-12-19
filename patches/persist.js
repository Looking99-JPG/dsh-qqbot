import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, existsSync, fchmodSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { parseDocument, isMap, isSeq, isScalar, YAMLMap } from 'yaml';
import { AccessControlSchema } from "../config.js";
export class AccessConfigConflict extends Error {
    constructor() { super('机器人账号、访问设置或白名单已更新，请刷新配置后确认并保存。'); }
}
export function accessRevision(access, appId = '') {
    return createHash('sha256').update(JSON.stringify([
        appId, access.c2cMode, access.c2cAllow, access.groupMode, access.groupAllow, access.commandMode ?? 'open',
    ])).digest('hex');
}
function savedAccess(config, fallback) {
    const base = AccessControlSchema((fallback ?? {}));
    const node = config?.get('access', true);
    if (node === undefined)
        return base;
    if (!isMap(node))
        throw new PatchFormatError('access 必须是映射');
    return AccessControlSchema({ ...base, ...node.toJSON() });
}
function readProfileConfig(profileDir) {
    const path = profileDir && resolve(profileDir, 'cordis.patch.yml');
    return path && existsSync(path) ? findEntryConfig(parseProfilePatch(readFileSync(path, 'utf8'))) : undefined;
}
function explicitAppId(value) {
    return typeof value === 'string' && value && value !== '__FROM_ENV__' && !value.startsWith('process.env')
        ? value : undefined;
}
function checkedAppId(config, expectedAppId) {
    const node = config?.get('appId', true);
    const saved = isScalar(node) && (node.tag === undefined || node.tag === 'tag:yaml.org,2002:str')
        ? explicitAppId(node.value) : undefined;
    const expected = explicitAppId(expectedAppId);
    if (saved && expected && saved !== expected)
        throw new AccessConfigConflict();
    return saved ?? expected ?? '';
}
export function readProfileAccess(fallback, profileDir, expectedAppId) {
    const config = readProfileConfig(profileDir);
    checkedAppId(config, expectedAppId);
    return savedAccess(config, fallback);
}
export function readProfileAccessSnapshot(fallback, profileDir, expectedAppId) {
    const config = readProfileConfig(profileDir);
    const appId = checkedAppId(config, expectedAppId);
    const access = savedAccess(config, fallback);
    return { access, appId, revision: accessRevision(access, appId) };
}
const PARSE_OPTIONS = {
    customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value) => value }],
};
class PatchFormatError extends Error {
}
const ENTRY_ID = 'im-qqbot';
const WRITE_ATTEMPTS = 3;
function writePrivateFile(path, content) {
    const fd = openSync(path, 'w', 0o600);
    try {
        fchmodSync(fd, 0o600);
        writeFileSync(fd, content, 'utf8');
    }
    finally {
        closeSync(fd);
    }
}
function editProfilePatch(dir, edit, options, verify, log) {
    const patchPath = resolve(dir, 'cordis.patch.yml');
    mkdirSync(dir, { recursive: true });
    for (let attempt = 1;; attempt++) {
        const before = existsSync(patchPath) ? readFileSync(patchPath, 'utf8') : '';
        const doc = parseProfilePatch(before);
        const otherIdsBefore = collectEntryIds(doc);
        const changed = applyEdit(doc, edit);
        if (!changed && !options.force) {
            chmodSync(patchPath, 0o600);
            return true;
        }
        const next = doc.toString({ lineWidth: 0 });
        const current = existsSync(patchPath) ? readFileSync(patchPath, 'utf8') : '';
        if (current !== before) {
            if (attempt < WRITE_ATTEMPTS)
                continue;
            log.warn('cordis.patch.yml 在写入窗口内被外部修改，放弃本次写入（原文件保留）');
            return false;
        }
        const tmpPath = `${patchPath}.imqqbot.tmp`;
        try {
            writePrivateFile(tmpPath, next);
            renameSync(tmpPath, patchPath);
        }
        catch (err) {
            try {
                unlinkSync(tmpPath);
            }
            catch {  }
            throw err;
        }
        try {
            const writtenDoc = parseProfilePatch(readFileSync(patchPath, 'utf8'));
            if (collectEntryIds(writtenDoc).join('\n') !== otherIdsBefore.join('\n')) {
                throw new Error('写入后其他条目集合发生变化');
            }
            if (!verify(findEntryConfig(writtenDoc))) {
                throw new Error('写入后 im-qqbot 条目校验失败');
            }
        }
        catch (err) {
            log.warn(`写入验证失败，回滚 cordis.patch.yml: ${err instanceof Error ? err.message : String(err)}`);
            const rollback = `${patchPath}.imqqbot.rollback`;
            try {
                writePrivateFile(rollback, before);
                renameSync(rollback, patchPath);
            }
            catch (rollbackError) {
                try {
                    unlinkSync(rollback);
                }
                catch {  }
                throw rollbackError;
            }
            return false;
        }
        return true;
    }
}
function parseProfilePatch(content) {
    const doc = parseDocument(content, PARSE_OPTIONS);
    if (doc.contents === null) {
        return parseDocument('[]', PARSE_OPTIONS);
    }
    if (!isSeq(doc.contents)) {
        throw new PatchFormatError('顶层必须是 YAML 数组（条目 / patch 行列表）');
    }
    return doc;
}
function collectEntryIds(doc) {
    const seq = doc.contents;
    if (!isSeq(seq))
        return [];
    const ids = [];
    for (const item of seq.items) {
        if (isMap(item)) {
            const idNode = item.get('id', true);
            if (isScalar(idNode)) {
                if (String(idNode.value) === ENTRY_ID)
                    continue;
                ids.push(`id:${String(idNode.value)}`);
                continue;
            }
        }
        ids.push(`row:${ids.length}`);
    }
    return ids;
}
function findEntryConfig(doc) {
    const seq = doc.contents;
    if (!isSeq(seq))
        return undefined;
    for (const item of seq.items) {
        if (!isMap(item))
            continue;
        const idNode = item.get('id', true);
        if (!isScalar(idNode) || String(idNode.value) !== ENTRY_ID)
            continue;
        const configNode = item.get('config', true);
        if (configNode === undefined)
            return undefined;
        if (!isMap(configNode)) {
            throw new PatchFormatError('im-qqbot 条目的 config 不是映射');
        }
        if (configNode.anchor) {
            throw new PatchFormatError('im-qqbot 的 config 被锚点共享（其他条目引用同一份），原地修改会影响引用方');
        }
        return configNode;
    }
    return undefined;
}
function applyEdit(doc, edit) {
    const existing = findEntryConfig(doc);
    const config = existing ?? doc.createNode({});
    const attached = existing !== undefined;
    const appendEntry = () => {
        const seq = doc.contents;
        seq.flow = false;
        const entry = new YAMLMap();
        entry.set('id', ENTRY_ID);
        entry.set('config', config);
        seq.add(entry);
    };
    const before = doc.toString({ lineWidth: 0 });
    edit({ config, attached, appendEntry });
    return doc.toString({ lineWidth: 0 }) !== before;
}
function setPlainValue(config, key, value) {
    config.set(key, value);
}
function overwriteC2cAllowlist(config, openid) {
    const access = config.get('access', true);
    if (!isMap(access)) {
        config.set('access', { c2cMode: 'allowlist', c2cAllow: [openid] });
        return;
    }
    const accessMap = access;
    accessMap.set('c2cMode', 'allowlist');
    accessMap.set('c2cAllow', [openid]);
}
function c2cAllowlistContains(config, openid) {
    const access = config.get('access', true);
    if (!isMap(access))
        return false;
    const accessMap = access;
    if (accessMap.get('c2cMode') !== 'allowlist')
        return false;
    const allow = accessMap.get('c2cAllow', true);
    if (!isSeq(allow))
        return false;
    const items = allow.items.filter((item) => isScalar(item));
    return items.length === 1 && String(items[0].value) === openid;
}
export function persistCredentialsToProfile(credentials, profileDir, logger) {
    const log = logger ?? console;
    if (!profileDir) {
        printEnvInstructions(credentials);
        return false;
    }
    try {
        const ok = editProfilePatch(profileDir, ({ config, attached, appendEntry }) => {
            setPlainValue(config, 'appId', credentials.appId);
            setPlainValue(config, 'appSecret', credentials.appSecret);
            if (credentials.userOpenid) {
                overwriteC2cAllowlist(config, credentials.userOpenid);
            }
            if (!attached)
                appendEntry();
            return true;
        }, {}, (config) => config !== undefined
            && config.get('appId') === credentials.appId
            && config.get('appSecret') === credentials.appSecret
            && (!credentials.userOpenid || c2cAllowlistContains(config, credentials.userOpenid)), log);
        if (ok) {
            log.info(`✔ 凭据已写入: ${resolve(profileDir, 'cordis.patch.yml')}`);
            if (credentials.userOpenid) {
                log.info(`  扫码用户已加入私聊白名单: ${credentials.userOpenid}`);
            }
            log.info(`  下次启动将自动使用保存的凭据`);
        }
        return ok;
    }
    catch (err) {
        if (err instanceof PatchFormatError) {
            log.warn(`拒绝写入 cordis.patch.yml: ${err.message}（原文件保留）`);
            return false;
        }
        log.warn(`写入配置失败: ${err instanceof Error ? err.message : String(err)}`);
        printYamlInstructions(credentials, resolve(profileDir, 'cordis.patch.yml'));
        return false;
    }
}
export function removeCredentialsFromProfile(profileDir, logger) {
    const log = logger ?? console;
    if (!profileDir)
        return false;
    try {
        const ok = editProfilePatch(profileDir, ({ config }) => {
            if (config.has('appId'))
                config.delete('appId');
            if (config.has('appSecret'))
                config.delete('appSecret');
            return true;
        }, { force: true }, (config) => config === undefined
            || (config.get('appId') === undefined && config.get('appSecret') === undefined), log);
        if (ok) {
            log.info(`✔ 凭据已移除: ${resolve(profileDir, 'cordis.patch.yml')}`);
            log.info(`  插件将重新进入绑定流程`);
        }
        return ok;
    }
    catch (err) {
        if (err instanceof PatchFormatError) {
            log.warn(`拒绝写入 cordis.patch.yml: ${err.message}（原文件保留）`);
            return false;
        }
        log.warn(`移除凭据失败: ${err instanceof Error ? err.message : String(err)}`);
        return false;
    }
}
export function updateProfileConfig(configPatch, profileDir, logger, accessCondition) {
    const log = logger ?? console;
    if (!profileDir) {
        log.warn('未定位到 profile 目录（源码直载或非常规安装），配置未保存');
        log.warn('请手动编辑对应 profile 的 cordis.patch.yml（im-qqbot 条目的 config）后重启生效');
        return false;
    }
    try {
        const ok = editProfilePatch(profileDir, ({ config, attached, appendEntry }) => {
            if (accessCondition) {
                const appId = checkedAppId(config, accessCondition.appId);
                if (accessRevision(savedAccess(config, accessCondition.fallback), appId) !== accessCondition.revision) {
                    throw new AccessConfigConflict();
                }
            }
            for (const [key, value] of Object.entries(configPatch)) {
                if (key === 'appId' || key === 'appSecret')
                    continue;
                config.set(key, value);
            }
            if (!attached)
                appendEntry();
            return true;
        }, {}, (config) => config !== undefined, log);
        if (ok) {
            log.info(`✔ 配置已保存: ${resolve(profileDir, 'cordis.patch.yml')}`);
            log.info(`  插件将自动重载`);
        }
        return ok;
    }
    catch (err) {
        if (err instanceof AccessConfigConflict)
            throw err;
        if (err instanceof PatchFormatError) {
            log.warn(`拒绝写入 cordis.patch.yml: ${err.message}（原文件保留）`);
            return false;
        }
        log.warn(`保存配置失败: ${err instanceof Error ? err.message : String(err)}`);
        return false;
    }
}
function printEnvInstructions(credentials) {
    console.log('未检测到 profile 目录（开发模式），请通过环境变量配置凭据:');
    if (process.platform === 'win32') {
        console.log(`  set QQBOT_APPID=${credentials.appId}`);
        console.log(`  set QQBOT_SECRET=${credentials.appSecret}`);
    }
    else {
        console.log(`  export QQBOT_APPID="${credentials.appId}"`);
        console.log(`  export QQBOT_SECRET="${credentials.appSecret}"`);
    }
}
function printYamlInstructions(credentials, patchPath) {
    console.log('无法自动保存凭据，请手动打开以下文件添加配置:');
    console.log(`  ${patchPath}`);
    console.log('');
    console.log('  - id: im-qqbot');
    console.log('    config:');
    console.log(`      appId: "${credentials.appId}"`);
    console.log(`      appSecret: "${credentials.appSecret}"`);
}
//# sourceMappingURL=persist.js.map