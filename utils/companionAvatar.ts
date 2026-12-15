import type { CharacterProfile } from '../types';

export type CompanionAvatarSource = NonNullable<CharacterProfile['companionAvatar']>['source'];

export const companionAvatarSource = (character?: CharacterProfile | null): CompanionAvatarSource => (
  character?.companionAvatar?.source || 'model'
);

export const resolveCompanionPortrait = (
  character: CharacterProfile,
  _emotion?: string,
  _faces?: string[],
  source = character.companionAvatar?.source,
): string | undefined => {
  if (source !== 'upload') return undefined;
  return character.companionAvatar?.imageRef || character.avatar;
};

/** Uploaded images no longer inherit any legacy portrait framing. */
export const companionPortraitConfig = (character?: CharacterProfile | null) => {
  const source = companionAvatarSource(character);
  if (source === 'model') return { scale: 1, x: 0, y: 0 };
  return character?.companionAvatar?.portraitConfigs?.upload || { scale: 1, x: 0, y: 0 };
};
