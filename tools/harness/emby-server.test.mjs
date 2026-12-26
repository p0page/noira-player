import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ensureLibraries, lab, seekLab } from './emby-server.mjs';

function catalog() {
  const folders=[];
  const api=async (path,body)=>{
    if (path==='/Library/VirtualFolders') return folders;
    const query=new URL(path,'http://localhost').searchParams;
    const {PathInfos,EnableInternetProviders,EnableRealtimeMonitor}=body.LibraryOptions;
    assert.equal(EnableInternetProviders,false);
    assert.equal(EnableRealtimeMonitor,false);
    folders.push({Name:query.get('Name'), CollectionType:query.get('CollectionType'),
      Locations:PathInfos.map(p=>p.Path)});
  };
  return {folders,api};
}

test('the existing video library survives movie library setup and repeated launches',async()=>{
  const {folders,api}=catalog();
  folders.push({Name:'NoiraLab',CollectionType:'homevideos',Locations:['media']});
  await ensureLibraries(api,'movies','media');
  await ensureLibraries(api,'movies','media');
  assert.deepEqual(folders.map(f=>[f.CollectionType,...f.Locations]),[['homevideos','media'],['movies','movies']]);
  folders[1].Locations.push('another');
  await assert.rejects(ensureLibraries(api,'movies','media'),/unexpected-library/);
});

test('Local seek sessions stay separate and only index their selected movies',async()=>{
  const {folders,api}=catalog();
  const session='seek-'+'a'.repeat(32);
  const root=seekLab(session);
  assert.equal(root,join(lab,'../integration',session));
  for(const invalid of ['../'+session,session+'/..','',session+'1',session.replace('seek','xbox'),null]) assert.throws(()=>seekLab(invalid));
  await ensureLibraries(api,join(root,'movies'));
  assert.deepEqual(folders.map(f=>[f.CollectionType,...f.Locations]),[['movies',join(root,'movies')]]);
});
