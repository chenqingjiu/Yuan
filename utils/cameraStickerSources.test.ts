import { expect, it } from 'vitest';
import type { CharacterProfile } from '../types';
import { cameraStickerSources } from './cameraStickerSources';

it('keeps each studio slot without treating room chibi as a portrait sprite', () => {
    const char = { vrState: { chibi: { img: 'vr', flip: true } }, sprites: { chibi: 'blobref:room', normal: 'base', custom: 'custom' },
        chibiStudio: { like520: { img: 'draft' } }, specialMomentRecords: { like520_2026: { customData: { charChibi: { dataUrl: 'saved' } } } } } as unknown as CharacterProfile;
    const sources = cameraStickerSources(char);
    expect(sources.map(s => s.image)).toEqual(['vr', 'blobref:room', 'saved', 'base', 'custom']);
    expect(sources[0].flip).toBe(true);
});
it('uses the uncompleted 520 studio image and does not invent missing slots from avatars', () => {
    expect(cameraStickerSources({ avatar: 'avatar', chibiStudio: { like520: { img: 'draft' } } } as CharacterProfile).map(s => s.image)).toEqual(['draft']);
    expect(cameraStickerSources()).toEqual([]);
});
