# dsh-qqbot 定制实现（脱敏补丁层）

本目录是一个个人 fork 的定制实现，来源为本机对 `@tencent-connect/dsh-qqbot@0.5.6` 的**已安装 `lib/` 文件覆盖补丁**，不是上游 TypeScript 源码，也不是独立 Cordis 插件。

## 怎么用

```bash
# 1. 先按上游 README 安装并构建 @tencent-connect/dsh-qqbot@0.5.6
#    （本仓库根目录即上游源码，pnpm install && pnpm build 后安装到 profile）
# 2. 预览将要覆盖的文件
node apply.mjs --dry
# 3. 覆盖到已安装插件的 lib/（默认 ~/.dsh/profiles/desktop/node_modules/@tencent-connect/dsh-qqbot）
node apply.mjs
# 或显式指定插件目录
node apply.mjs --plugin <已安装的 @tencent-connect/dsh-qqbot 目录>
```

- `patches/manifest.json`：`source`（本目录文件名）→ `target`（插件 `lib/` 相对路径）+ sha256 + bytes。
- `apply.mjs`：按 manifest 做 sha 校验后，临时文件 + rename 原子覆盖；升级上游后需重跑。
- `--dry` 只打印不写入；写入前请自行备份。

## 内容范围与边界

- 版本锚：`@tencent-connect/dsh-qqbot@0.5.6` / `lib/` 布局；上游改版后可能需要自行适配。
- 只包含覆盖到 `lib/` 的实现文件（JS/MJS 与一份 sourcemap），共 **148 个源文件 / 157 条映射**。
- **已整体剔除、不进公开库**：
  - 星际战甲（Warframe）配卡/武器/紫卡/机甲/同伴/技能/档案/查价/世界状态/外部数据适配（`ability-*`、`damage-calc`、`build-optimizer`、`wf-*`、`riven-*`、`weapon-*` 等）；
  - 鸣潮（Wuthering Waves）声骸评分/角色计算（`echo-tool`、`echo-score`、`wuwa-*`）；
  - 群娱乐命令：修仙、深渊、滨寿司点单、玄学起卦、天象卡整点播报；游戏资讯推送与游戏面板；
  - 外部娱乐与语音：B 站视频搜索、点歌/语音合成、梗百科工具、梗库表情匹配；
  - 依赖本机部署的自测脚本（`tools-selftest.mjs` 等）。
- **不包含**：任何群聊记录、成员名单/画像/记忆、日志、人设语料、图片/语音资产、密钥或凭据、
  本机状态目录、数据文件、内部工作记录与一次性脚本。
- **不包含**：运行时 bootstrap 注入补丁、安装/注册脚本、各类启动补丁与本地自检数据。
  保留模块里对已剔除模块的动态/可选引用（多为 try/catch 或「缺件即跳过」）未逐一改写；
  所以这是一个可阅读、可自行适配的子集快照，不是「装上即用」的成品发行版。

## 脱敏处理

- 绝对路径改为占位：`D:/本低deep`→`D:/qqbot-data`、`C:/Users/<原用户名>`→`C:/Users/user`。
- 群号 / QQ 号 / 群与用户 openid 全部替换为虚构值（保持跨文件引用一致）；群名、群友昵称与测试样例里的真实称呼替换为「示例群」「群友X」等占位。
- 数据目录名（如 `QQ群数据`、`成员.json`、`出勤.jsonl`）与 `QQBOT_*` 环境变量名保留——它们是程序按约定读取的路径/配置名，不是个人数据。
- 机器人角色称谓（如「鲸鱼娘」「大肥鱼」「本鲸」「主人」）保留——属于实现自带的角色词，不是真实身份信息。
- 公开源码已整体移除注释（含内部工作记录、决策过程等与代码无关的注释），仅保留 `sourceMappingURL`、`#region` 等少量指令性注释。

## 许可

MIT（沿上游 [tencent-connect/dsh-qqbot](https://github.com/tencent-connect/dsh-qqbot) 的 LICENSE）。其中改写自上游的文件继续遵循上游 MIT 版权声明。
