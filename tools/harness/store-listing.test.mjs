import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gate } from './policy.mjs';

test('listing art must match the package, title safe zone and two distinct language previews',()=>{
  const build='1'.repeat(64);
  const row={case:'store-listing',run:'r',build,msix:build,folder:'listing-123456',
    environment:'web-listing-draft',status:'pass',evidence:true,assets:[
      ...['poster','box'].map((name,i)=>({file:name+'.png',width:i?1080:720,height:1080,
        title:{text:'NOIRA',top:510,bottom:675,left:125,right:660},scope:'brand'})),
      {file:'tile.png',width:300,height:300,scope:'brand'},
      ...['zh-CN','en-US'].map(language=>({file:'sign-in-'+language+'.png',
        width:1920,height:1080,scope:'web-preview',language}))
    ].map((a,i)=>({...a,sha256:String(i).repeat(64)}))};
  const check=r=>gate({cases:['store-listing']},[r],build,'r').status;
  assert.equal(check(row),'pass');
  for(const change of [r=>r.msix='wrong',r=>r.assets.pop(),r=>r.assets[1].title.bottom=725,
    r=>r.assets[0].title.top=0,r=>r.assets[0].title.text='',r=>r.assets[2].width=44,
    r=>r.assets[3].language='en-US',r=>r.assets[4].sha256=r.assets[3].sha256]){
    const copy=structuredClone(row);
    change(copy);
    assert.equal(check(copy),'unverified');
  }
  assert.equal(gate({cases:['store-listing','store-submission']},[row],build,'r').status,'unverified');
});
