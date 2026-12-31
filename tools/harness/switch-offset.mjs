// Exercise the production switch and demux paths after the full offset
// ramp. Reusing shifted video PTS as the new audio clock skips content.
import {playbackDrops} from './drop-counts.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=process.argv[2];
const helper=join(root,'native-helper','NativePlaybackGraphHeadlessSmokeTests.exe');
const media=pathToFileURL(join(root,'samples','native-headless-av-smoke.mp4')).href;
const trials=[];
for(const scenario of ['audio-switch','subtitle-switch','paused-audio-switch']){
  for(const cached of [true,false]){
    for(const delayMs of [0,250,-250]){
      const id=[scenario,cached,delayMs].join('/');
      const r=spawnSync(helper,['--stream-url',media,'--duration-seconds','4','--scenario',scenario,
        '--audio-delay-ms',String(delayMs),...(cached?[]:['--disable-switch-packet-cache'])],
        {windowsHide:true,encoding:'utf8',timeout:14000});
      assert.equal(r.status,0,id);
      const fields=Object.fromEntries(r.stdout.trim().split(/\s+/).map(s=>s.split('=')));
      const snapshots=r.stderr.trim().split(/\r?\n/).filter(line=>/^switch(Offset|Tail) /.test(line));
      assert.equal(snapshots.length,2,id);
      const [before,after]=snapshots.map((line,i)=>{
        const [name,...tokens]=line.split(' ');
        assert.equal(name,i?'switchTail':'switchOffset',id);
        assert.equal(tokens.length,3,id);
        const [delay,audio,video]=tokens.map(Number);
        assert.ok([delay,audio,video].every(Number.isSafeInteger)&&audio>0&&video>0,id);
        assert.equal(delay,delayMs*10000,id);
        const residualMs=(audio-video+delay)/10000;
        assert.ok(Math.abs(residualMs)<75,id+' offset');
        return {audio,video,residualMs};
      });
      if(scenario==='paused-audio-switch'){
        assert.equal(fields.stayedPaused,'1',id);
        assert.equal(fields.changed,'1',id);
        assert.equal(fields.resumed,'1',id);
        assert.equal(+fields.cacheHit,Number(cached),id);
        const advanceMs=Number(fields.firstAudioDeltaTicks)/10000;
        assert.ok(advanceMs>=0&&advanceMs<150,id+' repeated switch jump');
        const drops=Number(fields.dropped);
        assert.equal(drops,0,id+' drops');
        assert.ok(after.audio>before.audio&&after.video>before.video,id+' progress');
        trials.push({scenario,cached,delayMs,advanceMs,drops,residualMs:after.residualMs});
        continue;
      }
      assert.ok(after.audio-before.audio>=7_000_000&&after.video-before.video>=7_000_000,id+' progress');
      const audio=scenario==='audio-switch';
      const prefix=audio?'audioSwitch':'subtitleSwitch1';
      assert.equal(fields[prefix+'Status'],'completed',id);
      assert.equal(+fields[prefix+'PacketCacheHit'],Number(cached),id);
      const drops=playbackDrops(fields);
      assert.equal(drops,0,id+' drops');
      const recoveryMs=+fields[prefix+'RecoveryDurationMs'];
      assert.ok(recoveryMs>0&&recoveryMs<=2000,id+' recovery');
      const first=+fields[prefix+(audio?'PositionBeforeTicks':'PositionBeforeResumeTicks')];
      const next=+fields[prefix+(audio?'PositionAfterTicks':'PositionAfterResumeTicks')];
      const advanceMs=(next-first)/10000;
      assert.ok(advanceMs>0&&advanceMs<=recoveryMs+100,id+' unaccounted jump');
      if(!audio){
        assert.equal(fields.subtitleSwitch1PausedPositionAfterTicks,fields.subtitleSwitch1PausedPositionBeforeTicks,id);
        const paused=Number(/^switchPaused (\d+)\r?$/m.exec(r.stderr)?.[1]);
        const drawn=Number(/^switchDrawn (\d+)\r?$/m.exec(r.stderr)?.[1]);
        // The landing buffer can begin at a packet boundary. Also check
        // the first progress against the clock before the command.
        assert.ok(paused>0&&drawn>0&&Math.abs(paused-drawn)<=750000,id+' redraw jump');
        assert.ok(next>paused&&next-paused<1500000,id+' resume jump');
      }
      trials.push({scenario,cached,delayMs,advanceMs,drops,recoveryMs,residualMs:after.residualMs});
    }
  }
}
console.log('measure '+JSON.stringify({trials}));
