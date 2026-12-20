// Both the visible marked A/V fixture and the silent unpacked-component check
// must exercise the same codec and HDR10 signalling.
export function videoEncoder(hdr) {
  return hdr ? ['-c:v','libx265','-pix_fmt','yuv420p10le','-tag:v','hvc1','-color_primaries','bt2020',
    '-color_trc','smpte2084','-colorspace','bt2020nc','-x265-params',
    'log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:hdr10=1:repeat-headers=1:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400'] :
    ['-c:v','libx264'];
}
