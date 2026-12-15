import { beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { DB, openDB } from './db';
import { exportActivityTextAsset, isActivityTextAsset } from './activityBackup';
import { streamBackupArrayStore } from './backupStoreStreaming';
import { assembleV2Backup, writeV2Backup } from './backupFormat';
import { collectBlobRefs, readBlobsIndex, restoreBlobsFromZip, writeBlobsToZip } from './backupBlobs';
import { getBlobForRef, putImageBlob, restoreBlobRef } from './blobRef';
import { assignHalloweenCostume, finishHalloweenDialogue, giveHalloweenCandy } from './vrWorld/kanataHalloween';
import { addCatchToState, createFishingMarketState, readFishingMarketState, rollFishingCatch, saveFishingMarketState } from './vrWorld/fishingMarket';
import { ensureDinosaurGarden } from './vrWorld/dinosaurGarden';
import { collectSARLocalBackup, restoreSARLocalBackup } from './vrWorld/sarBackup';
import { sarCollectionEntries } from './vrWorld/sarCollection';
import { removeSharedBlob } from './sharedBlobPool';

async function clearAssets() {
    const db = await openDB();
    await new Promise<void>((resolve,reject) => {
        const tx = db.transaction('assets','readwrite'); tx.objectStore('assets').clear();
        tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error);
    });
}
beforeEach(async () => { await clearAssets(); localStorage.clear(); });

async function archive(data: Record<string, unknown>, zip = new JSZip(), prewrittenStores = {}) {
    const refs = new Set<string>();
    await writeV2Backup(zip, data, {prewrittenStores,onSerialized:s=>collectBlobRefs(s,refs)});
    expect((await writeBlobsToZip(zip,refs,getBlobForRef)).missing).toEqual([]);
    const loaded = await JSZip.loadAsync(await zip.generateAsync({type:'uint8array'}));
    const restored = await assembleV2Backup(loaded,JSON.parse(await loaded.file('manifest.json')!.async('string')));
    // Simulate moving to a device without the original image bytes.
    for (const token of refs) { await removeSharedBlob(token.slice('blobref:'.length)); expect(await getBlobForRef(token)).toBeNull(); }
    await restoreBlobsFromZip(loaded,await readBlobsIndex(loaded),restoreBlobRef);
    return restored;
}

