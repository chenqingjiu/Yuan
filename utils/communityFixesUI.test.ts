// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import BankAnalytics from '../components/bank/BankAnalytics';
import {DB} from './db';
import {shareOrDownloadFile} from './shareExport';
import type {BankTransaction} from '../types';

vi.mock('./shareExport',()=>({shareOrDownloadFile:vi.fn(async()=> 'downloaded')}));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
let host:HTMLDivElement, root:Root;
beforeEach(()=>{host=document.createElement('div');document.body.append(host);root=createRoot(host);vi.clearAllMocks();});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.restoreAllMocks();});
const click=async(text:string)=>{
 const button=[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()===text);
 expect(button,text).toBeTruthy();await act(async()=>button!.click());
};
const change=async(element:HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement,value:string)=>{
 const prototype=element instanceof HTMLSelectElement?HTMLSelectElement.prototype:element instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
 await act(async()=>{Object.getOwnPropertyDescriptor(prototype,'value')!.set!.call(element,value);element.dispatchEvent(new Event(element instanceof HTMLSelectElement?'change':'input',{bubbles:true}));});
};

it('ledger all-history and month views separate income and export their actual scopes',async()=>{
 const txs:BankTransaction[]=[{id:'old',amount:12.35,note:'去年午餐',category:'food',dateStr:'2025-01-02',timestamp:1},{id:'new',amount:3000,type:'income',note:'稿费',category:'general',dateStr:'2026-10-27',timestamp:2}];
 vi.spyOn(DB,'getAllTransactions').mockResolvedValue(txs);
 await act(async()=>root.render(React.createElement(BankAnalytics,{transactions:txs,goals:[],currency:'¥',onDeleteTx:()=>{}})));
 await click('📒全部'); expect(host.textContent).toContain('收入 ¥3000 · 结余 ¥2987.65');
 await click('📅按月');await change(host.querySelector('input[type="month"]')!,'2025-01');
 expect(host.textContent).toContain('去年午餐');expect(host.textContent).not.toContain('稿费');
 await click('导出当前范围 CSV');
 expect(vi.mocked(shareOrDownloadFile).mock.calls.at(-1)![0].content).not.toContain('稿费');
 await click('导出全部 CSV');
 expect(vi.mocked(shareOrDownloadFile).mock.calls.at(-1)![0].content).toContain('稿费');
});
