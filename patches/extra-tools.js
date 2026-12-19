const OPTIONAL = [
    
    
      
    
  ['memory-tool.js', 'registerMemoryTool'],
  ['history-tool.js', 'registerHistoryTool'],
    
  ['recall-tool.js', 'registerRecallTool'],
  ['home-tool.js', 'registerHomeTool'],
  ['emoji-tool.js', 'registerEmojiTool'],
  ['freshness-tool.js', 'registerFreshnessTool'],
  ['prefs-tool.js', 'registerPrefsTool'],
    
  ['time-tool.js', 'registerTimeTool'],
  ['group-admin.js', 'registerGroupAdminTool'],
  ['group-info-tool.js', 'registerGroupInfoTool'],
];

async function logRegisterFailure(file, msg) {
  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const p = process.env.QQBOT_TOOL_LOG || path.join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'optional-tools.log');
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.appendFileSync(p, `${new Date().toISOString()} ${file} :: ${String(msg).slice(0, 300)}\n`, 'utf8');
  } catch {  }
}

export async function registerOptionalTools(ctx, logger, env = {}) {
  for (const [file, fn] of OPTIONAL) {
    try {
      const mod = await import(new URL('./' + file, import.meta.url).href);
      const register = mod?.[fn];
      if (typeof register === 'function') {
        const registered = register(ctx, logger, env);
        if (registered === false) logger.info(`im-qqbot: 可选工具 ${file} 已跳过（内部开关/服务不可用）`);
        else logger.info(`im-qqbot: 可选工具 ${file} 已注册`);
      } else {
        logger.warn(`im-qqbot: 可选工具 ${file} 缺少导出 ${fn}（跳过）`);
      }
    } catch (e) {
      const msg = String(e?.message || e);
      if (/Cannot find module|ERR_MODULE_NOT_FOUND/.test(msg)) {
        logger.info(`im-qqbot: 可选工具 ${file} 不在（跳过）`);
      } else {
        logger.warn(`im-qqbot: 可选工具 ${file} 注册失败：${msg}`);
        await logRegisterFailure(file, msg);   
      }
    }
  }
}
