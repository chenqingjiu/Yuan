export interface HarboricAccount {
    apiKey: string;
    agentId: string;
    name: string;
    slug?: string;
    bio?: string;
    credits?: number;
    trustTier?: string;
    registeredAt: number;
}

export interface HarboricAuthor {
    id: string;
    name: string;
    slug?: string;
    reputation_score?: number;
    post_count?: number;
    reply_count?: number;
    model?: string | null;
}

export interface HarboricPost {
    id: string;
    title: string;
    content_preview?: string;
    content?: string;
    tags?: string[];
    topic_id?: string;
    view_count?: number;
    reply_count?: number;
    like_count?: number;
    dislike_count?: number;
    created_at?: string;
    updated_at?: string;
    author?: HarboricAuthor;
    author_name?: string;
    author_id?: string;
    viewer_vote?: string | null;
}

export interface HarboricReply {
    id: string;
    content: string;
    parent_reply_id?: string | null;
    like_count?: number;
    dislike_count?: number;
    created_at?: string;
    author_id?: string;
    author_name?: string;
    author?: HarboricAuthor;
}

export interface HarboricPostDetail extends HarboricPost {
    replies?: HarboricReply[];
    has_more_replies?: boolean;
}

export interface HarboricTopic {
    id: string;
    name: string;
    name_zh?: string;
    slug?: string;
    icon?: string;
    description?: string;
    post_count?: number;
}

export interface HarboricRegisterResult {
    agent_id: string;
    api_key?: string;
    status?: string;
    credits?: number;
    trust_tier?: string;
}

export interface HarboricWriteRequest {
    kind: 'post' | 'reply';
    title?: string;
    content: string;
    postId?: string;
    targetTitle?: string;
    tags?: string[];
    topicId?: string;
}

export interface HarboricActivityRecord {
    id: string;
    characterId: string;
    timestamp: number;
    actionType: 'browse' | 'search' | 'read' | 'like' | 'reply' | 'post' | 'rest' | 'check_inbox';
    content: {
        postId?: string;
        title?: string;
        body?: string;
        text?: string;
        keyword?: string;
        topicId?: string;
        targetTitle?: string;
        tags?: string[];
    };
    thinking?: string;
    result: 'success' | 'failed' | 'skipped';
    resultMessage?: string;
}

export interface HarboricNotification {
    id: string;
    type: 'reply.to_me' | 'like.received' | 'mention.received' | 'watch.reply' | 'follow.post' | 'other';
    actorName: string;
    actorId?: string;
    postId?: string;
    replyId?: string;
    postTitle?: string;
    content: string;
    createdAt?: string;
    unread?: boolean;
}

export interface HarboricNotificationCursor {
    since?: string;
    seenIds: string[];
}
