import type { APIConfig, CharacterProfile, CharPlaylistSong, MemoryFragment, RealtimeConfig, UserProfile } from '../../types';
import { getLocalDateKey } from '../localDate';
import { ContextBuilder, canCharSeeUserListening } from '../context';
import { canAddSongToCharPlaylist, loadMusicHooks, loadMusicPlaybackSnapshot, type MusicPlaybackSnapshot } from '../../context/MusicContext';
import { resolveDialogueApi } from '../characterApi';
import { injectMemoryPalace } from '../memoryPalace/pipeline';
import { DB } from '../db';
import { XhsFreeRoamEngine } from '../xhsFreeRoam';
import { clampWishBudget } from './config';
import { ARTICLE_MIN_BODY_CHARS, fetchAllFeedCandidates, pickFreshCandidates, type FeedCandidate } from './rssClient';
import { fetchArticleFullText } from './articleFullText';
import { formatBytes, normalizeWorkKind, parseWakeAction, utf8Bytes, type WakeReadItem } from './protocol';
import { findWorkScriptSyntaxError } from './workImport';
import {
    RSS_FEEDS,
    WISH_SHARE_MAX_PER_WAKE,
    WISH_WORK_MAX_BYTES,
    WISH_WORK_MAX_COUNT,
    WISH_WORK_MAX_TOTAL_BYTES,
    hashText,
    type EssayRecord,
    type RssArticleRecord,
    type WishWorkRecord,
} from './types';

export interface WishWakeDeps {
    char: CharacterProfile;
    user: UserProfile;
    apiConfig: APIConfig;
    realtimeConfig: RealtimeConfig;
    budget?: number;
    onStatus?: (status: string) => void;
    onMemory?: (memory: MemoryFragment) => void | Promise<void>;
}

export interface WishWakeResult {
    ok: boolean;
    calls: number;
    summary: string;
    error?: string;
    actions: string[];
    memories?: MemoryFragment[];
}

