import { beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DB, openDB } from './db';
import { exportActivityTextAsset, isActivityTextAsset } from './activityBackup';
import { assembleV2Backup, writeV2Backup } from './backupFormat';
import { collectBlobRefs, readBlobsIndex, restoreAssetFilesInPlace, restoreBlobsFromZip, writeBlobsToZip } from './backupBlobs';
import { deleteBlobRef, getBlobForRef, putImageBlob, restoreBlobRef } from './blobRef';
import { assignHalloweenCostume, finishHalloweenDialogue, giveHalloweenCandy } from './vrWorld/kanataHalloween';
import { assignChristmasCostume, finishChristmasDialogue } from './vrWorld/kanataChristmas';
import { addCatchToState, createFishingMarketState, readFishingMarketState, rollFishingCatch, saveFishingMarketState } from './vrWorld/fishingMarket';
import { ensureDinosaurGarden } from './vrWorld/dinosaurGarden';
import { restoreSARLocalBackup } from './vrWorld/sarBackup';
import { sarCollectionEntries } from './vrWorld/sarCollection';
import { removeSharedBlob } from './sharedBlobPool';
import { assembleV2Backup, exportActivityTextAsset, streamBackupArrayStore, writeV2Backup, writeBlobsToZip } from '../test/fixtures/legacyBackupWriter';
import { collectSARLocalBackup } from '../test/fixtures/legacySarBackup';

async function clearAssets() {
    const db = await openDB();
    await new Promise<void>((resolve,reject) => {
        const tx = db.transaction('assets','readwrite'); tx.objectStore('assets').clear();
        tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error);
    });
}
beforeEach(async () => { await clearAssets(); localStorage.clear(); });

it('restores closet designs from text and attaches media only to the matching saved design', async () => {
    const uuid = '65630c8c-85b1-488a-b644-15c16133e141';
    const item = {id: 'vector_closet_v1_' + uuid, data: JSON.stringify({name:'银灰短裙',figure:{clothes:{bottom:'cloth-28'}}})};
    const image = {id:'vector_closet_image_v1_' + uuid + '_cloth-28:whole',data:'data:image/png;base64,eA=='};
    const missing = {...image,id:image.id.replace('65630c8c','75630c8c')};
    expect(exportActivityTextAsset(image)).toBeUndefined();
    const text = await archive({collaborationBackupMode:'text_only',activityTextAssets:[exportActivityTextAsset(item)]});
    await DB.importFullData(text as any);
    expect(await DB.getAsset(item.id)).toBe(item.data);
    const zip = new JSZip();
    zip.file('assets/texture.png', new Uint8Array([120]));
    const media = await archive({collaborationBackupMode:'media_only',assets:[{...image,data:'assets/texture.png'},missing]}, zip);
    const loaded = await JSZip.loadAsync(await zip.generateAsync({type:'uint8array'}));
    await DB.importFullData(media as any, {
        beforeWrite: root => restoreAssetFilesInPlace(loaded, root, {skipDamaged: read => read()}),
    });
    expect(await DB.getAsset(item.id)).toBe(item.data);
    expect(await DB.getAsset(image.id)).toBe(image.data);
    expect(await DB.getAsset(missing.id)).toBeFalsy();
});

async function archive(data: Record<string, unknown>, zip = new JSZip(), prewrittenStores = {}) {
    const refs = new Set<string>();
    await writeV2Backup(zip, data, {prewrittenStores,onSerialized:s=>collectBlobRefs(s,refs)});
    expect((await writeBlobsToZip(zip,refs,getBlobForRef)).missing).toEqual([]);
    const loaded = await JSZip.loadAsync(await zip.generateAsync({type:'uint8array'}));
    const restored = await assembleV2Backup(loaded,JSON.parse(await loaded.file('manifest.json')!.async('string')));
    // Simulate moving to a device without the original image bytes.
    // Simulate a different device below the reference-protecting public deletion API.
    for (const token of refs) { await removeSharedBlob(token.slice('blobref:'.length)); expect(await getBlobForRef(token)).toBeNull(); }
    await restoreBlobsFromZip(loaded,await readBlobsIndex(loaded),restoreBlobRef);
    return restored;
}

describe('活动文字存档', () => {
    it('空的文字分区只替换自己的记录，不认识的键拒收', async () => {
        await DB.saveAsset('home_visits_v1','old'); await DB.saveAsset('wallpaper','keep');
        await DB.importFullData({activityTextAssets:[]} as any);
        expect(await DB.getAsset('home_visits_v1')).toBeNull(); expect(await DB.getAsset('wallpaper')).toBe('keep');
        await expect(DB.importFullData({activityTextAssets:[{id:'wallpaper',data:'poison'}]} as any)).rejects.toThrow('活动文字');
        expect(await DB.getAsset('wallpaper')).toBe('keep');
        expect(isActivityTextAsset('some_other_asset')).toBe(false);
    });

    it('Settings export uses the tested category filters', () => {
        const source=readFileSync('context/OSContext.tsx','utf8');
        expect(source).toContain("if (mode === 'text_only') return exportActivityTextAsset(item)");
        expect(source).toContain("mode === 'media_only' && typeof id === 'string' && isActivityTextAsset(id)");
        expect(isActivityTextAsset('font_library_sample')).toBe(false);
        expect(exportActivityTextAsset({ id: 'font_library_sample', data: '{}' })).toBeUndefined();
        expect(isActivityTextAsset('home_visits_v1')).toBe(true);
    });
});