describe('Activity text assets and backup categories', () => {
    it('text archive preserves home visits and secrets without local images', async () => {
        const records = [
            {id:'home_visits_v1',data:JSON.stringify({version:1,visits:[{id:'visit',purpose:'来过万圣节'}]})},
            {id:'home_secrets_v1_char',data:JSON.stringify({requests:[],secrets:[{id:'secret',text:'一起做南瓜灯'}]})},
        ];
        for (const row of records) await DB.saveAsset(row.id,row.data);
        await DB.saveAsset('wallpaper','blobref:excluded-image');
        const zip = new JSZip();
        const textStore = await streamBackupArrayStore(zip,'assets','activityTextAssets',{transform:exportActivityTextAsset});
        const restored = await archive({collaborationBackupMode:'text_only'},zip,{activityTextAssets:textStore});
        expect(JSON.stringify(restored)).not.toContain('blobref:');
        expect(restored).not.toHaveProperty('assets');
        await clearAssets();
        await DB.importFullData(restored as any);
        for (const row of records) expect(await DB.getAsset(row.id)).toBe(row.data);
        expect(await DB.getAsset('wallpaper')).toBeNull();
    });

    it('media-only import keeps activity text records and unrelated assets', async () => {
        const pixels = new Uint8Array([137,80,78,71]);
        await putImageBlob(new Blob([pixels],{type:'image/png'}));
        await DB.saveAsset('home_visits_v1','keep-visits');
        await DB.saveAsset('home_secrets_v1_char','keep-secrets');
        await DB.saveAsset('unrelated-setting','keep-setting');
        const restored = await archive({collaborationBackupMode:'media_only',assets:[{id:'media-test',data:'new-image'}]});
        await DB.importFullData(restored as any);
        for(const [key,value] of [['home_visits_v1','keep-visits'],['home_secrets_v1_char','keep-secrets'],['unrelated-setting','keep-setting']]) expect(await DB.getAsset(key)).toBe(value);
        expect(await DB.getAsset('media-test')).toBe('new-image');
    });

    it('empty activity text sections replace only their own records; unknown keys are rejected', async () => {
        await DB.saveAsset('home_visits_v1','old'); await DB.saveAsset('wallpaper','keep');
        await DB.importFullData({activityTextAssets:[]} as any);
        expect(await DB.getAsset('home_visits_v1')).toBeNull(); expect(await DB.getAsset('wallpaper')).toBe('keep');
        await expect(DB.importFullData({activityTextAssets:[{id:'wallpaper',data:'poison'}]} as any)).rejects.toThrow('活动文字');
        expect(await DB.getAsset('wallpaper')).toBe('keep');
        expect(isActivityTextAsset('some_other_asset')).toBe(false);
        expect(isActivityTextAsset('friend_feed_v1')).toBe(false);
        expect(isActivityTextAsset('friend_feed_api')).toBe(false);
    });

    it.each(['text_only','full'])('%s ZIP retains Halloween candy, costume removal, dialogue receipts, fish hats and the dinosaur garden', async mode => {
        const at=new Date(2026,9,29,12).getTime(),user={id:'user',name:'我',kind:'user' as const};
        let state=assignHalloweenCostume(createFishingMarketState(5),'char','initial',at,()=>0);
        state=assignHalloweenCostume(state,'char','remove',at);
        state=giveHalloweenCandy(state,at,()=>0).state;
        state=finishHalloweenDialogue(finishHalloweenDialogue(state,'aiven','我',false,at),'caian','我',false,at,()=>0);
        state=addCatchToState(state,rollFishingCatch(user,{kind:'clear',label:'晴',detail:'',source:'simulated'},()=>0,at));
        state=ensureDinosaurGarden(state,user,at);
        saveFishingMarketState(state);
        const expected=readFishingMarketState();
        const restored=await archive({collaborationBackupMode:mode,sarLocalState:collectSARLocalBackup()});
        localStorage.clear(); restoreSARLocalBackup(restored.sarLocalState as any,{replaceMissing:true});
        const actual=readFishingMarketState();
        expect(actual).toEqual(expected);
        expect(actual.kanataHalloween).toMatchObject({costumes:{char:null},completed:['aiven','caian'],candies:{'pumpkin-caramel':2}});
        expect(actual.inventory.some(c=>c.halloweenHat)).toBe(true);
        expect(Object.values(actual.dinosaurGarden!.toys).some(t=>t.speciesId==='halloween-dinosaur'&&t.paint.body==='#42364f')).toBe(true);
        expect(sarCollectionEntries(actual,'user')).toEqual(sarCollectionEntries(expected,'user'));
        expect(finishHalloweenDialogue(actual,'aiven','我',false,at)).toBe(actual);
        restoreSARLocalBackup(undefined,{replaceMissing:false}); expect(readFishingMarketState()).toEqual(actual);
    });

    it('Settings export uses the tested category filters', () => {
        const source=readFileSync('context/OSContext.tsx','utf8');
        expect(source).toContain("if (mode === 'text_only') return exportActivityTextAsset(item)");
        expect(source).toContain("mode === 'media_only' && typeof id === 'string' && isActivityTextAsset(id)");
        // 字体库是媒体：媒体包要带，纯文字包不带（见 docs/font-library.md）
        expect(isActivityTextAsset('font_library_sample')).toBe(false);
        expect(exportActivityTextAsset({ id: 'font_library_sample', data: '{}' })).toBeUndefined();
        expect(isActivityTextAsset('home_visits_v1')).toBe(true);
        expect(isActivityTextAsset('home_secrets_v1_sample')).toBe(true);
    });
});
