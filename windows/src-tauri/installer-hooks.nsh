; Increase LZMA's match window without changing any installed media component.
; 64 MiB stays within the 32-bit NSIS compiler's allocation limit on this host.
; The installer needs approximately this much memory while decompressing.
SetCompressorDictSize 64
