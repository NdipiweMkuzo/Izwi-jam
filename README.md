# IZWI JAM — Your voice. Your music.

IZWI JAM is a free, Android-first AI recording studio. The approved visual design is the colourful African-inspired tribute welcome screen and dark music studio. Do not restore earlier layouts.

## Current studio foundation
- Phone microphone recording and supported audio-file upload.
- Two-track project workspace: vocal and generated backing.
- Waveform displays for both tracks.
- Non-destructive start/end trim, fade-in, fade-out, track mute, stereo pan and independent vocal/backing volume.
- Local vocal peak normalisation, playback and stereo WAV mixdown.
- Master-bus compressor profiles (balanced, warm, loud) and final peak normalisation. This is conventional local DSP, not neural AI mastering.
- Local IndexedDB song library.
- Starter isiXhosa / isiZulu music vocabulary and browser speech recognition where supported.
- PWA installation and cache refresh.

## AI engines

### Local sketch engine
Google Magenta MusicVAE generates chord-conditioned note sequences and the browser renders them with sampled instruments. This is a quick musical sketch engine, not full audio generation.

### ACE-Step 1.5 remote AI producer
The studio includes a client adapter for the ACE-Step REST API:
- Health check: `GET /health`
- Model check: `GET /v1/models`
- Submit vocal completion: `POST /release_task` with `task_type=complete` and a WAV `src_audio`
- Poll: `POST /query_result`
- Download: the returned `/v1/audio` resource

Track-aware Complete, Lego and Extract tasks require the ACE-Step Base model (`acestep-v15-base`); Turbo and SFT do not support them. The adapter checks loaded model capabilities before enabling each task. Complete, Lego and Extract require the Base model; Cover and Repaint can use other loaded ACE-Step models. The adapter passes `complete_track_classes` for Complete and `track_name` for Lego/Extract. Repaint sends its selected time range.

**No ACE-Step server is bundled or hosted by this static website.** A remote GPU server must be configured by entering its HTTPS URL in the studio. It must allow browser CORS requests and accept the documented REST API. If authentication is enabled, a key can be entered for the current browser session; it is not saved in the project. The vocal recording is uploaded to that server for processing. Do not connect to a server you do not trust.

Complete returns a mixed accompaniment; Lego returns one newly generated instrument layer; Extract returns one isolated stem. These outputs are currently loaded into the editor's single backing lane, so independent multi-stem lanes and stem-by-stem automation are still being built. Cover and Repaint return a full restyled or section-repaired mix for audition and download. The source vocal remains unchanged in the editor.

## AI infrastructure reality
ACE-Step is a substantial model and needs GPU/CPU compute and model storage. Cloudflare Workers host the website; they do not run this model. No public free, unlimited ACE-Step inference endpoint is assumed. Until a compatible remote GPU server is available, the full AI producer cannot generate tracks. The app must report that honestly rather than pretending a local sketch is a complete AI-produced song.

## Privacy and costs
Recording and local editing are processed in the browser. Connecting the ACE-Step producer uploads the chosen vocal to the configured remote server. No paid API, subscription or credits are built into the app. Server availability and compute costs depend on whoever operates the remote server.

## Testing required
Static syntax and DOM wiring checks do not prove end-to-end Android functionality. Test recording, upload, waveform rendering, trim/fade/pan/mute, playback, vocal-only WAV export, AI server health/model compatibility, vocal completion, result download and library saving on a real Android device.
