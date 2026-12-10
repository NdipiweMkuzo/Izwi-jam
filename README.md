# IZWI JAM — Your voice. Your sound.

A free, mobile-first browser music studio prototype for singers and songwriters.

## Current prototype features
- Upload a vocal audio file supported by the browser.
- Record vocals using the device microphone (HTTPS and permission required).
- Choose piano, guitar, bass, drums and marimba starter sounds.
- Select tempo, musical key and a chord progression.
- Generate a simple synthesized backing track locally in the browser.
- Play the vocal and backing track together with separate level controls.
- Export a WAV mix locally.

## Important limitations
This is an early prototype, not a finished digital audio workstation. Instrument sounds are synthesized starter tones, not professional sampled instruments. Key and chord progression are selected manually. It does not perform automatic key detection, pitch correction, AI arrangement, voice cloning or cloud storage. No login, subscription, song credits or paid API is required. Long recordings can use significant phone memory; begin with 30–90 second clips. WAV export is limited to three minutes.

## Run locally
Serve this folder from localhost (microphone recording and PWA features require a secure context such as HTTPS or localhost). Opening index.html directly may limit browser features.

## Free hosting
Connect this public GitHub repository to Cloudflare Pages. Choose **Create a project → Connect to Git → this repository**. Use the root directory and no build command. Deploy. Cloudflare Pages will provide an HTTPS website address.

## Testing still required
The JavaScript has not been certified through full end-to-end testing on Android devices. Test upload, recording, playback, accompaniment generation and WAV export on the target phone before treating this as production-ready.
