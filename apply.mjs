#!/usr/bin/env node
/**
 * dsh-qqbot 定制补丁贴盘脚本（脱敏 fork 版）
 *
 * 用法：
 *   node apply.mjs --dry
 *   node apply.mjs [--plugin <已安装的 @tencent-connect/dsh-qqbot 目录>]
 *
 * 说明：按 patches/manifest.json 把 patches/<source> 覆盖到 <plugin>/lib/<target>。
 * 默认插件目录：~/.dsh/profiles/desktop/node_modules/@tencent-connect/dsh-qqbot
 * 也可用环境变量 QQBOT_PLUGIN_DIR 指定。
 * 升级上游插件后覆盖会被冲掉，重新跑本脚本即可；覆盖前请自行备份。
 */
import { readFileSync, existsSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH_DIR = join(HERE, 'patches');
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const pi = args.indexOf('--plugin');
const home = process.env.USERPROFILE || process.env.HOME || '.';
const PLUGIN = pi >= 0
  ? resolve(args[pi + 1])
  : (process.env.QQBOT_PLUGIN_DIR || join(home, '.dsh', 'profiles', 'desktop', 'node_modules', '@tencent-connect', 'dsh-qqbot'));
const LIB = join(PLUGIN, 'lib');

if (!existsSync(LIB)) {
  console.error('找不到已安装插件的 lib 目录：' + LIB);
  console.error('请先安装 @tencent-connect/dsh-qqbot@0.5.6，或用 --plugin / QQBOT_PLUGIN_DIR 指定目录。');
  process.exit(2);
}
const man = JSON.parse(readFileSync(join(PATCH_DIR, 'manifest.json'), 'utf8'));
let ok = 0;
let bad = 0;
for (const e of man.entries) {
  const src = join(PATCH_DIR, e.source);
  if (!existsSync(src)) { console.error('缺源文件：' + e.source); bad++; continue; }
  const data = readFileSync(src);
  const sha = createHash('sha256').update(data).digest('hex');
  if (sha !== e.sha256) { console.error('sha256 不符（manifest 与 patches 内文件不一致）：' + e.source); bad++; continue; }
  const dst = join(LIB, e.target);
  if (dry) { console.log('[dry] ' + e.source + ' -> ' + e.target); ok++; continue; }
  try {
    mkdirSync(dirname(dst), { recursive: true });
    const tmp = dst + '.tmp-' + process.pid;
    writeFileSync(tmp, data);
    renameSync(tmp, dst);
    ok++;
  } catch (err) {
    console.error('写入失败 ' + e.target + '：' + ((err && err.message) || err));
    bad++;
  }
}
console.log((dry ? '[dry] ' : '') + 'patched ' + ok + '/' + man.entries.length + ' entries' + (bad ? '，失败 ' + bad : ''));
process.exit(bad ? 1 : 0);
