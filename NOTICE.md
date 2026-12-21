# Notices

This file records third-party software notices for Noira and release-time
compliance notes. It is not legal advice.

## Project License

Copyright (c) 2026 p0page and Noira contributors.

Noira is free software. You may redistribute it and modify it under the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version (SPDX-License-Identifier: GPL-3.0-or-later). It comes without any warranty, including merchantability or fitness for a particular purpose. See `LICENSE`.

Before distributing binaries, review dependency and distribution terms and provide corresponding source for the exact build, including build and installation scripts. Previously released MIT versions retain their original license.

Third-party dependencies, tools, SDKs, generated files, and binary components
remain under their own licenses.

## FFmpeg

Noira uses FFmpeg libraries through the NuGet package
`FFmpegInteropX.UWP.FFmpeg` version `8.1.2`.

Package role:

- Provides FFmpeg DLLs, import libraries, headers, and license files for
  Windows 10 UWP apps.
- Used by `src/NoiraPlayer.Native` for demuxing, decoding, audio conversion,
  subtitle decoding, and media metadata extraction.
- The project links to FFmpeg through DLLs such as `avcodec-62.dll`,
  `avformat-62.dll`, `avutil-60.dll`, `swresample-6.dll`, and `swscale-9.dll`.

License information from the package metadata:

- `LGPL-2.1-or-later AND Zlib AND MIT`

License files included by the restored package:

- `licenses/ffmpeg.txt`
- `licenses/bzip2.txt`
- `licenses/dav1d.txt`
- `licenses/iconv.txt`
- `licenses/liblzma.txt`
- `licenses/libxml2.txt`
- `licenses/openssl.txt`
- `licenses/zlib.txt`

References:

- FFmpeg legal page: https://www.ffmpeg.org/legal.html
- FFmpeg source license file: https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md
- NuGet package: https://www.nuget.org/packages/FFmpegInteropX.UWP.FFmpeg/8.1.2
- Upstream revision recorded in the package nuspec:
  https://github.com/FFmpeg/FFmpeg/tree/38b88335f99e76ed89ff3c93f877fdefce736c13
- This is the upstream reference, not a substitute for the exact distribution
  sources, patches and configure flags. The candidate carries the package's
  license texts in Licenses/FFmpeg.

### Windows x64 binary provenance

The seven x64 libraries (avcodec, avdevice, avfilter, avformat, avutil,
swresample and swscale) matched the files under `runtimes/win-x64/native/`
in the restored 8.1.2 package byte for byte. The nupkg SHA-256 is
`EB6C4B87DF76916663D975F3FF78C64B4764C8C9A4AB4089B63470730A24D1F1`.
Noira did not rebuild these binaries. The embedded FFmpeg version string
in avutil is n8.1.2. The following configure string was read from each DLL,
not reconstructed from the current upstream build defaults:

```text
--toolchain=msvc --disable-doc --arch=x86_64 --enable-shared --enable-cross-compile --enable-debug --enable-zlib --enable-bzlib --enable-lzma --enable-libxml2 --enable-iconv --enable-libdav1d --enable-openssl --enable-hwaccels --enable-d3d11va --disable-dxva2 --disable-gpl --disable-version3 --target-os=win32 --pkg-config=/c/Source/FFmpegInteropX/Intermediate/pkg-config.exe --prefix=/c/Source/FFmpegInteropX/Output/FFmpegUWP/x64 --disable-encoders --disable-programs --disable-devices --disable-filter=gfxcapture --extra-cflags=' -MD -DLZMA_API_STATIC -DWINAPI_FAMILY=WINAPI_FAMILY_APP -D_WIN32_WINNT=0x0A00 -wd"4267" -wd"4133" -wd"4334" -wd"4101" ' --extra-cxxflags=' -MD -DLZMA_API_STATIC -DWINAPI_FAMILY=WINAPI_FAMILY_APP -D_WIN32_WINNT=0x0A00 -wd"4267" -wd"4133" -wd"4334" -wd"4101" ' --extra-ldflags=' -APPCONTAINER WindowsApp.lib dxguid.lib'
```

This identifies the build inputs we can verify locally. It does not establish
which patches the distributor applied or provide a corresponding source archive.

Upstream build reference for review (not a binary reproducibility claim):
https://github.com/ffmpeginteropx/FFmpegInteropX/tree/f083465e666b8c70cacd24669b645118e8f0fe46
See Build-FFmpeg.ps1, Build/FFmpegConfig.sh and the Libs submodule revisions.
The Noira repository records the reviewed inputs in tools/harness/ffmpeg-sources.json.
For libiconv the ReleaseWinRT x64 project selects COPYING.LIB, shipped here
as Licenses/FFmpeg/iconv.txt.

## Web UI

See Licenses/Web in the candidate. React, React DOM, scheduler, lodash-es
and Norigin Spatial Navigation (including its core and React packages) use
the MIT license. Lucide React ships its own license and attribution.
Norigin Spatial Navigation: Copyright (c) 2022 NoriginMedia.
https://github.com/NoriginMedia/norigin-spatial-navigation/blob/main/LICENSE

## FFmpeg release review

Before publishing binary builds, verify and preserve FFmpeg compliance:

- Keep FFmpeg dynamically linked through DLLs.
- Do not rename FFmpeg DLLs to obscure their origin.
- Do not replace the package with a GPL or nonfree FFmpeg build unless the
  whole release is reviewed for the resulting license obligations.
- Include third-party notices in the app package, release page, or About /
  acknowledgements screen.
- Provide access to the corresponding FFmpeg source, build configuration, and
  any local FFmpeg changes that match the distributed binaries.
- Do not add EULA terms that prohibit reverse engineering for debugging
  modifications to LGPL-covered libraries.

## Microsoft Components

The project uses Microsoft platform SDKs and NuGet packages for UWP, WinUI,
C++/WinRT, and Windows media/graphics APIs. Their licenses apply separately.

The active application targets .NET 10 UWP (NativeAOT). See the packaged
`Licenses` directory for .NET runtime terms and third-party notices, WinUI,
C#/WinRT, C++/WinRT and WebView2 SDK notices. The WebView2 runtime and the
framework dependencies declared by the MSIX are not bundled runtime installers.
The build produces a separate dependency inventory for each review package.

## Test Dependencies

Test projects use packages such as:

- `Microsoft.NET.Test.Sdk`
- `xunit`
- `xunit.runner.visualstudio`

These are development/test dependencies and are not expected to be part of
normal app distribution.

## Borrowed Or Adapted Code

If code, assets, shaders, scripts, or substantial text are copied or adapted
from another open-source project, record the upstream project here and preserve
the upstream copyright and license notices required by that project.

Current recorded direct code imports:

- None recorded in this file yet.

Research references, UI inspiration, API behavior comparisons, and playback
architecture notes are documented under `docs/`. Inspiration alone is not the
same as copying source code, but direct source reuse must be attributed here.
