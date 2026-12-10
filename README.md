# IZWI JAM — Your voice. Your music.

A free, mobile-first browser music studio for singers and songwriters.

## Current rebuild
- Record vocals with the device microphone on a secure HTTPS connection.
- Upload browser-supported audio files.
- Preview sampled instruments and select accompaniment parts.
- Generate chord-conditioned multi-track musical material with Google's open-source Magenta MusicVAE model in the browser.
- Render generated MIDI-style notes through sampled instruments and mix them with the original vocal.
- Adjust vocal and backing levels, play the mix and export a stereo WAV.
- Save exported mixes in a local browser library using IndexedDB.
- No login, subscription, credits or paid API.

## AI generation details
The current AI arrangement model is the pretrained Magenta.js `multitrack_chords` MusicVAE checkpoint (about 27 MB). It generates multi-instrument musical note sequences conditioned on the selected chord progression and key. A four-bar generated arrangement is repeated to match the vocal duration.

This is genuine pretrained machine-learning generation, not a hand-written beep loop. It is not yet a full vocal-aware producer: it does not transcribe the singer's melody or automatically infer the exact chords, and the model does not have explicit genre labels. Tempo and chord progression are user-selected or estimated separately. Device performance varies.

## Privacy and costs
Vocal audio and exported mixes are processed and stored locally in the browser. The first AI model and sample-library load requires internet access. No paid API or account is used. Saved mixes remain on the device/browser and can be cleared by clearing site data.

## Testing status
JavaScript syntax compilation and static UI wiring checks passed during the rebuild. Full end-to-end playback, microphone, AI inference, WAV export and Android testing are still required before production release.
