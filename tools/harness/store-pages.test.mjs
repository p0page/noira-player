import {gate} from './policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyStorePages} from './store-pages.mjs';

test('published listing pages need anonymous access and exact bilingual content',()=>{
  const get=url=>url.startsWith('https://raw.githubusercontent.com/')
    ? readFileSync('docs/store/'+url.split('/').at(-1),'utf8') : 'Noira English 简体中文';
  const report={...verifyStorePages('.',get),case:'store-pages',run:'r',build:'b',evidence:true};
  const verdict=()=>gate({cases:[report.case]},[report],'b','r').status;
  assert.equal(verdict(),'pass');
  delete report.pages.support;
  assert.equal(verdict(),'unverified');
  assert.throws(()=>verifyStorePages('.',url=>url.includes('raw.')?get(url):'Sign in'));
  assert.throws(()=>verifyStorePages('.',url=>url.includes('privacy.md')?get(url)+' old':get(url)));
  assert.throws(()=>verifyStorePages('.',url=>url.includes('support.md')?'':get(url)));
});