function localNowText(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}（${weekdays[d.getDay()]}）`;
}

function formatPubTime(ts?: number): string {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface WakeMusicContext {
    userListening: { songName: string; artists: string; lyricWindow: string[]; activeIdx: number };
    isListeningTogether: boolean;
    canAddSong: boolean;
}

export function buildWakeMusicContext(
    char: CharacterProfile,
    snap: MusicPlaybackSnapshot | null | undefined,
): WakeMusicContext | null {
    if (!snap || !snap.current || !snap.playing) return null;
    const cur = snap.current;
    const lyric = Array.isArray(snap.lyric) ? snap.lyric : [];
    const idx = snap.activeLyricIdx;
    let lyricWindow: string[] = [];
    let activeIdx = -1;
    if (idx >= 0 && lyric.length > 0) {
        const from = Math.max(0, idx - 2);
        const to = Math.min(lyric.length, idx + 3);
        lyricWindow = lyric.slice(from, to).map(l => l.text);
        activeIdx = idx - from;
    }
    const userListening = { songName: cur.name, artists: cur.artists, lyricWindow, activeIdx };
    const isListeningTogether = (snap.listeningTogetherWith || []).includes(char.id);
    const visible = canCharSeeUserListening(char, userListening, isListeningTogether);
    const canAddSong = visible && !!char.musicProfile && !cur.local && cur.localFileId == null && canAddSongToCharPlaylist(cur);
    return { userListening, isListeningTogether, canAddSong };
}

export function buildWakePrompt(input: {
    char: CharacterProfile;
    user: UserProfile;
    now: Date;
    budget: number;
    candidates: FeedCandidate[];
    works: WishWorkRecord[];
    essays?: EssayRecord[];
    characters?: CharacterProfile[];
    music?: WakeMusicContext | null;
    failedFeeds?: string[];
}): string {
    const {
        char, user, now, budget, candidates, works,
        essays = [], characters = [], music = null, failedFeeds = [],
    } = input;
    const candidateLines = candidates.length
        ? candidates.map(c => {
            const meta = [c.feed, formatPubTime(c.pubAt), c.duration].filter(Boolean).join('｜');
            const summary = c.summary ? `\n   ${c.summary.slice(0, 120)}` : '';
            return `[${c.id}] ${meta}｜${c.title}${summary}`;
        }).join('\n')
        : `这次没抓到新的内容${failedFeeds.length ? `（${failedFeeds.slice(0, 4).join('、')} 没连上）` : ''}。`;

    const totalBytes = works.reduce((sum, w) => sum + utf8Bytes(w.code), 0);
    const workLines = works.slice(0, 8).map(w => `[${w.id}]《${w.title || '无题'}》${w.kind} ${formatBytes(utf8Bytes(w.code))}${w.note ? `｜${String(w.note).replace(/\s+/g, ' ').slice(0, 80)}` : ''}`).join('\n');
    const workSummary = `共 ${works.length}/${WISH_WORK_MAX_COUNT} 件，已用 ${formatBytes(totalBytes)}/${formatBytes(WISH_WORK_MAX_TOTAL_BYTES)}`
        + (workLines ? `\n${workLines}` : '');

    const authorNameOf = (id: string): string => {
        if (id === 'user') return user.name || '我';
        const hit = characters.find(c => c.id === id);
        if (hit) return hit.name;
        if (id === char.id) return char.name;
        return '另一位角色';
    };

    const essayList = essays.slice(0, 8);
    const essayLines = essayList.map(e => {
        const body = String(e.content || '').trim();
        const notes = (e.notes || []).slice(-6);
        const noteLines = notes.length
            ? '\n    便签：' + notes.map(n => `${authorNameOf(n.authorId)}：${String(n.content || '').replace(/\s+/g, ' ').slice(0, 90)}`).join(' / ')
            : '';
        return `[${e.id}]《${e.title || '无题'}》 ${authorNameOf(e.charId)} · ${formatPubTime(e.updatedAt)} · ${body.length}字\n    正文：${body}${noteLines}`;
    }).join('\n');
    const essaySummary = essays.length === 0
        ? '（本子还是空的，还没人写随笔）'
        : `共 ${essays.length} 篇（下面是最新 ${essayList.length} 篇）\n${essayLines}`;

    const seesListening = !!music && canCharSeeUserListening(char, music.userListening, music.isListeningTogether);
    const canOfferSong = !!music && seesListening && music.canAddSong;
    let musicSection = '';
    if (seesListening && music) {
        const atmosphere = ContextBuilder.buildMusicAtmosphere(
            char, user.name, music.userListening, null, music.isListeningTogether, null,
        );
        if (atmosphere.trim()) musicSection += `\n${atmosphere.trim()}\n`;
        if (music.canAddSong) {
            const title = music.userListening.artists
                ? `《${music.userListening.songName}》— ${music.userListening.artists}`
                : `《${music.userListening.songName}》`;
            musicSection += `\n【正在听的歌】
