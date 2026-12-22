import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyStorePages} from './store-pages.mjs';

test('published listing pages need anonymous access and exact bilingual content',()=>{
  const get=url=>url.startsWith('https://raw.githubusercontent.com/')
    ? readFileSync('docs/store/'+url.split('/').at(-1),'utf8') : 'Noira English 简体中文';
  assert.equal(verifyStorePages('.',get).status,'pass');
  assert.throws(()=>verifyStorePages('.',url=>url.includes('raw.')?get(url):'Sign in'));
  assert.throws(()=>verifyStorePages('.',url=>url.includes('privacy.md')?get(url)+' old':get(url)));
  assert.throws(()=>verifyStorePages('.',url=>url.includes('support.md')?'':get(url)));
});
