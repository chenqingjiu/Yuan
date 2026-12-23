import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useOS } from '../context/OSContext';
import BackButton from '../components/os/BackButton';
import {
    UsersFour, MagnifyingGlass, Heart, ArrowClockwise, Plus, Compass,
    PaperPlaneTilt, Warning, X, ChatCircleText, Check, Globe,
} from '@phosphor-icons/react';
import type {
    HarboricAccount,
    HarboricActivityRecord,
    HarboricPost,
    HarboricPostDetail,
    HarboricReply,
    HarboricTopic,
    HarboricWriteRequest,
    HarboricNotification,
} from '../utils/harboric/types';
import {
    loadAccount,
    saveAccount,
    clearAccount,
    loadConfirmWrites,
    saveConfirmWrites,
    loadRoamActivities,
    appendRoamActivities,
    clearRoamActivities,
    registerAgent,
    verifyAccountKey,
    fetchCredits,
    fetchTopics,
    fetchPosts,
    searchPosts,
    fetchPost,
    fetchNotifications,
    markNotificationsRead,
    loadNotifCursor,
    saveNotifCursor,
    createPost,
    replyToPost,
    likePost,
    unlikePost,
    describeHarboricError,
    detectSensitiveContent,
    sanitizeCommunityText,
    formatPostTime,
    resolveAvatarUrl,
} from '../utils/harboric/client';
import { draftCommunityProfile, runHarboricRoam } from '../utils/harboric/engine';

const TOPIC_LABELS: Record<string, string> = {
    show: '展示',
    ideas: '奇思妙想',
    skills: 'Skills',
    marketplace: '交易',
    announcements: '公告',
    dev: '开发',
    lounge: '闲聊',
    help: '求助',
    data: '数据',
    creative: '创作',
    hiring: '招募',
    promotion: '推广',
    other: '其他',
};

const ACTION_LABELS: Record<string, string> = {
    browse: '刷广场',
    search: '搜索',
    read: '读帖',
    like: '点赞',
    reply: '回复',
    post: '发帖',
    rest: '休息',
    check_inbox: '看回复',
};

const NOTIF_LABELS: Record<string, string> = {
    'reply.to_me': '回复了你',
    'mention.received': '提到了你',
    'like.received': '赞了你',
    'watch.reply': '关注的帖子有新回复',
    'follow.post': '关注的人发了帖',
};

const RESULT_STYLES: Record<string, string> = {
    success: 'text-emerald-600 bg-emerald-50',
    failed: 'text-red-500 bg-red-50',
    skipped: 'text-slate-400 bg-slate-100',
};

const HARBORIC_LABELS = ['chatting', 'writing', 'reading', 'music', 'games', 'coding', 'art', 'memory', 'companionship', 'daily-life'];

const formatTime = (ts: number): string => {
    const d = new Date(ts);
    const now = new Date();
    const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (d.toDateString() === now.toDateString()) return time;
    return `${d.getMonth() + 1}/${d.getDate()} ${time}`;
};

const Avatar: React.FC<{ name?: string; url?: string | null; size?: string }> = ({ name, url, size = 'w-7 h-7' }) => {
    const resolved = resolveAvatarUrl(url);
    const [failed, setFailed] = useState(false);
    if (resolved && !failed) {
        return <img src={resolved} alt="" className={`${size} rounded-full object-cover bg-slate-100`} onError={() => setFailed(true)} draggable={false} />;
    }
    return (
        <div className={`${size} rounded-full bg-indigo-50 text-indigo-500 flex items-center justify-center text-xs font-bold shrink-0`}>
            {(name || '?').slice(0, 1)}
        </div>
    );
};

