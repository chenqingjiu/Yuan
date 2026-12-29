import { stripBackupImages } from './backupExport';

/** These records live in assets for historical reasons, but contain user history/settings. */
export const isActivityTextAsset = (id: string): boolean =>
    ['desktop_pet_v1', 'desktop_pet_api', 'home_visits_v1'].includes(id)
    || id.startsWith('home_secrets_v1_')
    || id==='vector_closet_groups_v1' || id.startsWith('vector_closet_v1_');

export type ActivityTextAsset = { id: string; data: string };

/** Closet photos reference an immutable saved item and an edited part inside it. */
export function closetPictureOwner(id: string): string | undefined {
    const match = /^vector_closet_image_v1_([\da-f-]{36})_/.exec(id);
    return match ? 'vector_closet_v1_' + match[1] : undefined;
}
// Keep memories and completed letters. Restoring a backup does not authorize API calls.
export function withoutPetObservation<T extends {id:string;data:unknown}>(row:T):T {
    if(row.id!=='desktop_pet_v1' || typeof row.data!=='string')return row;
    let state;
    try {state=JSON.parse(row.data);} catch {return row;} // preserve unreadable archives for recovery
    if(!state || typeof state!=='object')return row;
    let changed=Object.hasOwn(state,'observation') || Object.hasOwn(state,'observationRef');
    delete state.observationRef;
    delete state.observation;
    for(const p of Object.values(state.pets||{}) as {outing?:{writeNote?:boolean|'character'}}[]){
        if(p?.outing?.writeNote){delete p.outing.writeNote;changed=true;}
    }
    if(Array.isArray(state.cards))for(const card of state.cards){
        if(card?.pendingNote){delete card.pendingNote;changed=true;}
    }
    if(!changed)return row;
    return {...row,data:JSON.stringify(state)};
}
export function exportActivityTextAsset(item: { id: string; data: unknown }): ActivityTextAsset | undefined {
    // 字体库（font_library_*）是媒体：跟整合备份和媒体包走，不进纯文字备份，见 docs/font-library.md。
    if (!isActivityTextAsset(item.id)) return undefined;
    if (typeof item.data !== 'string') throw new Error('活动文字存档格式不正确，请保留原存档');
    const payload=JSON.parse(withoutPetObservation({id:item.id,data:item.data}).data);
    return { id: item.id, data: JSON.stringify(stripBackupImages(payload)) };
}
