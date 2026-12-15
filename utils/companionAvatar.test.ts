import { describe, expect, it } from 'vitest';
import type { CharacterProfile } from '../types';
import { companionPortraitConfig, resolveCompanionPortrait } from './companionAvatar';

const character = {
  id: 'char-1',
  name: 'Sully',
  avatar: 'avatar.png',
  sprites: { normal: 'base-normal.png', happy: 'base-happy.png', chibi: 'chibi.png' },
  companionAvatar: { version: 1, source: 'upload', imageRef: 'blobref:portrait' },
} as unknown as CharacterProfile;

describe('静态陪伴形象', () => {
  it('导入单图始终使用原始 PNG/GIF 引用', () => {
    expect(resolveCompanionPortrait(character, 'angry')).toBe('blobref:portrait');
    expect(resolveCompanionPortrait(character, 'happy')).toBe('blobref:portrait');
  });

  it('没有可用立绘时不给静态图', () => {
    expect(resolveCompanionPortrait({ ...character, companionAvatar: { version: 1, source: 'model' } } as CharacterProfile)).toBeUndefined();
  });
});

it('keeps uploaded portrait placement and resets legacy framing', () => {
  const legacy = { ...character, spriteConfig: { scale: 1.5, x: 12, y: -20 } };
  expect(companionPortraitConfig(legacy)).toEqual({ scale: 1, x: 0, y: 0 });
  expect(companionPortraitConfig({ ...legacy, companionAvatar: { version: 1, source: 'upload', portraitConfigs: { upload: { scale: .8, x: 5, y: 8 } } } })).toEqual({ scale: .8, x: 5, y: 8 });
});
