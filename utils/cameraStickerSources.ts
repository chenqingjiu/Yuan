import type { CharacterProfile } from '../types';

export type CameraStickerGroup = '彼方' | '手办柜';
export interface CameraStickerSource { id: string; group: CameraStickerGroup; name: string; image: string; flip?: boolean }

export function cameraStickerSources(char?: CharacterProfile): CameraStickerSource[] {
    if (!char) return [];
    const result: CameraStickerSource[] = [];
    const add = (id: string, group: CameraStickerGroup, name: string, image?: string, flip = false) => {
        if (image?.trim()) result.push({ id, group, name, image, flip });
    };
    add('vr', '彼方', '彼方 Chibi', char.vrState?.chibi?.img, char.vrState?.chibi?.flip);
    add('room', '手办柜', '小小窝', char.sprites?.chibi);
    const record = char.specialMomentRecords?.like520_2026?.customData?.charChibi as { dataUrl?: string } | undefined;
    add('520', '手办柜', '520 大头贴', record?.dataUrl || char.chibiStudio?.like520?.img);
    return result;
}
