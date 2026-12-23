import { extractWebpageContent } from '../webpageExtractor';
import { ARTICLE_FULL_TEXT_MAX, ARTICLE_MIN_BODY_CHARS, normalizeArticleText } from './rssClient';

export interface ArticleFullText {
    fullText: string;
    truncated: boolean;
}

export async function fetchArticleFullText(input: { link: string; rssBody?: string }): Promise<ArticleFullText> {
    const fromRss = normalizeArticleText(input.rssBody || '');
    if (fromRss.length >= ARTICLE_MIN_BODY_CHARS) {
        return { fullText: fromRss, truncated: fromRss.length >= ARTICLE_FULL_TEXT_MAX };
    }
    if (!/^https?:\/\//i.test(input.link || '')) return { fullText: '', truncated: false };
    try {
        const page = await extractWebpageContent(input.link);
        const content = String(page.content || '').trim();
        if (content.length >= ARTICLE_MIN_BODY_CHARS || content.length > fromRss.length * 2) {
            const fullText = content.slice(0, ARTICLE_FULL_TEXT_MAX);
            return { fullText, truncated: !!page.truncated || content.length > ARTICLE_FULL_TEXT_MAX };
        }
    } catch {
        return { fullText: '', truncated: false };
    }
    return { fullText: '', truncated: false };
}
