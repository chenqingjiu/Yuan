import { beforeEach, expect, it, vi } from 'vitest';
import { trackEvent } from './analytics';
import { trackHalloweenFeature } from './octoberAnalytics';
vi.mock('./analytics', () => ({trackEvent:vi.fn()}));
beforeEach(() => vi.clearAllMocks());
it('reports only the fixed feature and entry labels', () => {
    trackHalloweenFeature('change'); trackHalloweenFeature('gift'); trackHalloweenFeature('replay');
    expect(vi.mocked(trackEvent).mock.calls).toEqual([
        ['体验彼方万圣节',{功能:'更换装扮'}],['体验彼方万圣节',{功能:'收到节日赠礼'}],['体验彼方万圣节',{功能:'回看对话'}],
    ]);
});
it('drops private strings, arbitrary IDs, dialogue choices and future unknown actions', () => {
    for (const poison of ['PRIVATE_CHARACTER','sk-secret','https://private.invalid','我不喜欢','withdraw','post-123','future-feature',{},null,undefined,new Error('私人正文')]) {
        trackHalloweenFeature(poison);
    }
    expect(trackEvent).not.toHaveBeenCalled();
});
