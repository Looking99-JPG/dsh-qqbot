const ON = () => !/^(0|off|false|no)$/i.test(String(process.env.QQBOT_JOIN_HINT ?? '').trim());

const DOMAIN = /(战甲|星际|warf|配卡|紫卡|裂罅|赋能|源力石|移植|鸣潮|声骸|共鸣|套装|角色|抽卡|原神|绝区零|游戏|副本|boss|刷图|练级|攻略|数值|伤害|面板)/i;

function mentionsOther(list) {
	const arr = Array.isArray(list) ? list : [];
	if (!arr.length) return false;
	return arr.some((m) => m && m.isSelf !== true);
}

export function joinHint(opts = {}) {
	const empty = { scene: 'addressed', note: '', why: 'off-or-addressed' };
	try {
		if (!ON()) return empty;
		const text = String(opts.text ?? '').trim();
		if (!text) return empty;
		const mentioned = opts.mentioned === true;
		const now = Number(opts.now ?? Date.now());
		const lastAt = Number(opts.lastSayAt ?? 0);
		const since = opts.sinceSpokeMs === undefined || opts.sinceSpokeMs === null
			? (lastAt ? now - lastAt : null)
			: Number(opts.sinceSpokeMs);

		if (mentioned) return { scene: 'addressed', note: '', why: '被 @ 了，照常回' };

		if (Number.isFinite(since) && since >= 0 && since < 60_000) {
			return { scene: 'ambient', note: '', why: '刚说过 60s 内，别补' };
		}

		if (mentionsOther(opts.mentions)) {
			return {
				scene: 'two-way',
				note: '〔接话·内部〕这句是在跟别人对话。你要么有实料（具体数值/出处/纠正），要么别插；别复述他的话、别抢答。',
				why: '这句 @ 了别人 ⇒ 两人对话',
			};
		}

		if (DOMAIN.test(text)) {
			return {
				scene: 'domain',
				note: '〔接话·内部〕这是你熟的领域。只接一句**具体**的（数值/结论/出处），别复述他的问题、别列清单；拿不准就 [[SKIP]]。',
				why: '命中领域词',
			};
		}

		return {
			scene: 'ambient',
			note: '〔接话·内部〕群里在闲聊。先看这段是**信息**还是**起哄**：有你能加的东西（数据/出处/纠正/判断）就接具体的；只是热闹就别接，[[SKIP]] 完全可以。',
			why: '非领域、非两人对话',
		};
	} catch {
		return { scene: 'ambient', note: '', why: 'fail-open' };
	}
}
