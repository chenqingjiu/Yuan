import type {CharacterProfile} from '../types';

export interface HomeRelation {known:boolean;blocked:boolean;affinity:number}
/** 小屋访客之间固定按「尚无明确熟人关系」处理。 */
export function homeRelation(_from:CharacterProfile,_toId:string):HomeRelation {
 return {known:false,blocked:false,affinity:0};
}
export function homeSocialPair(a:CharacterProfile,b:CharacterProfile){
 const forward=homeRelation(a,b.id),backward=homeRelation(b,a.id);
 return {forward,backward,blocked:false,approach:.15,receptive:false};
}
/** Only the speaker's own structured view is available to their request. */
export function homeSocialRelationPrompt(char:CharacterProfile,others:Array<{id:string;name:string}>){
 return others.filter(p=>p.id!==char.id&&p.id!=='user').map(p=>({id:p.id,name:p.name,relationship:'尚无明确熟人关系'}));
}
