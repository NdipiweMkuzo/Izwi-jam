# IZWI JAM — Your voice. Your music.

IZWI JAM is a free, mobile-first music studio for singers and songwriters. The approved interface is the colourful African-inspired tribute landing screen and dark recording studio shown in the project design reference.

## Approved design
- The current `index.html` and `styles.css` are the single canonical interface.
- Keep the bright yellow / red / green welcome artwork, dark studio, glowing record button, colourful instrument tiles, progress panel and finished-track player.
- Do not restore or reintroduce earlier studio layouts.
- Update the service-worker cache version whenever app assets change so installed phones do not keep an old screen.

## Current capabilities
- Record vocals from a phone microphone on HTTPS.
- Upload supported audio files.
- Preview and select sampled piano, guitar, bass, drums, strings, organ, saxophone, trumpet and marimba.
- Generate chord-conditioned multi-instrument accompaniment with Google's open-source Magenta.js MusicVAE `multitrack_chords` checkpoint.
- Render the generated note sequences through sampled instruments, mix the backing with the user's vocal, adjust levels and export stereo WAV.
- Save exported WAV mixes in a local IndexedDB song library.
- Starter isiXhosa / isiZulu music vocabulary and browser speech-to-text for lyrics, where the device/browser supports the selected language.
- Install as a PWA on supported phones.
- No login, paid API, subscription or credits.

## AI engine — important scope
The integrated MusicVAE model is a real pretrained machine-learning music generator. It generates musical note sequences conditioned on a chord progression. IZWI JAM renders those notes with soundfont samples and mixes them with the uploaded or recorded voice.

This is **AI-generated accompaniment**, not yet a complete Suno-style vocal-to-song model. The current version does not reliably transcribe the singer's melody, detect the exact chords from a vocal, or generate a finished studio-quality audio performance directly from a prompt. The singer chooses style, key, tempo and chords. Do not advertise automatic vocal-aware composition until that pipeline is implemented and tested.

The first model and instrument samples download from public CDNs and therefore require an internet connection on first use. Phone memory and performance vary. Instrument soundfonts are sampled General MIDI instruments, not a full studio multitrack recording library.

## isiXhosa and isiZulu
The app includes a small starter vocabulary and uses the browser's Web Speech Recognition API for dictation when available. Recognition language support is browser/device-dependent and accuracy must be checked by the user. The vocabulary is not a comprehensive dictionary or professional translation system.

## Privacy and costs
Vocal audio and mixes are processed locally in the browser. Exported mixes are saved in the browser's IndexedDB on that device. No paid music API or account is required. Model and soundfont downloads use internet data.

## Test status
Static checks are useful but do not prove the complete app works on a phone. Test microphone permission, upload, model download, AI generation, playback, WAV export, saved songs and isiXhosa / isiZulu dictation on a real Android device before calling the release production-ready.
