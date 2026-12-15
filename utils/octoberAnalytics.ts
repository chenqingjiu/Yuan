import { trackEvent } from './analytics';

/** Only explicit UI actions; never accept names, post IDs, dialogue choices or reward IDs. */
export function trackHalloweenFeature(value: unknown): void {
    let feature: string;
    switch (value) {
        case 'change': feature = '更换装扮'; break;
        case 'remove': feature = '去除装扮'; break;
        case 'candy': feature = '讨到糖果'; break;
        case 'dialogue': feature = '节日对话'; break;
        case 'replay': feature = '回看对话'; break;
        case 'gift': feature = '收到节日赠礼'; break;
        case 'collection': feature = '万圣节收藏'; break;
        default: return;
    }
    trackEvent('体验彼方万圣节', { 功能: feature });
}