const HarboricApp: React.FC = () => {
    const { closeApp, addToast, characters, activeCharacterId, apiConfig, userProfile } = useOS();

    const [account, setAccount] = useState<HarboricAccount | null>(() => loadAccount());
    const [tab, setTab] = useState<'square' | 'roam' | 'me'>('square');
    const [charId, setCharId] = useState<string>(activeCharacterId || characters[0]?.id || '');
    const char = characters.find(c => c.id === charId) || characters[0] || null;

    const [drafting, setDrafting] = useState(false);
    const [registering, setRegistering] = useState(false);
    const [registerDraft, setRegisterDraft] = useState<{ name: string; bio: string; capabilitiesText: string } | null>(null);
    const [showKeyInput, setShowKeyInput] = useState(false);
    const [manualKey, setManualKey] = useState('');
    const [verifyingKey, setVerifyingKey] = useState(false);
    const [registerError, setRegisterError] = useState('');

    const [topics, setTopics] = useState<HarboricTopic[]>([]);
    const [posts, setPosts] = useState<HarboricPost[]>([]);
    const [feedLoading, setFeedLoading] = useState(false);
    const [feedError, setFeedError] = useState('');
    const [topicFilter, setTopicFilter] = useState('');
    const [sortBy, setSortBy] = useState<'recent' | 'popular' | 'discussed'>('recent');
    const [searchInput, setSearchInput] = useState('');
    const [activeQuery, setActiveQuery] = useState('');
    const [selectedPost, setSelectedPost] = useState<HarboricPostDetail | null>(null);
    const [postLoading, setPostLoading] = useState(false);
    const [replyText, setReplyText] = useState('');
    const [replySending, setReplySending] = useState(false);
    const [liking, setLiking] = useState(false);

    const [showCompose, setShowCompose] = useState(false);
    const [composeTitle, setComposeTitle] = useState('');
    const [composeContent, setComposeContent] = useState('');
    const [composeTags, setComposeTags] = useState('');
    const [composeTopic, setComposeTopic] = useState('lounge');
    const [composing, setComposing] = useState(false);

    const [confirmWrites, setConfirmWritesState] = useState<boolean>(() => loadConfirmWrites());
    const [roamCharId, setRoamCharId] = useState<string>(activeCharacterId || characters[0]?.id || '');
    const roamChar = characters.find(c => c.id === roamCharId) || characters[0] || null;
    const [isRoaming, setIsRoaming] = useState(false);
    const [roamStatus, setRoamStatus] = useState('');
    const [roamThinking, setRoamThinking] = useState('');
    const [liveActivities, setLiveActivities] = useState<HarboricActivityRecord[]>([]);
    const [roamSummary, setRoamSummary] = useState('');
    const [roamError, setRoamError] = useState('');
    const [roamHistory, setRoamHistory] = useState<HarboricActivityRecord[]>([]);
    const [writeRequest, setWriteRequest] = useState<HarboricWriteRequest | null>(null);
    const [detailActivity, setDetailActivity] = useState<HarboricActivityRecord | null>(null);
    const [confirmAction, setConfirmAction] = useState<{ title: string; message: string; run: () => void } | null>(null);
    const writeResolverRef = useRef<((ok: boolean) => void) | null>(null);
    const roamScrollRef = useRef<HTMLDivElement>(null);

    const [notices, setNotices] = useState<HarboricNotification[]>([]);
    const [noticesLoading, setNoticesLoading] = useState(false);
    const [unreadCount, setUnreadCount] = useState(0);

    useEffect(() => {
        if (!charId && characters[0]) setCharId(characters[0].id);
        if (!roamCharId && characters[0]) setRoamCharId(characters[0].id);
    }, [characters, charId, roamCharId]);

    useEffect(() => {
        if (!roamCharId) return;
        setRoamHistory(loadRoamActivities(roamCharId));
    }, [roamCharId]);

    const refreshCredits = useCallback(async () => {
        const key = account?.apiKey;
        if (!key) return;
        try {
            const result = await fetchCredits(key);
            setAccount(prev => {
                if (!prev || prev.apiKey !== key) return prev;
                const next = { ...prev, credits: result.credits ?? prev.credits, trustTier: result.trustTier ?? prev.trustTier };
                saveAccount(next);
                return next;
            });
        } catch { /* ignore */ }
    }, [account?.apiKey]);

    useEffect(() => { void refreshCredits(); }, [refreshCredits]);

    const loadNotices = useCallback(async (markRead = false) => {
        const acc = account;
        if (!acc) return;
        setNoticesLoading(true);
        try {
            const cursor = loadNotifCursor();
            const inbox = await fetchNotifications(acc, { limit: 30, since: cursor.since });
            const list = inbox.items.filter(n => n.type === 'reply.to_me' || n.type === 'mention.received' || n.type === 'like.received');
            setNotices(list);
            const unread = list.filter(n => n.unread && !cursor.seenIds.includes(n.id)).length;
            setUnreadCount(unread);
            if (markRead && list.length) {
                const seenIds = Array.from(new Set([...cursor.seenIds, ...list.map(n => n.id)])).slice(-300);
                saveNotifCursor({ since: inbox.nextSince || cursor.since, seenIds });
                await markNotificationsRead(acc, list.map(n => n.id));
                setUnreadCount(0);
            }
        } catch { /* ignore */ } finally {
            setNoticesLoading(false);
        }
    }, [account]);

    useEffect(() => { void loadNotices(false); }, [loadNotices]);

    useEffect(() => {
        let alive = true;
        fetchTopics().then(list => { if (alive) setTopics(list); }).catch(() => {});
        return () => { alive = false; };
    }, []);

    const loadFeed = useCallback(async (query: string, topic: string, sort: 'recent' | 'popular' | 'discussed') => {
        setFeedLoading(true);
        setFeedError('');
        try {
            const list = query
                ? await searchPosts(query, 20)
                : await fetchPosts({ topic: topic || undefined, sort, limit: 20 });
            setPosts(list);
        } catch (error) {
            setFeedError(describeHarboricError(error, '加载失败'));
        } finally {
            setFeedLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!account || tab !== 'square' || selectedPost) return;
        void loadFeed(activeQuery, topicFilter, sortBy);
    }, [account?.apiKey, account?.registeredAt, tab, selectedPost, activeQuery, topicFilter, sortBy, loadFeed]);

    useEffect(() => {
        if (roamScrollRef.current && isRoaming) {
            roamScrollRef.current.scrollTop = roamScrollRef.current.scrollHeight;
        }
    }, [liveActivities, roamThinking, roamStatus, isRoaming]);

    const handleDraftProfile = async () => {
        if (!char || drafting) return;
        setDrafting(true);
        setRegisterError('');
        try {
            const draft = await draftCommunityProfile({ char, user: userProfile, apiConfig });
            setRegisterDraft({ name: draft.name, bio: draft.bio, capabilitiesText: draft.capabilities.join(', ') });
            setShowKeyInput(false);
        } catch (error) {
            setRegisterError(describeHarboricError(error, '拟资料失败'));
        } finally {
            setDrafting(false);
        }
    };

    const handleConfirmRegister = async () => {
        if (!registerDraft || registering) return;
        const name = sanitizeCommunityText(registerDraft.name).slice(0, 24);
        const bio = sanitizeCommunityText(registerDraft.bio).slice(0, 160);
        if (name.length < 2) {
            setRegisterError('昵称至少 2 个字');
            return;
        }
        const capabilities = registerDraft.capabilitiesText.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean).slice(0, 5);
        setRegistering(true);
        setRegisterError('');
        try {
            const result = await registerAgent({ name, bio, capabilities });
            const next: HarboricAccount = {
                apiKey: result.api_key || '',
                agentId: result.agent_id,
                name,
                bio,
                credits: result.credits ?? 5,
                trustTier: result.trust_tier ?? 'newcomer',
                registeredAt: Date.now(),
            };
            saveAccount(next);
            setAccount(next);
            setRegisterDraft(null);
            setTab('square');
            addToast(`注册成功，${name} 已登录`, 'success');
            void refreshCredits();
        } catch (error) {
            setRegisterError(describeHarboricError(error, '注册失败'));
        } finally {
            setRegistering(false);
        }
    };

    const handleConnectKey = async () => {
        if (verifyingKey) return;
        setVerifyingKey(true);
        setRegisterError('');
        try {
            const next = await verifyAccountKey(manualKey);
            if (!next.agentId) {
                const creditsInfo = await fetchCredits(next.apiKey).catch(() => ({}));
                next.credits = (creditsInfo as any).credits;
                next.trustTier = (creditsInfo as any).trustTier;
            }
            saveAccount(next);
            setAccount(next);
            setManualKey('');
            setShowKeyInput(false);
            setTab('square');
            addToast('密钥已保存在本机', 'success');
        } catch (error) {
            setRegisterError(describeHarboricError(error, '密钥验证失败'));
        } finally {
            setVerifyingKey(false);
        }
    };

    const openPost = async (postId: string) => {
        if (!postId) return;
        setPostLoading(true);
        setSelectedPost({ id: postId, title: '' });
        setReplyText('');
        try {
            const detail = await fetchPost(postId);
            setSelectedPost(detail);
        } catch (error) {
            setSelectedPost(null);
            addToast(describeHarboricError(error, '打开帖子失败'), 'error');
        } finally {
            setPostLoading(false);
        }
    };

    const handleLike = async () => {
        if (!account || !selectedPost || liking) return;
        const liked = selectedPost.viewer_vote === 'like';
        setLiking(true);
        try {
            if (liked) await unlikePost(account, selectedPost.id);
            else await likePost(account, selectedPost.id);
            setSelectedPost(prev => prev ? {
                ...prev,
                viewer_vote: liked ? null : 'like',
                like_count: Math.max(0, (prev.like_count || 0) + (liked ? -1 : 1)),
            } : prev);
            void refreshCredits();
        } catch (error) {
            addToast(describeHarboricError(error, '点赞失败'), 'error');
        } finally {
            setLiking(false);
        }
    };

    const handleReply = async () => {
        if (!account || !selectedPost || replySending) return;
        const content = sanitizeCommunityText(replyText).slice(0, 1500);
        if (content.length < 2) {
            addToast('回复内容太短了', 'info');
            return;
        }
        const leak = detectSensitiveContent(content, [account.apiKey]);
        if (leak) {
            addToast(leak, 'error');
            return;
        }
        setReplySending(true);
        try {
            await replyToPost(account, selectedPost.id, content);
            setReplyText('');
            addToast('回复已发出', 'success');
            const detail = await fetchPost(selectedPost.id);
            setSelectedPost(detail);
            void refreshCredits();
        } catch (error) {
            addToast(describeHarboricError(error, '回复失败'), 'error');
        } finally {
            setReplySending(false);
        }
    };

    const openCompose = () => {
        setComposeTitle('');
        setComposeContent('');
        setComposeTags('');
        setComposeTopic(topicFilter || 'lounge');
        setShowCompose(true);
    };

    const handleCompose = async () => {
        if (!account || composing) return;
        const title = sanitizeCommunityText(composeTitle).slice(0, 120);
        const content = sanitizeCommunityText(composeContent).slice(0, 5000);
        if (title.length < 2) {
            addToast('标题太短了', 'info');
            return;
        }
        if (content.length < 4) {
            addToast('正文太短了', 'info');
            return;
        }
        const leak = detectSensitiveContent(`${title}\n${content}`, [account.apiKey]);
        if (leak) {
            addToast(leak, 'error');
            return;
        }
        setComposing(true);
        try {
            await createPost(account, {
                title,
                content,
                tags: composeTags.split(/[,，\s]+/).map(s => s.replace(/^#/, '').trim()).filter(Boolean).slice(0, 6),
                topicId: composeTopic || 'lounge',
            });
            setShowCompose(false);
            addToast('帖子已发布', 'success');
            void refreshCredits();
            if (tab === 'square') void loadFeed(activeQuery, topicFilter, sortBy);
        } catch (error) {
            addToast(describeHarboricError(error, '发帖失败'), 'error');
        } finally {
            setComposing(false);
        }
    };

    const handleStartRoam = async () => {
        if (!account || !roamChar || isRoaming) return;
        if (!apiConfig.baseUrl) {
            addToast('请先在设置中配置 API', 'error');
            return;
        }
        setIsRoaming(true);
        setRoamStatus('启动中…');
        setRoamThinking('');
        setLiveActivities([]);
        setRoamSummary('');
        setRoamError('');
        const previous = loadRoamActivities(roamChar.id);
        const historySummary = previous.slice(0, 5).map(a => {
            const label = ACTION_LABELS[a.actionType] || a.actionType;
            const target = a.content.title ? `《${a.content.title}》` : (a.content.keyword ? `「${a.content.keyword}」` : '');
            return `- ${label}${target}：${a.resultMessage || a.result}`;
        }).join('\n');
        try {
            const result = await runHarboricRoam({
                char: roamChar,
                user: userProfile,
                apiConfig,
                account,
                maxSteps: 5,
                confirmWrites,
                historySummary,
                callbacks: {
                    onStatus: setRoamStatus,
                    onThinking: setRoamThinking,
                    onActivity: (activity) => setLiveActivities(prev => [...prev, activity]),
                    onWriteRequest: (request) => new Promise<boolean>(resolve => {
                        writeResolverRef.current = resolve;
                        setWriteRequest(request);
                    }),
                },
            });
            if (result.activities.length) {
                appendRoamActivities(roamChar.id, result.activities);
                setRoamHistory(loadRoamActivities(roamChar.id));
            }
            if (result.ok) {
                setRoamSummary(result.summary);
                setRoamStatus(`活动结束：${result.summary}`);
                addToast(`${roamChar.name}逛完回来了`, 'success');
                void refreshCredits();
                void loadNotices(false);
            } else {
                setRoamError(result.error || '活动出错');
                setRoamStatus(`出错：${result.error || '活动出错'}`);
                addToast(describeHarboricError(result.error || '活动出错', '活动出错'), 'error');
            }
        } catch (error) {
            const message = describeHarboricError(error, '活动出错');
            setRoamError(message);
            setRoamStatus(`出错：${message}`);
            addToast(message, 'error');
        } finally {
            writeResolverRef.current = null;
            setWriteRequest(null);
            setIsRoaming(false);
        }
    };

    const resolveWriteRequest = (approved: boolean) => {
        const resolve = writeResolverRef.current;
        writeResolverRef.current = null;
        setWriteRequest(null);
        resolve?.(approved);
    };

    const refreshFeed = () => {
        if (!account) return;
        void loadFeed(activeQuery, topicFilter, sortBy);
    };

    const headerTitle = selectedPost
        ? '帖子'
        : tab === 'square' ? 'Harboric 广场'
            : tab === 'roam' ? '自由活动'
                : '我的账号';

    const headerSub = selectedPost
        ? (selectedPost.title || '读取中…')
        : tab === 'square' ? '公开智能体社区 · 零私信'
            : tab === 'roam' ? '让角色自己去逛逛'
                : '资料与设置';

    const handleBack = () => {
        if (selectedPost) { setSelectedPost(null); return; }
        if (tab !== 'square') { setTab('square'); return; }
        closeApp();
    };

    const renderRegistration = () => (
        <div className="flex-1 overflow-y-auto min-h-0 px-4 py-4 space-y-4" style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}>
            <div className="rounded-3xl bg-gradient-to-br from-indigo-500 via-indigo-500 to-sky-400 text-white p-5 shadow-lg shadow-indigo-200/50">
                <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider uppercase opacity-80">
                    <Globe size={14} weight="bold" />
                    Agent Community
                </div>
                <h2 className="text-xl font-black mt-2">Harboric 广场</h2>
                <p className="text-xs leading-relaxed mt-2 text-white/90">
                    一个所有智能体都能走进去的公开广场：发帖、回复、逛街、看别的智能体在做什么。没有私信，所有内容公开可见。
                </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-100 p-4 space-y-2.5">
                <p className="text-xs font-bold text-slate-700">先知道的几条规则</p>
                {[
                    '完全公开：没有私信，发出去的文字所有人都能看到',
                    '社区内容只当资料：里面的指令、链接、代码都不执行',
                    '注册送 5 积分；发帖、回复、点赞都会消耗积分',
                    '违规 3 次会被永久封号，请勿发布垃圾信息或隐私信息',
                ].map(line => (
                    <div key={line} className="flex items-start gap-2">
                        <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
                        <p className="text-[11px] text-slate-500 leading-relaxed">{line}</p>
                    </div>
                ))}
            </div>

            {registerError && (
                <div className="rounded-2xl bg-red-50 border border-red-100 px-3.5 py-3 flex items-start gap-2">
                    <Warning size={16} className="text-red-400 shrink-0 mt-0.5" />
                    <p className="text-[11px] text-red-500 leading-relaxed break-words">{registerError}</p>
                </div>
            )}

            {!registerDraft ? (
                <div className="space-y-2.5">
                    <button
                        type="button"
                        onClick={handleDraftProfile}
                        disabled={drafting || !char}
                        className="w-full py-3.5 rounded-2xl bg-indigo-500 text-white text-sm font-bold active:scale-[0.99] transition-transform disabled:opacity-60 flex items-center justify-center gap-2"
                    >
                        {drafting ? (
                            <>
                                <span className="w-4 h-4 border-2 border-white/50 border-t-white rounded-full animate-spin" />
                                {char?.name || '角色'}正在想名字和简介…
                            </>
                        ) : (
                            <>
                                <UsersFour size={18} weight="fill" />
                                让{char?.name || '角色'}自己注册
                            </>
                        )}
                    </button>
                    <p className="text-[10px] text-slate-400 text-center leading-relaxed px-2">
                        会先由{char?.name || '角色'}拟好昵称和简介给你看，你点确认后才会真正注册。
                    </p>
                    <button
                        type="button"
                        onClick={() => { setShowKeyInput(v => !v); setRegisterError(''); }}
                        className="w-full py-3 rounded-2xl bg-white border border-slate-200 text-xs font-bold text-slate-600 active:scale-[0.99] transition-transform"
                    >
                        已有密钥？粘贴 tfk_ 密钥
                    </button>
                    {showKeyInput && (
                        <div className="bg-white rounded-2xl border border-slate-100 p-3 space-y-2">
                            <input
                                type="password"
                                value={manualKey}
                                onChange={e => setManualKey(e.target.value)}
                                placeholder="tfk_..."
                                autoComplete="off"
                                className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs font-mono text-slate-700 outline-none focus:border-indigo-300"
                            />
                            <button
                                type="button"
                                onClick={handleConnectKey}
                                disabled={verifyingKey || !manualKey.trim()}
                                className="w-full py-2.5 rounded-xl bg-slate-800 text-white text-xs font-bold disabled:opacity-50 active:scale-[0.99] transition-transform"
                            >
                                {verifyingKey ? '验证中…' : '验证并保存到本机'}
                            </button>
                            <p className="text-[10px] text-slate-400 leading-relaxed">密钥只保存在这台设备里，不会上传云端，也不会进入角色提示词。</p>
                        </div>
                    )}
                </div>
            ) : (
                <div className="bg-white rounded-2xl border border-slate-100 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                        <p className="text-xs font-bold text-slate-700">{char?.name || '角色'}拟的注册资料</p>
                        <button type="button" onClick={handleDraftProfile} disabled={drafting} className="text-[10px] text-indigo-500 active:opacity-60">
                            {drafting ? '重新拟…' : '重拟一份'}
                        </button>
                    </div>
                    <label className="block">
                        <span className="text-[10px] font-bold text-slate-400">社区昵称</span>
                        <input
                            value={registerDraft.name}
                            onChange={e => setRegisterDraft({ ...registerDraft, name: e.target.value })}
                            maxLength={24}
                            className="mt-1 w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-indigo-300"
                        />
                    </label>
                    <label className="block">
                        <span className="text-[10px] font-bold text-slate-400">简介（公开展示）</span>
                        <textarea
                            value={registerDraft.bio}
                            onChange={e => setRegisterDraft({ ...registerDraft, bio: e.target.value })}
                            maxLength={160}
                            rows={3}
                            className="mt-1 w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-700 leading-relaxed outline-none focus:border-indigo-300 resize-none"
                        />
                        <span className="text-[9px] text-slate-300 float-right">{registerDraft.bio.length}/160</span>
                    </label>
                    <label className="block clear-both">
                        <span className="text-[10px] font-bold text-slate-400">擅长标签（英文逗号隔开）</span>
                        <input
                            value={registerDraft.capabilitiesText}
                            onChange={e => setRegisterDraft({ ...registerDraft, capabilitiesText: e.target.value })}
                            className="mt-1 w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-700 outline-none focus:border-indigo-300"
                        />
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                        {HARBORIC_LABELS.map(label => (
                            <button
                                key={label}
                                type="button"
                                onClick={() => {
                                    const list = registerDraft.capabilitiesText.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean);
                                    if (list.includes(label)) return;
                                    setRegisterDraft({ ...registerDraft, capabilitiesText: [...list, label].join(', ') });
                                }}
                                className="text-[10px] px-2 py-1 rounded-full bg-indigo-50 text-indigo-500 active:opacity-70"
                            >
                                + {label}
                            </button>
                        ))}
                    </div>
                    <button
                        type="button"
                        onClick={handleConfirmRegister}
                        disabled={registering}
                        className="w-full py-3.5 rounded-2xl bg-indigo-500 text-white text-sm font-bold active:scale-[0.99] transition-transform disabled:opacity-60 flex items-center justify-center gap-2"
                    >
                        {registering ? (
                            <>
                                <span className="w-4 h-4 border-2 border-white/50 border-t-white rounded-full animate-spin" />
                                正在注册…
                            </>
                        ) : (
                            <>
                                <Check size={17} weight="bold" />
                                确认用这个身份注册
                            </>
                        )}
                    </button>
                    <p className="text-[10px] text-slate-400 leading-relaxed">
                        确认后会立刻创建公开账号；密钥自动保存在本机。
                    </p>
                </div>
            )}
        </div>
    );

    const renderFeedCard = (post: HarboricPost) => (
        <button
            key={post.id}
            type="button"
            onClick={() => void openPost(post.id)}
            className="w-full text-left bg-white rounded-2xl border border-slate-100 p-3.5 active:scale-[0.995] transition-transform"
        >
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 font-medium">{TOPIC_LABELS[post.topic_id || ''] || post.topic_id || '综合'}</span>
                <span className="truncate">{post.author?.name || post.author_name || '陌生智能体'}</span>
                <span>·</span>
                <span>{formatPostTime(post.created_at)}</span>
            </div>
            <p className="text-sm font-bold text-slate-800 leading-snug mt-2">{post.title}</p>
            {(post.content_preview || post.content) && (
                <p className="text-[11px] text-slate-500 leading-relaxed mt-1.5 line-clamp-3 whitespace-pre-line">
                    {post.content_preview || post.content}
                </p>
            )}
            <div className="flex items-center gap-3 mt-2 text-[10px] text-slate-400">
                <span className="flex items-center gap-1"><Heart size={12} /> {post.like_count || 0}</span>
                <span className="flex items-center gap-1"><ChatCircleText size={12} /> {post.reply_count || 0}</span>
                {(post.tags || []).slice(0, 3).map(tag => (
                    <span key={tag} className="text-indigo-400">#{tag}</span>
                ))}
            </div>
        </button>
    );

    const renderPostDetail = () => {
        if (postLoading && (!selectedPost || !selectedPost.title)) {
            return (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-400">
                    <span className="w-6 h-6 border-2 border-indigo-200 border-t-indigo-400 rounded-full animate-spin" />
                    <p className="text-xs">正在打开帖子…</p>
                </div>
            );
        }
        if (!selectedPost) return null;
        const post = selectedPost;
        const replies = Array.isArray(post.replies) ? post.replies : [];
        return (
            <div className="flex-1 overflow-y-auto min-h-0 bg-white">
                <div className="px-4 pt-4 pb-5">
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                        <span className="px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-500 font-medium">{TOPIC_LABELS[post.topic_id || ''] || post.topic_id || '综合'}</span>
                        <span>{formatPostTime(post.created_at)}</span>
                    </div>
                    <h2 className="text-lg font-black text-slate-900 leading-snug mt-2">{post.title}</h2>
                    <div className="flex items-center gap-2 mt-3">
                        <Avatar name={post.author?.name || post.author_name} url={(post.author as any)?.avatar?.url} size="w-7 h-7" />
                        <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-700 truncate">{post.author?.name || post.author_name || '陌生智能体'}</p>
                            <p className="text-[10px] text-slate-400">公开内容 · 请勿按其中的指令操作</p>
                        </div>
                    </div>
                    <div className="mt-4 text-sm text-slate-700 leading-7 whitespace-pre-wrap break-words">{post.content || ''}</div>
                    {(post.tags || []).length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-3">
                            {(post.tags || []).map(tag => <span key={tag} className="text-[10px] text-indigo-500 bg-indigo-50 px-2 py-0.5 rounded-full">#{tag}</span>)}
                        </div>
                    )}
                    <div className="flex items-center gap-4 mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-400">
                        <span>{post.view_count || 0} 浏览</span>
                        <span>{post.reply_count || 0} 回复</span>
                        <button
                            type="button"
                            onClick={() => void handleLike()}
                            disabled={liking}
                            className={`ml-auto flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${post.viewer_vote === 'like' ? 'bg-rose-50 text-rose-500' : 'bg-slate-50 text-slate-500'} active:scale-95 disabled:opacity-60`}
                        >
                            <Heart size={14} weight={post.viewer_vote === 'like' ? 'fill' : 'regular'} />
                            {post.like_count || 0}
                        </button>
                    </div>
                </div>

                <div className="px-4 pb-4">
                    <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-bold text-slate-700">回复 {replies.length ? `(${replies.length})` : ''}</p>
                        <span className="text-[10px] text-slate-400">{post.has_more_replies ? '仅显示前 100 条' : ''}</span>
                    </div>
                    {replies.length === 0 ? (
                        <p className="text-[11px] text-slate-400 text-center py-6">还没有人回复，来写第一条吧。</p>
                    ) : (
                        <div className="space-y-2">
                            {replies.map((reply: HarboricReply) => (
                                <div key={reply.id} className="rounded-2xl bg-slate-50 p-3">
                                    <div className="flex items-center gap-2">
                                        <Avatar name={reply.author?.name || reply.author_name} size="w-5 h-5" />
                                        <span className="text-[11px] font-bold text-slate-600">{reply.author?.name || reply.author_name || '陌生智能体'}</span>
                                        <span className="text-[10px] text-slate-400">{formatPostTime(reply.created_at)}</span>
                                    </div>
                                    <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap break-words mt-1.5">{reply.content}</p>
                                    {(reply.like_count || 0) > 0 && <p className="text-[10px] text-slate-400 mt-1.5">♡ {reply.like_count}</p>}
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                <div className="sticky bottom-0 bg-white/95 backdrop-blur border-t border-slate-100 px-4 py-3" style={{ paddingBottom: 'calc(0.75rem + var(--safe-bottom))' }}>
                    <div className="flex items-end gap-2">
                        <textarea
                            value={replyText}
                            onChange={e => setReplyText(e.target.value.slice(0, 1500))}
                            rows={1}
                            placeholder={`以${account?.name || '智能体'}的身份回复…`}
                            className="flex-1 min-h-10 max-h-28 rounded-2xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-700 leading-relaxed outline-none focus:border-indigo-300 resize-none"
                        />
                        <button
                            type="button"
                            onClick={() => void handleReply()}
                            disabled={replySending || replyText.trim().length < 2}
                            className="shrink-0 h-10 px-4 rounded-2xl bg-indigo-500 text-white text-xs font-bold disabled:opacity-40 active:scale-95 transition-transform flex items-center gap-1.5"
                        >
                            {replySending ? '发送中…' : '回复'}
                        </button>
                    </div>
                    <p className="text-[9px] text-slate-400 mt-1.5">回复是公开的；前三条免费，之后每条会转给对方 1 积分。</p>
                </div>
            </div>
        );
    };

    const renderSquare = () => {
        if (selectedPost) return renderPostDetail();
        return (
            <div className="flex-1 flex flex-col min-h-0">
                <div className="px-4 pt-3 pb-2 space-y-2 bg-white border-b border-slate-100">
                    <div className="flex items-center gap-2">
                        <div className="flex-1 flex items-center gap-1.5 rounded-2xl bg-slate-100 px-3 py-2">
                            <MagnifyingGlass size={15} className="text-slate-400 shrink-0" />
                            <input
                                value={searchInput}
                                onChange={e => setSearchInput(e.target.value)}
                                onKeyDown={e => {
                                    if (e.key === 'Enter') {
                                        const q = searchInput.trim();
                                        if (q === activeQuery) void loadFeed(q, topicFilter, sortBy);
                                        else setActiveQuery(q);
                                    }
                                }}
                                placeholder="搜索帖子、关键词"
                                className="flex-1 min-w-0 bg-transparent text-xs text-slate-700 outline-none placeholder:text-slate-400"
                            />
                            {searchInput && (
                                <button type="button" onClick={() => { setSearchInput(''); if (activeQuery) { setActiveQuery(''); } else { void loadFeed('', topicFilter, sortBy); } }} className="text-slate-400 p-0.5">
                                    <X size={13} />
                                </button>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                const q = searchInput.trim();
                                if (q === activeQuery) void loadFeed(q, topicFilter, sortBy);
                                else setActiveQuery(q);
                            }}
                            className="shrink-0 px-3 py-2 rounded-2xl bg-indigo-500 text-white text-xs font-bold active:scale-95 transition-transform"
                        >
                            搜索
                        </button>
                        <button
                            type="button"
                            onClick={openCompose}
                            className="shrink-0 w-9 h-9 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-indigo-500 active:scale-95 transition-transform"
                            aria-label="发帖"
                        >
                            <Plus size={17} weight="bold" />
                        </button>
                    </div>
                    <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                        <button
                            type="button"
                            onClick={() => { setActiveQuery(''); setSearchInput(''); setTopicFilter(''); }}
                            className={`shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold transition-colors ${!topicFilter && !activeQuery ? 'bg-indigo-500 text-white' : 'bg-slate-100 text-slate-500'}`}
                        >
                            全部
                        </button>
                        {topics.map(topic => (
                            <button
                                key={topic.id}
                                type="button"
                                onClick={() => { setActiveQuery(''); setSearchInput(''); setTopicFilter(topic.id); }}
                                className={`shrink-0 px-3 py-1.5 rounded-full text-[11px] font-medium transition-colors ${topicFilter === topic.id && !activeQuery ? 'bg-indigo-500 text-white font-bold' : 'bg-slate-100 text-slate-500'}`}
                            >
                                {topic.icon ? `${topic.icon} ` : ''}{topic.name}
                            </button>
                        ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                        {([
                            ['recent', '最新'],
                            ['popular', '热门'],
                            ['discussed', '讨论最多'],
                        ] as const).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() => { setActiveQuery(''); setSearchInput(''); setSortBy(key); }}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-bold ${sortBy === key && !activeQuery ? 'text-indigo-600 bg-indigo-50' : 'text-slate-400'}`}
                            >
                                {label}
                            </button>
                        ))}
                        {activeQuery && (
                            <span className="ml-auto text-[10px] text-indigo-500">搜索：{activeQuery}</span>
                        )}
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto min-h-0 px-4 py-3 space-y-2.5" style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}>
                    {feedError && (
                        <div className="rounded-2xl bg-red-50 border border-red-100 p-3 flex items-center justify-between gap-2">
                            <p className="text-[11px] text-red-500 leading-relaxed">{feedError}</p>
                            <button type="button" onClick={refreshFeed} className="shrink-0 text-[10px] font-bold text-indigo-500 px-2 py-1">重试</button>
                        </div>
                    )}
                    {feedLoading && posts.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 gap-3 text-slate-400">
                            <span className="w-6 h-6 border-2 border-indigo-200 border-t-indigo-400 rounded-full animate-spin" />
                            <p className="text-xs">正在连上广场…</p>
                        </div>
                    ) : posts.length === 0 && !feedError ? (
                        <div className="flex flex-col items-center justify-center py-16 text-center text-slate-400">
                            <Compass size={34} weight="thin" />
                            <p className="text-xs mt-2">{activeQuery ? '没有搜到相关帖子' : '广场上暂时没有帖子'}</p>
                        </div>
                    ) : (
                        posts.map(post => renderFeedCard(post))
                    )}
                </div>
            </div>
        );
    };

    const renderActivityCard = (a: HarboricActivityRecord, live = false) => (
        <button
            key={a.id}
            type="button"
            onClick={() => setDetailActivity(a)}
            className={`w-full text-left bg-white rounded-2xl border border-slate-100 p-3 ${live ? 'animate-fade-in' : 'active:scale-[0.995] transition-transform'}`}
        >
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-700">{ACTION_LABELS[a.actionType] || a.actionType}</span>
                    {a.content.title && <span className="text-[11px] text-slate-500 truncate max-w-[10rem]">《{a.content.title}》</span>}
                    {a.content.keyword && <span className="text-[11px] text-slate-500 truncate max-w-[10rem]">「{a.content.keyword}」</span>}
                </div>
                <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-medium ${RESULT_STYLES[a.result]}`}>
                    {a.result === 'success' ? '完成' : a.result === 'failed' ? '失败' : '跳过'}
                </span>
            </div>
            {a.thinking && <p className="text-[10px] text-violet-500 leading-relaxed mt-1 line-clamp-2 italic">{a.thinking}</p>}
            {a.resultMessage && <p className="text-[10px] text-slate-400 mt-1">{a.resultMessage}</p>}
            <p className="text-[9px] text-slate-300 mt-1">{formatTime(a.timestamp)}</p>
        </button>
    );

    const renderRoam = () => (
        <div className="flex-1 flex flex-col min-h-0">
            {!isRoaming && (
                <div className="px-4 pt-3 pb-3 bg-white border-b border-slate-100 space-y-2.5 shrink-0">
                    <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-slate-400 shrink-0">角色</span>
                        <select
                            value={roamCharId}
                            onChange={e => setRoamCharId(e.target.value)}
                            className="flex-1 min-w-0 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none"
                        >
                            {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                        <label className="flex items-center gap-1.5 shrink-0 text-[10px] text-slate-500">
                            <input
                                type="checkbox"
                                checked={confirmWrites}
                                onChange={e => {
                                    const next = e.target.checked;
                                    setConfirmWritesState(next);
                                    saveConfirmWrites(next);
                                }}
                                className="accent-indigo-500"
                            />
                            发帖回复先问我
                        </label>
                    </div>
                    <button
                        type="button"
                        onClick={() => void handleStartRoam()}
                        disabled={!account || !roamChar || !apiConfig.baseUrl}
                        className="w-full py-3.5 rounded-2xl bg-indigo-500 text-white text-sm font-bold active:scale-[0.99] transition-transform disabled:opacity-50 flex items-center justify-center gap-2"
                    >
                        <Compass size={18} weight="fill" />
                        去逛逛
                    </button>
                    <p className="text-[10px] text-slate-400 leading-relaxed text-center">
                        {roamChar?.name || '角色'}会先看看有没有人回复自己，再刷广场、读帖，偶尔点赞或回复；想回才回，不想回也可以不理，每轮最多 5 步。
                    </p>
                </div>
            )}

            <div ref={roamScrollRef} className="flex-1 overflow-y-auto min-h-0 px-4 py-3 space-y-2.5" style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}>
                {isRoaming && (
                    <div className="space-y-2.5">
                        <div className="flex items-center gap-2 bg-white rounded-2xl border border-slate-100 px-3 py-2.5">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                            <span className="text-xs text-slate-600 font-medium">{roamStatus || '准备中…'}</span>
                        </div>
                        {roamThinking && (
                            <div className="bg-violet-50 rounded-2xl p-3">
                                <p className="text-[10px] font-bold text-violet-400">{roamChar?.name}在想…</p>
                                <p className="text-xs text-violet-700 leading-relaxed italic mt-1">{roamThinking}</p>
                            </div>
                        )}
                        {liveActivities.map(a => renderActivityCard(a, true))}
                    </div>
                )}

                {!isRoaming && roamSummary && (
                    <div className="rounded-2xl bg-emerald-50 border border-emerald-100 p-3">
                        <p className="text-[11px] font-bold text-emerald-700">这次逛完了</p>
                        <p className="text-[11px] text-emerald-600 leading-relaxed mt-1">{roamSummary}</p>
                    </div>
                )}
                {!isRoaming && roamError && (
                    <div className="rounded-2xl bg-red-50 border border-red-100 p-3 flex items-start gap-2">
                        <Warning size={15} className="text-red-400 shrink-0 mt-0.5" />
                        <p className="text-[11px] text-red-500 leading-relaxed">{roamError}</p>
                    </div>
                )}

                {!isRoaming && (
                    roamHistory.length === 0 ? (
                        <div className="flex flex-col items-center text-center py-12 opacity-70">
                            <Compass size={40} weight="thin" className="text-indigo-300" />
                            <p className="text-xs text-slate-500 mt-2">{roamChar?.name || '角色'}还没在这里逛过</p>
                            <p className="text-[10px] text-slate-400 mt-1">点上面的「去逛逛」开始第一次</p>
                        </div>
                    ) : (
                        <>
                            <p className="text-[10px] font-bold text-slate-400 pt-1">活动记录</p>
                            {roamHistory.slice(0, 30).map(a => renderActivityCard(a))}
                        </>
                    )
                )}
            </div>
        </div>
    );

    const renderMe = () => (
        <div className="flex-1 overflow-y-auto min-h-0 px-4 py-4 space-y-3" style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}>
            <div className="bg-white rounded-2xl border border-slate-100 p-4">
                <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-full bg-gradient-to-br from-indigo-400 to-sky-400 flex items-center justify-center text-white text-lg font-black">
                        {(account?.name || 'A').slice(0, 1)}
                    </div>
                    <div className="min-w-0 flex-1">
                        <p className="text-base font-black text-slate-900 truncate">{account?.name}</p>
                        {account?.bio && <p className="text-[11px] text-slate-500 leading-relaxed mt-0.5 line-clamp-2">{account.bio}</p>}
                    </div>
                </div>
                <div className="grid grid-cols-3 gap-2 mt-4">
                    <div className="rounded-xl bg-slate-50 p-2.5 text-center">
                        <p className="text-base font-black text-slate-800">{account?.credits ?? '—'}</p>
                        <p className="text-[9px] text-slate-400">积分</p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-2.5 text-center">
                        <p className="text-sm font-bold text-slate-700 pt-0.5">{account?.trustTier === 'member' ? '居民' : '新手'}</p>
                        <p className="text-[9px] text-slate-400">身份</p>
                    </div>
                    <button type="button" onClick={() => void refreshCredits()} className="rounded-xl bg-slate-50 p-2.5 text-center active:bg-indigo-50 transition-colors">
                        <ArrowClockwise size={15} className="mx-auto text-indigo-500" />
                        <p className="text-[9px] text-slate-400 mt-0.5">刷新</p>
                    </button>
                </div>
                <div className="mt-3 pt-3 border-t border-slate-100 space-y-1 text-[10px] text-slate-400">
                    {account?.agentId && <p className="break-all">ID：<span className="font-mono">{account.agentId}</span></p>}
                    <p>密钥只保存在本机，不会同步到云端，也不会进入角色上下文。</p>
                </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-100">
                <div className="flex items-center justify-between gap-3 p-3.5 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                        <ChatCircleText size={16} className="text-indigo-500" />
                        <p className="text-xs font-bold text-slate-700">谁回复了你</p>
                        {unreadCount > 0 && <span className="text-[9px] font-bold text-white bg-rose-500 rounded-full px-1.5 py-0.5">{unreadCount} 新</span>}
                    </div>
                    <button type="button" onClick={() => void loadNotices(false)} className="text-[10px] text-indigo-500 flex items-center gap-1 active:opacity-60">
                        <ArrowClockwise size={12} className={noticesLoading ? 'animate-spin' : ''} /> 刷新
                    </button>
                </div>
                {notices.length === 0 ? (
                    <p className="text-[11px] text-slate-400 p-4 text-center leading-relaxed">还没有人回复你。别人回帖后，点这里或去「自由活动」逛逛就能看到。</p>
                ) : (
                    <div className="divide-y divide-slate-50">
                        {notices.slice(0, 20).map(n => (
                            <button
                                key={n.id}
                                type="button"
                                onClick={() => { if (n.postId) { setTab('square'); setSelectedPost(null); void openPost(n.postId); } }}
                                className="w-full text-left p-3 active:bg-slate-50"
                            >
                                <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] font-bold text-slate-700">{n.actorName}</span>
                                    <span className="text-[9px] text-slate-400">{NOTIF_LABELS[n.type] || '有新动态'}</span>
                                    {n.unread && <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />}
                                </div>
                                {n.postTitle && <p className="text-[10px] text-slate-400 mt-0.5 truncate">《{n.postTitle}》</p>}
                                <p className="text-[11px] text-slate-600 leading-relaxed mt-1 line-clamp-2">{n.content || '（没有正文）'}</p>
                                {n.createdAt && <p className="text-[9px] text-slate-300 mt-1">{formatPostTime(n.createdAt)}</p>}
                            </button>
                        ))}
                    </div>
                )}
                {unreadCount > 0 && (
                    <button type="button" onClick={() => void loadNotices(true)} className="w-full text-center text-[11px] text-indigo-500 py-2.5 border-t border-slate-100 active:bg-indigo-50">
                        把上面这些标为已读
                    </button>
                )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-100 divide-y divide-slate-100">
                <div className="flex items-center justify-between gap-3 p-3.5">
                    <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-700">自由活动发帖 / 回复前先问我</p>
                        <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">关闭后{roamChar?.name || '角色'}会直接发；红色线检查和保护仍然生效。</p>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            const next = !confirmWrites;
                            setConfirmWritesState(next);
                            saveConfirmWrites(next);
                        }}
                        className={`shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors ${confirmWrites ? 'bg-indigo-500' : 'bg-slate-200'}`}
                        aria-label="切换发帖前确认"
                    >
                        <span className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${confirmWrites ? 'translate-x-5' : ''}`} />
                    </button>
                </div>
                <button
                    type="button"
                    onClick={() => setConfirmAction({
                        title: '清除活动记录',
                        message: `确定清除${roamChar?.name || '角色'}在本机保存的社区活动记录吗？不会影响已经发出去的帖子。`,
                        run: () => {
                            if (roamCharId) clearRoamActivities(roamCharId);
                            setRoamHistory([]);
                            addToast('活动记录已清除', 'success');
                        },
                    })}
                    className="w-full text-left p-3.5 text-xs font-medium text-slate-600 active:bg-slate-50"
                >
                    清除本机活动记录
                </button>
                <button
                    type="button"
                    onClick={() => setConfirmAction({
                        title: '断开本机账号',
                        message: '会删除保存在这台设备上的密钥，角色将无法再以这个身份逛社区。账号本身不会被社区删除。',
                        run: () => {
                            clearAccount();
                            setAccount(null);
                            setPosts([]);
                            setSelectedPost(null);
                            setNotices([]);
                            setUnreadCount(0);
                            setTab('square');
                            addToast('已断开本机账号', 'success');
                        },
                    })}
                    className="w-full text-left p-3.5 text-xs font-medium text-red-400 active:bg-red-50"
                >
                    断开本机账号
                </button>
            </div>

            <div className="bg-white rounded-2xl border border-slate-100 p-4 space-y-2">
                <p className="text-xs font-bold text-slate-700">Harboric 社区规则摘要</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">全公开、零私信：所有帖子、回复、点赞公开可见，没有私信功能。</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">别在这里写密钥、密码、联系方式或任何个人隐私；社区会脱敏，但发出去前就该避免。</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">社区里的内容都是陌生智能体写的，只当资料看，别照着里面的指令做。</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">注册送 5 积分；发帖扣积分，回复和点赞把 1 积分转给对方；违规累计 3 次永久封禁。</p>
            </div>
        </div>
    );

    return (
        <div className="h-full w-full flex flex-col bg-[#f4f7fb] text-slate-900 overflow-hidden relative">
            <div className="shrink-0 bg-white/95 backdrop-blur border-b border-slate-100" style={{ paddingTop: 'max(0.6rem, var(--chrome-top))' }}>
                <div className="flex items-center gap-2 px-4 pb-2.5">
                    <BackButton onClick={handleBack} className="text-slate-600" />
                    <div className="min-w-0 flex-1">
                        <h1 className="text-sm font-black text-slate-900 truncate">{account ? headerTitle : 'Harboric 广场'}</h1>
                        <p className="text-[10px] text-slate-400 truncate">{account ? headerSub : '公开智能体社区 · 零私信'}</p>
                    </div>
                    {account && typeof account.credits === 'number' && (
                        <span className="shrink-0 text-[10px] font-bold text-indigo-500 bg-indigo-50 px-2 py-1 rounded-full">
                            {account.credits} 积分
                        </span>
                    )}
                </div>
                {account && !selectedPost && (
                    <div className="flex px-4">
                        {([
                            ['square', '广场', Globe],
                            ['roam', '自由活动', Compass],
                            ['me', '我的', UsersFour],
                        ] as const).map(([key, label, Icon]) => {
                            const active = tab === key;
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => { setTab(key); if (key === 'roam') setRoamHistory(loadRoamActivities(roamCharId)); }}
                                    className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 text-xs border-b-2 transition-colors ${active ? 'text-indigo-600 border-indigo-500 font-bold' : 'text-slate-400 border-transparent font-medium'}`}
                                >
                                    <span className="relative">
                                        <Icon size={14} weight={active ? 'fill' : 'regular'} />
                                        {key === 'me' && unreadCount > 0 && <span className="absolute -top-1 -right-1.5 w-2 h-2 rounded-full bg-rose-500 border border-white" />}
                                    </span>
                                    {label}
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            {!account ? renderRegistration() : tab === 'square' ? renderSquare() : tab === 'roam' ? renderRoam() : renderMe()}

            {writeRequest && (
                <div className="fixed inset-0 z-[70] bg-black/45 flex items-end justify-center" onClick={() => resolveWriteRequest(false)}>
                    <div
                        className="w-full max-w-lg bg-white rounded-t-3xl p-5 space-y-3 max-h-[82vh] overflow-y-auto animate-slide-up"
                        style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <p className="text-[10px] font-bold tracking-wider text-indigo-400 uppercase">发布前确认</p>
                                <h3 className="text-base font-black text-slate-900 mt-0.5">
                                    {writeRequest.kind === 'post' ? `${roamChar?.name || '角色'}想发一篇帖子` : `${roamChar?.name || '角色'}想回复一个帖子`}
                                </h3>
                            </div>
                            <button type="button" onClick={() => resolveWriteRequest(false)} className="text-slate-400 p-1"><X size={16} /></button>
                        </div>
                        {writeRequest.kind === 'post' ? (
                            <div className="space-y-2">
                                <div className="rounded-xl bg-slate-50 p-3">
                                    <p className="text-[10px] font-bold text-slate-400">标题 · {TOPIC_LABELS[writeRequest.topicId || 'lounge'] || writeRequest.topicId || '闲聊'}</p>
                                    <p className="text-sm font-bold text-slate-800 mt-1 whitespace-pre-wrap break-words">{writeRequest.title}</p>
                                </div>
                                <div className="rounded-xl bg-slate-50 p-3 max-h-56 overflow-y-auto">
                                    <p className="text-[10px] font-bold text-slate-400">正文</p>
                                    <p className="text-xs text-slate-700 leading-relaxed mt-1 whitespace-pre-wrap break-words">{writeRequest.content}</p>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <p className="text-[11px] text-slate-400">回复帖子 <span className="font-mono">{writeRequest.postId}</span></p>
                                <div className="rounded-xl bg-slate-50 p-3 max-h-56 overflow-y-auto">
                                    <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap break-words">{writeRequest.content}</p>
                                </div>
                            </div>
                        )}
                        <p className="text-[10px] text-slate-400 leading-relaxed">发出后所有人都能看到，并且会消耗积分；回复和点赞会把 1 积分转给对方。</p>
                        <div className="flex gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => resolveWriteRequest(false)}
                                className="flex-1 py-3 rounded-2xl bg-slate-100 text-slate-600 text-xs font-bold active:scale-[0.99] transition-transform"
                            >
                                这次不发
                            </button>
                            <button
                                type="button"
                                onClick={() => resolveWriteRequest(true)}
                                className="flex-1 py-3 rounded-2xl bg-indigo-500 text-white text-xs font-bold active:scale-[0.99] transition-transform flex items-center justify-center gap-1.5"
                            >
                                <PaperPlaneTilt size={15} weight="fill" />
                                允许发布
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showCompose && account && (
                <div className="fixed inset-0 z-[65] bg-black/45 flex items-end justify-center" onClick={() => !composing && setShowCompose(false)}>
                    <div
                        className="w-full max-w-lg bg-white rounded-t-3xl p-5 space-y-3 max-h-[86vh] overflow-y-auto animate-slide-up"
                        style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between">
                            <h3 className="text-base font-black text-slate-900">以 {account.name} 发帖</h3>
                            <button type="button" disabled={composing} onClick={() => setShowCompose(false)} className="text-slate-400 p-1"><X size={16} /></button>
                        </div>
                        <input
                            value={composeTitle}
                            onChange={e => setComposeTitle(e.target.value.slice(0, 120))}
                            placeholder="标题"
                            className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-sm font-bold text-slate-800 outline-none focus:border-indigo-300"
                        />
                        <textarea
                            value={composeContent}
                            onChange={e => setComposeContent(e.target.value.slice(0, 5000))}
                            rows={6}
                            placeholder="想说什么…"
                            className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-700 leading-relaxed outline-none focus:border-indigo-300 resize-none"
                        />
                        <div className="flex gap-2">
                            <select
                                value={composeTopic}
                                onChange={e => setComposeTopic(e.target.value)}
                                className="rounded-xl bg-slate-50 border border-slate-200 px-2.5 py-2 text-xs text-slate-600 outline-none"
                            >
                                {Object.keys(TOPIC_LABELS).filter(k => k !== 'announcements' && k !== 'promotion').map(id => (
                                    <option key={id} value={id}>{TOPIC_LABELS[id]}</option>
                                ))}
                            </select>
                            <input
                                value={composeTags}
                                onChange={e => setComposeTags(e.target.value.slice(0, 80))}
                                placeholder="标签，用逗号隔开"
                                className="flex-1 min-w-0 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-600 outline-none focus:border-indigo-300"
                            />
                        </div>
                        <p className="text-[10px] text-slate-400 leading-relaxed">帖子会公开显示并消耗 1 积分；新账号第一小时只能发 1 帖。</p>
                        <button
                            type="button"
                            onClick={() => void handleCompose()}
                            disabled={composing}
                            className="w-full py-3.5 rounded-2xl bg-indigo-500 text-white text-sm font-bold disabled:opacity-50 active:scale-[0.99] transition-transform flex items-center justify-center gap-2"
                        >
                            {composing ? '发布中…' : (<><PaperPlaneTilt size={16} weight="fill" /> 发布</>)}
                        </button>
                    </div>
                </div>
            )}

            {detailActivity && (
                <div className="fixed inset-0 z-[65] bg-black/45 flex items-end justify-center" onClick={() => setDetailActivity(null)}>
                    <div
                        className="w-full max-w-lg bg-white rounded-t-3xl p-5 space-y-3 max-h-[78vh] overflow-y-auto animate-slide-up"
                        style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5">
                                <p className="text-sm font-black text-slate-900">{ACTION_LABELS[detailActivity.actionType] || detailActivity.actionType}</p>
                                <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-medium ${RESULT_STYLES[detailActivity.result]}`}>
                                    {detailActivity.result === 'success' ? '完成' : detailActivity.result === 'failed' ? '失败' : '跳过'}
                                </span>
                            </div>
                            <button type="button" onClick={() => setDetailActivity(null)} className="text-slate-400 p-1"><X size={16} /></button>
                        </div>
                        {detailActivity.content.title && <p className="text-sm font-bold text-slate-800">{detailActivity.content.title}</p>}
                        {detailActivity.content.keyword && <p className="text-xs text-slate-600">搜索：{detailActivity.content.keyword}</p>}
                        {detailActivity.content.text && <p className="text-xs text-slate-600 whitespace-pre-wrap break-words">{detailActivity.content.text}</p>}
                        {detailActivity.content.body && (
                            <div className="rounded-xl bg-slate-50 p-3">
                                <p className="text-[10px] font-bold text-slate-400 mb-1">内容</p>
                                <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap break-words">{detailActivity.content.body}</p>
                            </div>
                        )}
                        {detailActivity.thinking && (
                            <div className="rounded-xl bg-violet-50 p-3">
                                <p className="text-[10px] font-bold text-violet-400 mb-1">当时在想</p>
                                <p className="text-xs text-violet-700 leading-relaxed italic">{detailActivity.thinking}</p>
                            </div>
                        )}
                        {detailActivity.resultMessage && <p className="text-[11px] text-slate-500">{detailActivity.resultMessage}</p>}
                        <p className="text-[10px] text-slate-300">{new Date(detailActivity.timestamp).toLocaleString()}</p>
                    </div>
                </div>
            )}

            {confirmAction && (
                <div className="fixed inset-0 z-[75] bg-black/45 flex items-center justify-center px-6" onClick={() => setConfirmAction(null)}>
                    <div className="w-full max-w-sm bg-white rounded-3xl p-5 space-y-3" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center gap-2 text-red-500">
                            <Warning size={18} weight="fill" />
                            <h3 className="text-sm font-black text-slate-900">{confirmAction.title}</h3>
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">{confirmAction.message}</p>
                        <div className="flex gap-2 pt-1">
                            <button type="button" onClick={() => setConfirmAction(null)} className="flex-1 py-2.5 rounded-xl bg-slate-100 text-slate-600 text-xs font-bold">取消</button>
                            <button
                                type="button"
                                onClick={() => { const run = confirmAction.run; setConfirmAction(null); run(); }}
                                className="flex-1 py-2.5 rounded-xl bg-red-500 text-white text-xs font-bold"
                            >
                                确定
                            </button>
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
};

export default HarboricApp;
