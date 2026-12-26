import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
// Both the visible marked A/V fixture and the silent unpacked-component check
// must exercise the same codec and HDR10 signalling.
export function videoEncoder(hdr) {
  return hdr ? ['-c:v','libx265','-pix_fmt','yuv420p10le','-tag:v','hvc1','-color_primaries','bt2020',
    '-color_trc','smpte2084','-colorspace','bt2020nc','-x265-params',
    'log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:hdr10=1:repeat-headers=1:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400'] :
    ['-c:v','libx264'];
}

export function markedClip(clip,scenario,seconds) {
  const hdr=scenario==='hdr';
  // Gray code: adjacent frames differ in one bit, even when the compositor blends frames.
  const markers = ['drawbox=128:132:384:48:black:t=fill','drawbox=128:132:32:48:white:t=fill',
    ...Array.from({length:10},(_,i)=>`drawbox=${160+32*i}:132:32:48:white:t=fill:enable='bitand(n+floor(n/2)-2*bitand(n,floor(n/2)),${1<<(9-i)})'`),
    'drawbox=128:180:384:48:white:t=fill','drawbox=128:180:32:48:black:t=fill',
    ...Array.from({length:10},(_,i)=>`drawbox=${160+32*i}:180:32:48:black:t=fill:enable='bitand(n+floor(n/2)-2*bitand(n,floor(n/2)),${1<<(9-i)})'`)];
  // PQ code 192/255 is about 1,010 nits; full code white would be ~10,000,
  // outside the mastering range. Preserve a black reference in the inverse row.
  if (hdr) for (const [i,filter] of markers.entries()) markers[i]=filter.replace(':white:',':0xC0C0C0:');
  // Leave the central frame markers intact and reserve a dark band for caption checks.
  if (scenario==='tracks') markers.push('drawbox=0:230:640:130:black:t=fill');
  if (scenario==='freeze') markers.push('freezeframes=first=120:last=149:replace=119');
  const filter = scenario==='freeze'
    ? ['-filter_complex', '[0:v]'+markers.slice(0,-1).join(',')+',split[a][b];[a][b]'+markers.at(-1)+'[v]','-map','[v]','-map','1:a']
    : ['-vf',markers.join(',')];
  const sound = ["volume=0:enable='lt(mod(t,1),0.1)'"];
  if (scenario==='mute') sound.push("volume=0:enable='between(t,5,6)'");
  if (scenario==='late') sound.push('adelay=220:all=1');
  if (!existsSync(clip)) execFileSync('ffmpeg', ['-v','error','-nostdin','-f','lavfi','-i',
    'testsrc2=s=640x360:r=30:d='+seconds,'-f','lavfi','-i','sine=frequency=997:duration='+seconds+':sample_rate=48000',
    ...filter,'-af',sound.join(','),
    ...videoEncoder(hdr),'-preset','veryfast','-g','30','-c:a','aac','-movflags','+faststart',clip]);
}