${user.name} 此刻正在听${title}。如果你也被这首歌打动、想把它收进自己的歌单，可以选下面的动作（每用一次占一次动作机会）：
- {"action":"song"} — 放进你的第一个歌单
- {"action":"song","playlist":"歌单标题"} — 放进上面【你的歌单】里已有的某个歌单
- {"action":"song","newPlaylist":"新歌单标题","description":"描述"} — 现场新建一个歌单再收进去
不想收就做别的事，不用勉强。
`;
        }
    }

    const canAnnotate = essays.length > 0;
    const actionLines = [
        `- read：从【还没看过的新内容】里挑 1~2 篇读，先只给编号；选中后会把文章正文全文交给你，你再据此写感想（一两句，像写给自己，不必复述原文）、决定要不要分享给${user.name}，一次活动最多分享 ${WISH_SHARE_MAX_PER_WAKE} 篇。`,
        `- essay：写点东西放进你的「随笔」，标题自定，内容不限，用什么语言、暗号、自创文字都可以。`,
        ...(canAnnotate ? [`- annotate：给【随笔本】里某篇随笔贴一张便签（批注）。essayId 用方括号里的编号，content 写一两句话（最多 300 字）；可以回应正文，也可以回应已有的便签。`] : []),
        ...(canOfferSong ? [`- song：把${user.name} 此刻正在听的歌收进你自己的歌单（具体写法见【正在听的歌】）。`] : []),
        `- work：做一个单文件小作品放进「愿造所」。kind 用 html（小游戏/交互页/粒子画）、svg（图形动画）或 js（Canvas/WebGL 动画）；必须纯离线，不引用 CDN、外链图片、字体，不联网；不能写同步死循环；代码不超过 64KB，尽量短小精悍（最好控制在 5000 字以内）；只输出代码本体。想改旧作品就带上 targetId，会覆盖旧的那件（只留最新版）。
  注意：code 里所有 "<" 必须写成 \\u003c、所有 ">" 必须写成 \\u003e（JSON 的转义写法，解析后就是正常的尖括号）；直接写尖括号会被通道过滤掉，作品就打不开了。`,
        `- work_cleanup：删掉愿造所里不想留的旧作品（给 ids）。`,
        `- xhs：去刷小红书（用你平时的自由活动方式；这一步做完，这次活动就结束）。`,
        `- rest：什么也不做，这次到此为止。`,
    ].join('\n');

    const exampleLines = [
        `{"action":"read","articles":[{"id":"site:xxx"}]}`,
        `{"action":"essay","title":"……","content":"……"}`,
        ...(canAnnotate ? [`{"action":"annotate","essayId":"es_xxx","content":"……"}`] : []),
        ...(canOfferSong ? [`{"action":"song","playlist":"……"}`] : []),
        `{"action":"work","title":"……","kind":"html","code":"……","note":"……"}`,
        `{"action":"work_cleanup","ids":["wk_xxx"]}`,
        `{"action":"xhs"}`,
        `{"action":"rest","say":"……"}`,
    ].join('\n');

    return `【自动活动｜没有人在叫你】
现在是 ${localNowText(now)}。${user.name}这会儿没在跟你说话，你有一段自己的空档，想做点什么、或者什么都不做都行。
这一轮你最多还有 ${budget} 次动作机会，每做一件事用掉一次；想停下随时可以停。

每步只选一个动作：
${actionLines}

【还没看过的新内容】
${candidateLines}
（方括号里的编号就是 id）

【随笔本】
（来自手机里的「随笔」App）
${essaySummary}

【你的愿造所】
（来自手机里的「愿造所」App）
${workSummary}${musicSection}
只输出一个 JSON 对象，不要输出解释、不要用 markdown 代码块。格式示例：
${exampleLines}`;
}

function parseReadFeedback(raw: string): Map<string, { thought?: string; share?: boolean }> {
    const map = new Map<string, { thought?: string; share?: boolean }>();
    const start = raw.indexOf('[');
    const end = raw.lastIndexOf(']');
    if (start < 0 || end <= start) return map;
    let list: any;
    try { list = JSON.parse(raw.slice(start, end + 1)); } catch { return map; }
    if (!Array.isArray(list)) return map;
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const id = String(item.id || '').trim();
        if (!id) continue;
        map.set(id, {
            thought: typeof item.thought === 'string' ? item.thought.trim().slice(0, 600) : undefined,
            share: item.share === true,
        });
    }
    return map;
}

async function callWakeModel(deps: WishWakeDeps, convo: { role: 'user' | 'assistant'; content: string }[]): Promise<string> {
    const api = resolveDialogueApi(deps.apiConfig, deps.char as any);
    const baseUrl = String(api.baseUrl || '').replace(/\/+$/, '');
    if (!baseUrl || !api.model) throw new Error('还没有配置可用的对话模型');
    const built = await ContextBuilder.buildCharacterRequest(
        { char: deps.char as any, user: deps.user, includeDetailedMemories: true, scene: 'apps.freeRoam' } as any,
        convo as any,
    );
    const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${api.apiKey || 'sk-none'}`,
        },
        body: JSON.stringify({ model: api.model, messages: built, stream: false, temperature: 0.85 }),
        __sullyMeta: {
            appId: 'wish_wake',
            appName: '自动唤醒',
            charId: deps.char.id,
            charName: deps.char.name,
            purpose: '自动活动',
        },
    } as RequestInit);
    if (!res.ok) throw new Error(`模型返回 ${res.status}`);
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!text) throw new Error('模型没有返回内容');
    return text;
}

async function sendShareCard(char: CharacterProfile, rec: RssArticleRecord): Promise<void> {
    await DB.saveMessage({
        charId: char.id,
        role: 'assistant',
        type: 'rss_share',
        content: `分享了《${rec.title}》`,
        metadata: {
            rssShare: {
                title: rec.title,
                feed: rec.feed,
                kind: rec.kind,
                link: rec.link,
                summary: rec.summary,
                fullText: rec.fullText || '',
                fullTextTruncated: !!rec.fullTextTruncated,
                thought: rec.thought || '',
            },
        },
    });
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('wish-shared', { detail: { charId: char.id } }));
    }
}

export async function runWishWake(deps: WishWakeDeps): Promise<WishWakeResult> {
    const { char, user } = deps;
    const budget = clampWishBudget(deps.budget ?? 4);
    const wakeAt = Date.now();
    const status = (s: string) => { try { deps.onStatus?.(s); } catch { /* ignore */ } };
    const actions: string[] = [];
    const memories: MemoryFragment[] = [];
    const recallChar: CharacterProfile = { ...char, memoryPalaceInjection: '', roomPlatesInjection: '' };
    try {
        await injectMemoryPalace(recallChar, undefined, '自由活动 随笔 想起我们之间值得写下来的往事', user?.name);
    } catch (e) {
        console.warn('[Wish] memory palace recall failed:', e);
    }
    const wakeDeps: WishWakeDeps = { ...deps, char: recallChar };
    const remember = async (summary: string) => {
        const memory: MemoryFragment = {
            id: `mem-wish-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            date: getLocalDateKey(),
            summary,
            mood: 'creative',
        };
        memories.push(memory);
        try { await deps.onMemory?.(memory); } catch (e) { console.warn('[Wish] 记忆即时保存失败', e); }
    };
    const memExcerpt = (text: string, max = 120): string => {
        const s = String(text || '').replace(/\s+/g, ' ').trim();
        return s.length > max ? `${s.slice(0, max)}…` : s;
    };
    let calls = 0;

    try {
        await DB.pruneWishData(wakeAt);
    } catch { /* ignore */ }

    status('翻看今天的新内容…');
    let candidates: FeedCandidate[] = [];
    let failedFeeds: string[] = [];
    try {
        const [seenIds, fetched] = await Promise.all([
            DB.getRssSeenIds(char.id).catch(() => [] as string[]),
            fetchAllFeedCandidates(RSS_FEEDS, 5),
        ]);
        failedFeeds = fetched.failed;
        const seenLocal = new Set(seenIds.map(id => (id.startsWith(`${char.id}:`) ? id.slice(char.id.length + 1) : id)));
        candidates = pickFreshCandidates(fetched.candidates, seenLocal, 12);
    } catch { /* ignore */ }

    let works: WishWorkRecord[] = [];
    try { works = await DB.getWishWorks(char.id); } catch { /* ignore */ }
    let essays: EssayRecord[] = [];
    try { essays = await DB.getEssays(); } catch { /* ignore */ }
    let allCharacters: CharacterProfile[] = [];
    try { allCharacters = await DB.getAllCharacters(); } catch { /* ignore */ }
    const music = buildWakeMusicContext(char, loadMusicPlaybackSnapshot());

    const convo: { role: 'user' | 'assistant'; content: string }[] = [
        {
            role: 'user',
            content: buildWakePrompt({
                char, user, now: new Date(wakeAt), budget, candidates, works, essays, characters: allCharacters, music, failedFeeds,
            }),
        },
    ];

    let sharedCount = 0;
    let parseFailures = 0;

    for (let step = 0; step < budget; step++) {
        calls++;
        status(step === 0 ? '想想这会儿做什么…' : '接着折腾…');
        let raw = '';
        try {
            raw = await callWakeModel(wakeDeps, convo);
        } catch (e: any) {
            return { ok: false, calls, summary: '', actions, memories, error: e?.message ? String(e.message) : '模型没回上来' };
        }
        const action = parseWakeAction(raw);
        convo.push({ role: 'assistant', content: raw.slice(0, 20000) });
        if (!action) {
            parseFailures++;
            if (actions.length === 0) {
                return { ok: false, calls, summary: '', actions, memories, error: '模型没有按约定的格式回应' };
            }
            break;
        }
        if (action.action === 'rest') {
            actions.push('歇了一会儿');
            break;
        }

        let resultText = '';
        if (action.action === 'read') {
            const records: RssArticleRecord[] = [];
            const readLocalIds: string[] = [];
            const lines: string[] = [];
            const selected: { cand: FeedCandidate; item: WakeReadItem }[] = [];
            const seenIds = new Set<string>();
            for (const item of action.articles) {
                const cand = candidates.find(c => c.id === item.id);
                if (!cand) {
                    lines.push(`${item.id} 找不到或者已经读过了`);
                    continue;
                }
                if (seenIds.has(cand.id)) continue;
                seenIds.add(cand.id);
                selected.push({ cand, item });
            }
            const fullList = await Promise.all(selected.map(({ cand }) =>
                fetchArticleFullText({ link: cand.link, rssBody: cand.fullText })
                    .catch(() => ({ fullText: '', truncated: false }))));
            let feedback = new Map<string, { thought?: string; share?: boolean }>();
            if (selected.some((_, i) => fullList[i].fullText.length >= ARTICLE_MIN_BODY_CHARS)) {
                const articlePrompts = selected.map(({ cand }, i) =>
                    `【${i + 1}】id: ${cand.id}\n标题：${cand.title}\n来源：${cand.feed}\n${fullList[i].fullText ? `正文：\n${fullList[i].fullText}` : `（没抓到正文，只有摘要：${cand.summary}）`}`).join('\n\n');
                convo.push({
                    role: 'user',
                    content: `你刚选中了下面 ${selected.length} 篇文章。有「正文」的按正文写；标了「没抓到正文」的只能依据摘要，信息不够就少写或直说没读到，不要编造文章里没有的内容，也别假装看过原文。请逐篇写一句你自己的感想（一两句，像写给自己，别整段复述），并决定要不要分享给${user.name}。只输出 JSON 数组：[{"id":"...","thought":"...","share":true/false}]。\n\n${articlePrompts}`,
                });
                try {
                    const readRaw = await callWakeModel(wakeDeps, convo);
                    calls++;
                    convo.push({ role: 'assistant', content: readRaw.slice(0, 20000) });
                    feedback = parseReadFeedback(readRaw);
                } catch { /* ignore */ }
            }
            for (let i = 0; i < selected.length; i++) {
                const { cand, item } = selected[i];
                const fb = feedback.get(cand.id);
                const thought = fb?.thought ?? item.thought;
                const share = (fb?.share ?? item.share) && sharedCount < WISH_SHARE_MAX_PER_WAKE;
                const full = fullList[i];
                const rec: RssArticleRecord = {
                    id: `${char.id}:${cand.id}`,
                    charId: char.id,
                    feed: cand.feed,
                    category: cand.category,
                    kind: cand.kind,
                    title: cand.title,
                    summary: cand.summary,
                    fullText: full.fullText || undefined,
                    fullTextTruncated: full.truncated || undefined,
                    link: cand.link,
                    pubAt: cand.pubAt,
                    duration: cand.duration,
                    readAt: wakeAt,
                    thought: thought || undefined,
                    shared: share,
                    sharedAt: share ? wakeAt : undefined,
                    wokeAt: wakeAt,
                };
                records.push(rec);
                readLocalIds.push(cand.id);
                if (share) {
                    try { await sendShareCard(char, rec); } catch { /* ignore */ }
                    sharedCount++;
                    actions.push(`读了《${cand.title}》并分享`);
                    lines.push(`已读《${cand.title}》，感想记下了，并已分享给${user.name}`);
                } else {
                    actions.push(`读了《${cand.title}》`);
                    lines.push(`已读《${cand.title}》，感想记下了`);
                }
            }
            if (records.length) {
                try {
                    await DB.saveRssArticles(records);
                    await DB.markRssSeen(char.id, readLocalIds, wakeAt);
                } catch { /* ignore */ }
                candidates = candidates.filter(c => !readLocalIds.includes(c.id));
                resultText = lines.join('；');
            } else {
                resultText = lines.join('；') || '没有可读的条目';
            }
        } else if (action.action === 'essay') {
            const title = action.title || '无题';
            const now = Date.now();
            const rec: EssayRecord = {
                id: `es_${now}_${hashText(`${title}|${action.content.slice(0, 30)}|${Math.random()}`).slice(0, 6)}`,
                charId: char.id,
                title,
                content: action.content,
                createdAt: now,
                updatedAt: now,
            };
            try {
                await DB.saveEssay(rec);
                actions.push(`写了随笔《${title}》`);
                await remember(`我在自动活动里写了篇随笔《${title}》：${memExcerpt(action.content)}`);
                resultText = `已写入随笔《${title}》`;
            } catch {
                resultText = '随笔没存上';
            }
        } else if (action.action === 'annotate') {
            let target: EssayRecord | undefined;
            try { target = (await DB.getEssays()).find(e => e.id === action.essayId); } catch { /* ignore */ }
            if (!target) {
                resultText = `没找到编号 ${action.essayId} 的随笔`;
            } else {
                const now = Date.now();
                const updated: EssayRecord = {
                    ...target,
                    notes: [...(target.notes || []), {
                        id: `en_${now}_${hashText(`${action.essayId}|${action.content.slice(0, 20)}|${Math.random()}`).slice(0, 6)}`,
                        authorId: char.id,
                        content: action.content,
                        createdAt: now,
                    }],
                };
                try {
                    await DB.saveEssay(updated);
                    essays = essays.map(e => e.id === updated.id ? updated : e);
                    actions.push(`给《${target.title || '无题'}》贴了张便签`);
                    await remember(`我在随笔《${target.title || '无题'}》下贴了张便签：${memExcerpt(action.content)}`);
                    resultText = `已在《${target.title || '无题'}》下面贴好便签`;
                } catch {
                    resultText = '便签没贴上';
                }
            }
        } else if (action.action === 'song') {
            const liveSnap = loadMusicPlaybackSnapshot();
            const cur = liveSnap?.current;
            if (!liveSnap?.playing || !cur) {
                resultText = '现在没在放歌，没法收';
            } else if (cur.local || cur.localFileId != null || !canAddSongToCharPlaylist(cur)) {
                actions.push(`想收《${cur.name}》但这是本地歌`);
                resultText = '这首是本地导入或生成的歌，不能收进角色歌单';
            } else {
                const together = (liveSnap.listeningTogetherWith || []).includes(char.id);
                if (!canCharSeeUserListening(char, { songName: cur.name }, together)) {
                    resultText = `${user.name} 现在没让你知道在听什么，没法收`;
                } else {
                    const hooks = loadMusicHooks();
                    if (!hooks) {
                        resultText = '音乐播放器还没准备好，暂时收不了';
                    } else {
                        const playlistSong: CharPlaylistSong = {
                            id: cur.id,
                            name: cur.name,
                            artists: cur.artists,
                            album: cur.album,
                            albumPic: cur.albumPic,
                            duration: cur.duration,
                            fee: cur.fee,
                            source: 'user',
                            addedAt: Date.now(),
                        };
                        const target = action.newPlaylist
                            ? { kind: 'new' as const, title: action.newPlaylist, description: action.description }
                            : action.playlist
                                ? { kind: 'existing' as const, title: action.playlist }
                                : undefined;
                        try {
                            const added = await hooks.addSongToCharPlaylist(char.id, playlistSong, target);
                            if (!added) {
                                resultText = '没加进歌单';
                            } else if ('refused' in added) {
                                actions.push(`想收《${cur.name}》但没收成`);
                                resultText = '这首是本地导入的歌，不能收进角色歌单';
                            } else {
                                actions.push(`${added.created ? '新建歌单并' : ''}把《${cur.name}》收进《${added.playlistTitle}》`);
                                resultText = added.created
                                    ? `已新建歌单《${added.playlistTitle}》，并把《${cur.name}》收进去`
                                    : `已把《${cur.name}》收进《${added.playlistTitle}》`;
                            }
                        } catch {
                            resultText = '收歌失败';
                        }
                    }
                }
            }
        } else if (action.action === 'work') {
            const kind = normalizeWorkKind(action.kind, action.code);
            const bytes = utf8Bytes(action.code);
            const syntaxError = findWorkScriptSyntaxError(kind, action.code);
            if ((kind === 'html' || kind === 'svg') && !action.code.includes('<')) {
                actions.push('作品没存上（标签被过滤）');
                resultText = '保存失败：你交上来的代码里一个尖括号标签都没有，像是被通道当成 HTML 过滤掉了。请把代码里所有 "<" 写成 \\u003c、所有 ">" 写成 \\u003e（JSON 转义写法）后重新输出这件作品，别省略任何标签。';
            } else if (bytes > WISH_WORK_MAX_BYTES) {
                resultText = `代码有 ${formatBytes(bytes)}，超过 64KB 上限，没有保存。把代码精简到 64KB 以内再试。`;
            } else {
                const target = action.targetId ? works.find(w => w.id === action.targetId) : undefined;
                const others = works.filter(w => w.id !== target?.id);
                const usedBytes = others.reduce((sum, w) => sum + utf8Bytes(w.code), 0);
                if (others.length + 1 > WISH_WORK_MAX_COUNT || usedBytes + bytes > WISH_WORK_MAX_TOTAL_BYTES) {
                    actions.push('想放新作品，但愿造所满了');
                    resultText = `愿造所满了（上限 ${WISH_WORK_MAX_COUNT} 件 / 20MB）。先用 work_cleanup 删掉几件不想要的，或者改旧作品，再放新的。`;
                } else {
                    const now = Date.now();
                    const title = action.title || target?.title || '未命名小作';
                    const rec: WishWorkRecord = {
                        id: target?.id || `wk_${now}_${Math.random().toString(36).slice(2, 6)}`,
                        charId: char.id,
                        title,
                        kind,
                        code: action.code,
                        note: action.note,
                        createdAt: target?.createdAt || now,
                        updatedAt: now,
                    };
                    try {
                        await DB.saveWishWork(rec);
                        works = [rec, ...others];
                        actions.push(`${target ? '改了' : '做了'}作品《${title}》${syntaxError ? '（脚本语法错误）' : ''}`);
                        await remember(`我在愿造所${target ? '改了' : '做了'}件小作品《${title}》（${kind}）${action.note ? `：${memExcerpt(action.note, 100)}` : ''}`);
                        const savedSummary = `${target ? '已更新' : '已保存'}《${title}》（${kind}，${formatBytes(bytes)}）`;
                        resultText = syntaxError
                            ? `${savedSummary}，但脚本有语法错误（${syntaxError}），预览可能无法运行。作品已经保存下来了，不用重试；之后可以修，或者导出代码手动修。`
                            : savedSummary;
                    } catch {
                        resultText = '作品没存上';
                    }
                }
            }
        } else if (action.action === 'work_cleanup') {
            const targets = works.filter(w => action.ids.includes(w.id));
            for (const w of targets) {
                try { await DB.deleteWishWork(w.id); } catch { /* ignore */ }
            }
            works = works.filter(w => !targets.some(t => t.id === w.id));
            actions.push(targets.length ? `清掉了 ${targets.length} 件旧作品` : '想清作品但没找到');
            resultText = targets.length ? `已删除 ${targets.length} 件作品` : '没有找到这些作品 id';
        } else if (action.action === 'xhs') {
            actions.push('刷了小红书');
            if (!deps.realtimeConfig?.xhsMcpConfig?.serverUrl) {
                resultText = '小红书没有配置连接，这次没刷成';
            } else {
                try {
                    await XhsFreeRoamEngine.run(char, user, deps.apiConfig, deps.realtimeConfig, {
                        onStatus: () => {},
                        onThinking: () => {},
                        onActivity: () => {},
                        onComplete: () => {},
                        onError: () => {},
                    });
                    resultText = '刷完小红书了';
                } catch (e: any) {
                    resultText = `刷小红书没成功：${e?.message ? String(e.message) : '出错了'}`;
                }
            }
            convo.push({ role: 'user', content: `动作结果：${resultText}` });
            break;
        }

        convo.push({
            role: 'user',
            content: `动作结果：${resultText}\n（已用 ${step + 1} 次，还剩 ${Math.max(0, budget - step - 1)} 次动作机会）`,
        });
        if (step === budget - 1) break;
    }

    const summary = actions.length ? actions.join('；') : '转了一圈，什么也没做';
    void parseFailures;
    return { ok: true, calls, summary, actions, memories };
}
