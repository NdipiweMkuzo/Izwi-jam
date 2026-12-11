const $ = id => document.getElementById(id);

let vocalBuffer = null;
let backingBuffer = null;
let aceGeneratedBuffer = null;
let aceGeneratedUrl = null;
let aceConnected = false;
let aceLoadedModels = [];
let vocalUrl = null;
let audioCtx = null;
let backingSource = null;
let vocalPlaybackSource = null;
let vocalPlaybackGain = null;
let trimStartSeconds = 0;
let trimEndSeconds = 0;
let backingPlaybackGain = null;
let micStream = null;
let recorder = null;
let chunks = [];

const noteMap = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const progressions = [
  [{ root: 0, quality: 'maj' }, { root: 7, quality: 'maj' }, { root: 9, quality: 'min' }, { root: 5, quality: 'maj' }],
  [{ root: 0, quality: 'maj' }, { root: 9, quality: 'min' }, { root: 5, quality: 'maj' }, { root: 7, quality: 'maj' }],
  [{ root: 9, quality: 'min' }, { root: 5, quality: 'maj' }, { root: 0, quality: 'maj' }, { root: 7, quality: 'maj' }],
  [{ root: 7, quality: 'maj' }, { root: 2, quality: 'maj' }, { root: 4, quality: 'min' }, { root: 0, quality: 'maj' }]
];
const midiHz = n => 440 * Math.pow(2, (n - 69) / 12);
const durationText = seconds => {
  const minutes = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return minutes + ':' + String(secs).padStart(2, '0');
};

function setStatus(message) {
  const status = $('mixStatus');
  if (status) status.textContent = message;
  const bar = $('generationProgress');
  if (bar) {
    const lower = String(message).toLowerCase();
    if (/ready|stopped|failed|could not|error/.test(lower)) bar.style.width = /ready/.test(lower) ? '100%' : '4%';
    else if (/download|load|initialis|initializ/.test(lower)) bar.style.width = '24%';
    else if (/compos|generat|arrang|bar /.test(lower)) bar.style.width = '68%';
    else if (/mix|prepar/.test(lower)) bar.style.width = '88%';
    else bar.style.width = '8%';
  }
}

function getAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) throw new Error('This browser does not support Web Audio.');
  if (!audioCtx) audioCtx = new AudioContextClass();
  return audioCtx;
}

async function unlockAudio() {
  const ctx = getAudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  return ctx;
}

function stopAll() {
  if (audioElIsReady()) {
    $('vocalAudio').pause();
    $('vocalAudio').currentTime = 0;
  }
  if (backingSource) {
    try { backingSource.stop(); } catch (_) {}
    backingSource = null;
    backingPlaybackGain = null;
  }
}

function audioElIsReady() {
  return Boolean($('vocalAudio'));
}

async function loadAudioFile(file) {
  if (!file) return;
  if (file.size > 35 * 1024 * 1024) {
    alert('Please choose a file smaller than 35 MB.');
    return;
  }
  setStatus('Loading your vocal recording…');
  try {
    const ctx = await unlockAudio();
    const bytes = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(bytes.slice(0));
    if (decoded.duration > 180) {
      setStatus('For phone stability, please use a vocal recording of 3 minutes or less.');
      return;
    }
    if (vocalUrl) URL.revokeObjectURL(vocalUrl);
    vocalUrl = URL.createObjectURL(file);
    $('vocalAudio').src = vocalUrl;
    $('vocalAudio').hidden = false;
    $('vocalAudio').volume = Number($('voiceLevel').value) / 100;
    vocalBuffer = decoded;
    backingBuffer = null;
    trimStartSeconds = 0; trimEndSeconds = decoded.duration;
    initialiseEditor(decoded.duration);
    $('exportBtn').disabled = false;
    $('playBtn').disabled = false;
    updateAceGenerateAvailability();
    $('fileInfo').hidden = false;
    $('analyseBtn').disabled = false;
    $('enhanceBtn').disabled = false;
    $('fileInfo').textContent = file.name + ' · ' + durationText(decoded.duration);
    setStatus('Your vocals are ready. Choose instruments, preview their sounds, then create your backing track.');
  } catch (error) {
    console.error(error);
    setStatus('We could not read this recording. Try WAV or MP3, or record again using this page.');
  }
}

$('audioFile').addEventListener('change', event => {
  loadAudioFile(event.target.files && event.target.files[0]);
});

$('bpm').addEventListener('input', () => {
  $('bpmOut').value = $('bpm').value;
});

[['voiceLevel', 'voiceOut'], ['backLevel', 'backOut']].forEach(([sliderId, outputId]) => {
  $(sliderId).addEventListener('input', () => {
    const value = Number($(sliderId).value);
    $(outputId).value = value + '%';
    $('vocalAudio').volume = Number($('voiceLevel').value) / 100;
    if (backingPlaybackGain) backingPlaybackGain.gain.value = Number($('backLevel').value) / 100;
  });
});

function addTone(ctx, destination, frequency, start, duration, wave, gain, decay = true) {
  // Additive, filtered tones create a fuller musical voice than a bare oscillator beep.
  const voice = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(9000, frequency * 9), start);
  filter.Q.value = 0.65;
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + 0.035);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(0.08, duration));
  const partials = wave === 'triangle' ? [[1,1],[2,.28],[3,.10]] :
    wave === 'sawtooth' ? [[1,.65],[2,.28],[3,.16],[4,.08]] : [[1,1],[2,.12]];
  partials.forEach(([multiple, level]) => {
    const osc = ctx.createOscillator();
    const partialGain = ctx.createGain();
    osc.type = wave === 'sine' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(frequency * multiple, start);
    partialGain.gain.value = level;
    osc.connect(partialGain).connect(voice);
    osc.start(start);
    osc.stop(start + duration + 0.04);
  });
  voice.connect(filter).connect(envelope).connect(destination);
}


const GM_INSTRUMENTS = {
  piano:'acoustic_grand_piano', guitar:'acoustic_guitar_steel', bass:'electric_bass_finger',
  drums:'percussion', marimba:'marimba', saxophone:'tenor_sax', trumpet:'trumpet',
  organ:'drawbar_organ', strings:'string_ensemble_1'
};
let soundfontLoaderPromise = null;
const soundfontCache = new WeakMap();
const instrumentMasterCache = new WeakMap();
function loadSoundfontLibrary() {
  if (window.Soundfont && (window.Soundfont.instrument || typeof window.Soundfont === 'function')) return Promise.resolve();
  if (soundfontLoaderPromise) return soundfontLoaderPromise;
  soundfontLoaderPromise = new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='https://cdn.jsdelivr.net/npm/soundfont-player@0.12.0/dist/soundfont-player.min.js';
    script.onload=()=>window.Soundfont ? resolve() : reject(new Error('The instrument player did not load.'));
    script.onerror=()=>reject(new Error('Could not download the free instrument library. Check your internet connection and try again.'));
    document.head.appendChild(script);
  });
  return soundfontLoaderPromise;
}
function getInstrumentMaster(ctx) {
  let master=instrumentMasterCache.get(ctx);
  if(!master) {
    const compressor=ctx.createDynamicsCompressor();
    compressor.threshold.value=-10;
    compressor.knee.value=18;
    compressor.ratio.value=4;
    compressor.attack.value=0.004;
    compressor.release.value=0.22;
    compressor.connect(ctx.destination);
    master=compressor;
    instrumentMasterCache.set(ctx,master);
  }
  return master;
}
async function getSampledInstrument(ctx, name) {
  await loadSoundfontLibrary();
  let contextCache=soundfontCache.get(ctx);
  if(!contextCache){contextCache=new Map();soundfontCache.set(ctx,contextCache);}
  if(contextCache.has(name)) return contextCache.get(name);
  const factory=window.Soundfont.instrument || window.Soundfont;
  const bus=ctx.createGain();
  bus.gain.value=1.65;
  bus.connect(getInstrumentMaster(ctx));
  const pending=factory(ctx,name,{soundfont:'MusyngKite',format:'mp3',destination:bus,gain:1.0});
  contextCache.set(name,pending);
  try { const instrument=await pending; contextCache.set(name,instrument); return instrument; }
  catch(error){try{bus.disconnect();}catch(_){} contextCache.delete(name);throw error;}
}
const SAMPLE_NOTE_SET=[36,40,43,47,48,52,55,59,60,64,67,71,72,76,79,83,84,88];
function chordNotes(chordRoot, quality) { return quality==='min'?[0,3,7]:[0,4,7]; }
function scheduleSample(player,note,when,duration,gain=.7) {
  const safeNote=Math.max(28,Math.min(92,Math.round(note)));
  player.play(safeNote,when,{duration,gain:Math.min(1,gain*1.35),release:0.16});
}
async function renderSampledBacking(ctx,durationSeconds,config) {
  const bpm=config.bpm, beat=60/bpm, barLength=beat*4;
  const bars=Math.ceil(durationSeconds/barLength);
  const progression=progressions[config.progression]||progressions[0];
  const keyOffset=noteMap[config.key]??0;
  const selected=config.selected;
  const players={};
  const entries=selected.filter(id=>GM_INSTRUMENTS[id]);
  if(!entries.length) throw new Error('Select at least one instrument.');
  await Promise.all(entries.map(async id=>{players[id]=await getSampledInstrument(ctx,GM_INSTRUMENTS[id]);}));
  const groove={
    afropop:{kick:[0,2],snare:[1,3],hat:[.5,1.5,2.5,3.5]},
    soul:{kick:[0,2.5],snare:[1,3],hat:[1,3]},
    amapiano:{kick:[0,2.75],snare:[2],hat:[.5,1.5,2.5,3,3.5]},
    hiphop:{kick:[0,2.5],snare:[2],hat:[0,1,2,3]},
    gospel:{kick:[0,2],snare:[1,3],hat:[.5,1.5,2.5,3.5]},
    acoustic:{kick:[0],snare:[2],hat:[1,3]}
  }[config.genre] || {kick:[0,2],snare:[1,3],hat:[.5,1.5,2.5,3.5]};
  for(let bar=0;bar<bars;bar++){
    const chord=progression[bar%progression.length], root=48+keyOffset+chord.root;
    const tones=chordNotes(root,chord.quality), start=bar*barLength;
    // Chordal instruments: distinct patterns instead of identical repeated beeps.
    if(players.piano){
      const pattern=config.genre==='gospel'||config.genre==='soul'?[0,1.5,2.5,3]:[0,2];
      pattern.forEach((step,index)=>tones.forEach((tone,i)=>scheduleSample(players.piano,root+tone+(i===2?12:0),start+step*beat,beat*1.05,.40)));
    }
    if(players.guitar){
      const pattern=config.genre==='acoustic'?[0,1,2,3]:[0,1.5,2,3.5];
      pattern.forEach((step,index)=>{
        const order=index%2===0?[0,1,2]:[2,1,0];
        order.forEach((toneIndex,pluck)=>scheduleSample(players.guitar,root+tones[toneIndex]+12,start+step*beat+pluck*.045,beat*.72,.52));
      });
    }
    if(players.bass){
      const steps=config.genre==='amapiano'?[0,1.5,2.75]:config.genre==='soul'?[0,1.5,2,3]:[0,2];
      steps.forEach((step,index)=>scheduleSample(players.bass,root-12+(config.genre==='amapiano'&&index===1?7:0),start+step*beat,beat*.9,.82));
    }
    if(players.marimba){
      [0,1,2,3].forEach(step=>scheduleSample(players.marimba,root+tones[(step+1)%3]+12,start+(step+.5)*beat,beat*.45,.45));
    }
    if(players.organ){
      tones.forEach((tone,i)=>scheduleSample(players.organ,root+tone+12,start,barLength*.92,.22));
    }
    if(players.strings){
      tones.forEach((tone,i)=>scheduleSample(players.strings,root+tone+12,start,barLength*.95,.20));
    }
    // Horns play a short melodic answer built from the selected chord tones.
    const hornLine=[tones[0]+12,tones[1]+12,tones[2]+12,tones[1]+12,tones[0]+12,tones[2]+12,tones[1]+12,tones[0]+12];
    if(players.saxophone){
      hornLine.forEach((tone,i)=>scheduleSample(players.saxophone,root+tone,start+(i*.5+.25)*beat,beat*.42,.38));
    }
    if(players.trumpet){
      [0,2,4,6].forEach((step,i)=>scheduleSample(players.trumpet,root+hornLine[step]+12,start+(step*.5+.5)*beat,beat*.38,.30));
    }
    if(players.drums){
      groove.kick.forEach(step=>scheduleSample(players.drums,36,start+step*beat,.24,.78));
      groove.snare.forEach(step=>scheduleSample(players.drums,38,start+step*beat,.20,.52));
      groove.hat.forEach(step=>scheduleSample(players.drums,42,start+step*beat,.10,.28));
    }
  }
}
async function previewInstrument(name) {
  try {
    if(!GM_INSTRUMENTS[name]) return;
    setStatus('Loading real '+name+' samples…');
    const ctx=await unlockAudio(), player=await getSampledInstrument(ctx,GM_INSTRUMENTS[name]);
    const now=ctx.currentTime+.08;
    const notes=name==='drums'?[36,38,42,38,36,42]:name==='bass'?[40,40,47]:[60,64,67,72,67,64];
    notes.forEach((note,i)=>scheduleSample(player,note,now+i*(name==='drums'?.28:.34),name==='drums'?.22:.72,.78));
    setStatus('Playing sampled '+name+' instrument. These are recorded instrument samples, not oscillator beeps.');
  } catch(error) {
    console.error(error);
    setStatus('Instrument preview failed: '+(error.message||'Check your internet connection and try again.'));
  }
}

document.querySelectorAll('.instrument input').forEach(input => {
  input.addEventListener('change', () => {
    const card = input.closest('.instrument');
    card.classList.toggle('selected', input.checked);
    previewInstrument(input.value);
    setStatus(input.value.charAt(0).toUpperCase() + input.value.slice(1) + ' preview. Selected instruments will be included when you create your backing track.');
  });
});

let recordingSource = null;
let recordingProcessor = null;
let recordingMute = null;
let recordingChunks = [];
let recordingSampleRate = 44100;
let recordingFrameCount = 0;
let isRecording = false;

function pcmToWavBlob(chunks, sampleRate, totalFrames) {
  const dataBytes = totalFrames * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const write = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length && offset < 44 + dataBytes; i++) {
      const sample = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function finishPcmRecording() {
  isRecording = false;
  if (recordingProcessor) {
    recordingProcessor.onaudioprocess = null;
    try { recordingProcessor.disconnect(); } catch (_) {}
    recordingProcessor = null;
  }
  if (recordingSource) {
    try { recordingSource.disconnect(); } catch (_) {}
    recordingSource = null;
  }
  if (recordingMute) {
    try { recordingMute.disconnect(); } catch (_) {}
    recordingMute = null;
  }
  if (micStream) {
    micStream.getTracks().forEach(track => track.stop());
    micStream = null;
  }

  if (!recordingFrameCount || !recordingChunks.length) {
    $('recordStatus').textContent = 'No audio was captured. Check microphone permission and try again.';
    setStatus('No microphone audio was captured. Please allow microphone access and try again.');
    return;
  }

  $('recordStatus').textContent = 'Preparing your vocal recording…';
  const wav = pcmToWavBlob(recordingChunks, recordingSampleRate, recordingFrameCount);
  recordingChunks = [];
  const recording = new File([wav], 'izwi-jam-vocals.wav', { type: 'audio/wav' });
  await loadAudioFile(recording);
  if (vocalBuffer) {
    $('recordStatus').textContent = 'Your recording is captured and ready to play.';
    setStatus('Your vocals have been captured. Press Play mix to listen, or choose instruments to build your backing track.');
  } else {
    $('recordStatus').textContent = 'The recording was captured but could not be loaded. Please try again.';
  }
}

$('recordBtn').addEventListener('click', async () => {
  if (isRecording) {
    $('recordBtn').disabled = true;
    $('recordBtn').textContent = 'Saving…';
    await finishPcmRecording();
    $('recordBtn').disabled = false;
    $('recordBtn').textContent = '● Record vocals';
    return;
  }

  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone recording is unavailable. Open the secure HTTPS address in Chrome.');
    }
    const ctx = await unlockAudio();
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
    recordingChunks = [];
    recordingFrameCount = 0;
    recordingSampleRate = ctx.sampleRate;
    recordingSource = ctx.createMediaStreamSource(micStream);
    recordingProcessor = ctx.createScriptProcessor(4096, 1, 1);
    recordingMute = ctx.createGain();
    recordingMute.gain.value = 0;
    recordingProcessor.onaudioprocess = event => {
      if (!isRecording) return;
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      recordingChunks.push(copy);
      recordingFrameCount += copy.length;
    };
    recordingSource.connect(recordingProcessor);
    recordingProcessor.connect(recordingMute);
    recordingMute.connect(ctx.destination);
    isRecording = true;
    $('recordBtn').textContent = '■ Stop recording';
    $('recordStatus').textContent = 'Recording… sing your song! Press Stop when you are finished.';
    setStatus('Recording your voice directly on this device. Press Stop to capture it.');
  } catch (error) {
    console.error(error);
    if (micStream) micStream.getTracks().forEach(track => track.stop());
    micStream = null;
    isRecording = false;
    $('recordBtn').textContent = '● Record vocals';
    $('recordStatus').textContent = 'Microphone unavailable. Allow microphone access and open the secure HTTPS site in Chrome.';
    setStatus(error.message || 'Microphone unavailable. Check browser permission and try again.');
  }
});


function analyseTempo(buffer) {
  const data = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const hop = Math.max(1, Math.floor(sampleRate * 0.01));
  const envelope = [];
  for (let start = 0; start < data.length; start += hop) {
    let sum = 0;
    const end = Math.min(data.length, start + hop);
    for (let i = start; i < end; i++) sum += data[i] * data[i];
    envelope.push(Math.sqrt(sum / Math.max(1, end - start)));
  }
  const smooth = envelope.map((v, i) => Math.max(0, v - (envelope[i - 1] || 0)));
  const mean = smooth.reduce((s, v) => s + v, 0) / Math.max(1, smooth.length);
  const centered = smooth.map(v => v - mean);
  let best = { bpm: 90, score: -Infinity }, second = -Infinity;
  for (let bpm = 60; bpm <= 180; bpm++) {
    const lag = Math.round(6000 / bpm);
    let score = 0;
    for (let i = lag; i < centered.length; i++) score += centered[i] * centered[i - lag];
    score /= Math.max(1, centered.length - lag);
    if (score > best.score) { second = best.score; best = { bpm, score }; }
    else if (score > second) second = score;
  }
  const confidence = best.score > 0 ? Math.max(0, Math.min(1, (best.score - Math.max(0, second)) / best.score)) : 0;
  return { bpm: best.bpm, confidence };
}

$('analyseBtn').addEventListener('click', () => {
  if (!vocalBuffer) { $('analysisStatus').textContent = 'First upload or record your vocals.'; return; }
  try {
    $('analyseBtn').disabled = true;
    $('analysisStatus').textContent = 'Listening for the pulse…';
    const result = analyseTempo(vocalBuffer);
    $('bpm').value = result.bpm;
    $('bpmOut').value = result.bpm;
    const quality = result.confidence > 0.25 ? 'stronger' : result.confidence > 0.08 ? 'tentative' : 'low';
    $('analysisStatus').textContent = 'Estimated tempo: ' + result.bpm + ' BPM (' + quality + ' confidence). This is an estimate; adjust it if the groove feels off.';
  } catch (error) {
    console.error(error); $('analysisStatus').textContent = 'Tempo analysis failed in this browser. You can still set BPM manually.';
  } finally { $('analyseBtn').disabled = false; }
});

$('enhanceBtn').addEventListener('click', async () => {
  if (!vocalBuffer) return;
  try {
    $('enhanceBtn').disabled = true;
    $('analysisStatus').textContent = 'Cleaning vocals locally: reducing low rumble and smoothing loud peaks…';
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const offline = new Offline(1, vocalBuffer.length, vocalBuffer.sampleRate);
    const source = offline.createBufferSource();
    const highpass = offline.createBiquadFilter();
    const compressor = offline.createDynamicsCompressor();
    const makeup = offline.createGain();
    source.buffer = vocalBuffer;
    highpass.type = 'highpass';
    highpass.frequency.value = 75;
    highpass.Q.value = 0.707;
    compressor.threshold.value = -22;
    compressor.knee.value = 18;
    compressor.ratio.value = 2.8;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.18;
    makeup.gain.value = 1.18;
    source.connect(highpass).connect(compressor).connect(makeup).connect(offline.destination);
    source.start();
    const cleaned = await offline.startRendering();
    const channel = cleaned.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]));
    const scale = peak > 0.94 ? 0.94 / peak : 1;
    if (scale !== 1) for (let i = 0; i < channel.length; i++) channel[i] *= scale;
    vocalBuffer = cleaned;
    const wav = pcmToWavBlob([new Float32Array(channel)], cleaned.sampleRate, cleaned.length);
    if (vocalUrl) URL.revokeObjectURL(vocalUrl);
    vocalUrl = URL.createObjectURL(wav);
    $('vocalAudio').src = vocalUrl;
    $('vocalAudio').volume = Number($('voiceLevel').value) / 100;
    backingBuffer = null;
    $('exportBtn').disabled = true;
    $('analysisStatus').textContent = 'Vocal cleanup applied. This is basic local filtering and compression, not AI restoration or studio mastering. Create your backing track again before exporting.';
    setStatus('Your vocals have been cleaned up on this device.');
  } catch (error) {
    console.error(error);
    $('analysisStatus').textContent = 'Vocal cleanup failed: ' + (error.message || 'this browser may not support offline audio processing.');
  } finally {
    $('enhanceBtn').disabled = false;
  }
});


let customInstrument = null;
const savedInstruments = (() => { try { const value = JSON.parse(localStorage.getItem('izwiJamInstruments') || '[]'); return Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && typeof item.name === 'string' && Array.isArray(item.partials)) : []; } catch (_) { return []; } })();

function makeInstrumentRecipe() {
  const prompt = ($('instrumentPrompt').value || '').toLowerCase();
  let family = $('instrumentFamily').value;
  let character = $('instrumentCharacter').value;
  if (/log.?drum|808|sub.?bass|deep bass/.test(prompt)) family = 'bass';
  else if (/guitar|strum|pluck|mbira|kalimba/.test(prompt)) family = 'pluck';
  else if (/marimba|bell|mallet|xylophone/.test(prompt)) family = 'bell';
  else if (/organ|pad|choir|atmosphere/.test(prompt)) family = 'pad';
  else if (/drum|percussion|kick|snare/.test(prompt)) family = 'drum';
  else if (/piano|keys|rhodes|electric piano/.test(prompt)) family = 'keys';
  if (/bright|sparkly|shimmer/.test(prompt)) character = 'bright';
  if (/soft|gentle|tender/.test(prompt)) character = 'soft';
  if (/punchy|hard|aggressive/.test(prompt)) character = 'punchy';
  if (/dark|deep|moody|warm|soulful/.test(prompt)) character = /dark|deep|moody/.test(prompt) ? 'dark' : 'warm';
  const shapes = {
    keys:{partials:[1,.62,.24,.10],wave:'triangle',cutoff:5200,attack:.018,release:.9},
    pluck:{partials:[1,.48,.22,.12,.05],wave:'sawtooth',cutoff:6800,attack:.006,release:.48},
    bass:{partials:[1,.30,.12],wave:'sine',cutoff:900,attack:.012,release:.42},
    bell:{partials:[1,.12,.42,.08,.16],wave:'sine',cutoff:9000,attack:.003,release:.72},
    pad:{partials:[1,.55,.28,.16],wave:'triangle',cutoff:3200,attack:.22,release:1.5},
    drum:{partials:[1,.2,.08],wave:'sine',cutoff:1500,attack:.002,release:.20}
  };
  const recipe={name:($('instrumentPrompt').value.trim() || 'My custom sound').slice(0,36),family,character,...shapes[family]};
  if(character==='warm'){recipe.cutoff*=.72;recipe.partials=recipe.partials.map((v,i)=>i>1?v*.7:v);}
  if(character==='bright'){recipe.cutoff=Math.min(11000,recipe.cutoff*1.45);recipe.partials=recipe.partials.map((v,i)=>i>1?v*1.25:v);}
  if(character==='soft'){recipe.attack*=2.2;recipe.release*=1.25;}
  if(character==='punchy'){recipe.attack=Math.max(.002,recipe.attack*.45);recipe.release*=.72;}
  if(character==='dark'){recipe.cutoff*=.48;recipe.partials=recipe.partials.map((v,i)=>i>0?v*.55:v);}
  return recipe;
}

function playRecipeTone(ctx,destination,frequency,start,duration,recipe,level=.13){
  const filter=ctx.createBiquadFilter(), envelope=ctx.createGain();
  filter.type='lowpass';filter.frequency.setValueAtTime(Math.max(180,Math.min(12000,recipe.cutoff)),start);
  envelope.gain.setValueAtTime(.0001,start);
  envelope.gain.exponentialRampToValueAtTime(Math.max(.0002,level),start+Math.max(.004,recipe.attack));
  envelope.gain.setTargetAtTime(.0001,start+Math.max(recipe.attack+.02,duration*.72),Math.max(.025,recipe.release*.22));
  recipe.partials.forEach((amount,index)=>{
    const osc=ctx.createOscillator(), gain=ctx.createGain();
    osc.type=recipe.wave;osc.frequency.setValueAtTime(frequency*(index+1),start);
    gain.gain.value=amount;osc.connect(gain).connect(filter);osc.start(start);
    osc.stop(start+duration+Math.min(2,recipe.release)+.08);
  });
  filter.connect(envelope).connect(destination);
}

function renderSavedInstruments(){
  const holder=$('savedInstrumentList'); if(!holder)return;
  holder.innerHTML='';
  savedInstruments.forEach((item,index)=>{
    const button=document.createElement('button');button.type='button';button.className='saved-instrument';
    button.textContent=item.name;button.addEventListener('click',()=>{customInstrument=item;$('instrumentPrompt').value=item.name;$('instrumentFamily').value=item.family;$('instrumentCharacter').value=item.character;$('previewCustomBtn').disabled=false;$('saveInstrumentBtn').disabled=false;holder.querySelectorAll('button').forEach(b=>b.classList.remove('active'));button.classList.add('active');$('builderStatus').textContent='Loaded '+item.name+'. Select “My sound” in the instrument list to use it in your backing track.';});
    holder.appendChild(button);
  });
}

$('buildInstrumentBtn').addEventListener('click',()=>{
  customInstrument=makeInstrumentRecipe();$('previewCustomBtn').disabled=false;$('saveInstrumentBtn').disabled=false;
  $('builderStatus').textContent='Built “'+customInstrument.name+'” — '+customInstrument.family+' family, '+customInstrument.character+' character. Preview it, then select My sound in the instrument list.';
});
$('previewCustomBtn').addEventListener('click',async()=>{
  if(!customInstrument)return;
  const ctx=await unlockAudio(),now=ctx.currentTime+.04,root=midiHz(60);
  [0,4,7,12].forEach((n,i)=>playRecipeTone(ctx,ctx.destination,root*Math.pow(2,n/12),now+i*.17,.85,customInstrument,.17));
});
$('saveInstrumentBtn').addEventListener('click',()=>{
  if(!customInstrument)return;
  const clean={...customInstrument};const existing=savedInstruments.findIndex(x=>x.name===clean.name);
  if(existing>=0)savedInstruments[existing]=clean;else savedInstruments.unshift(clean);
  try{localStorage.setItem('izwiJamInstruments',JSON.stringify(savedInstruments.slice(0,12)));$('builderStatus').textContent='Saved on this device. Your instrument will be available here next time.';renderSavedInstruments();}
  catch(_){$('builderStatus').textContent='This browser could not save the instrument. You can still use it until you close the page.';}
});
renderSavedInstruments();



function normalizeBackingBuffer(buffer,targetPeak=0.88) {
  let peak=0;
  for(let channel=0;channel<buffer.numberOfChannels;channel++) {
    const data=buffer.getChannelData(channel);
    for(let i=0;i<data.length;i++) peak=Math.max(peak,Math.abs(data[i]));
  }
  if(peak<0.00001) return buffer;
  const multiplier=Math.min(4,targetPeak/peak);
  if(multiplier>1.01) {
    for(let channel=0;channel<buffer.numberOfChannels;channel++) {
      const data=buffer.getChannelData(channel);
      for(let i=0;i<data.length;i++) data[i]=Math.max(-0.98,Math.min(0.98,data[i]*multiplier));
    }
  }
  return buffer;
}
async function previewSelectedStyle() {
  const button=$('previewStyleBtn');
  try {
    button.disabled=true;button.textContent='AI is composing preview…';
    const live=await unlockAudio();
    const bpm=Number($('bpm').value),duration=8*60/bpm;
    const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
    if(!Offline) throw new Error('Offline audio is not supported in this browser.');
    const selected=[...document.querySelectorAll('.instrument input:checked')].map(input=>input.value).filter(id=>GM_INSTRUMENTS[id]);
    const instruments=selected.length?selected:['piano','guitar','bass','drums'];
    const ctx=new Offline(2,Math.ceil((duration+.5)*44100),44100);
    await renderAiBacking(ctx,duration,{bpm,genre:$('genre').value,key:$('key').value,progression:Number($('progression').value),selected:instruments},message=>setStatus(message));
    const demo=normalizeBackingBuffer(await ctx.startRendering());
    const source=live.createBufferSource(),gain=live.createGain();
    source.buffer=demo;gain.gain.value=.85;source.connect(gain).connect(live.destination);source.start();
    setStatus('Playing your AI-generated '+$('genre').selectedOptions[0].text+' preview.');
  } catch(error) {
    console.error(error);setStatus('AI style preview failed: '+(error.message||'Check your connection and try again.'));
  } finally {button.disabled=false;button.textContent='▶ Preview AI style';}
}
$('previewStyleBtn').addEventListener('click',previewSelectedStyle);
$('genre').addEventListener('change',()=>{setStatus('Selected '+$('genre').selectedOptions[0].text+'. Tap Preview selected style to hear its groove.');});

function addDrumHit(ctx, when, type) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  if (type === 'kick') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, when);
    osc.frequency.exponentialRampToValueAtTime(42, when + 0.16);
    gain.gain.setValueAtTime(0.32, when);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.19);
    osc.connect(gain).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.2);
  } else {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(type === 'snare' ? 190 : 800, when);
    gain.gain.setValueAtTime(type === 'snare' ? 0.22 : 0.10, when);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.07);
    osc.connect(gain).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.08);
  }
}



const AI_CHECKPOINT = 'https://storage.googleapis.com/magentadata/js/checkpoints/music_vae/multitrack_chords';
let magentaPromise = null;
let magentaModelPromise = null;
function loadScriptOnce(src) {
  return new Promise((resolve,reject)=>{
    const existing=[...document.scripts].find(s=>s.src===src);
    if(existing){if(existing.dataset.loaded==='yes')resolve();else{existing.addEventListener('load',resolve,{once:true});existing.addEventListener('error',reject,{once:true});}return;}
    const script=document.createElement('script');script.src=src;script.async=true;
    script.onload=()=>{script.dataset.loaded='yes';resolve();};script.onerror=()=>reject(new Error('Could not load the free AI music engine. Check your internet connection.'));
    document.head.appendChild(script);
  });
}
async function loadAIMusicModel(onProgress) {
  if(magentaModelPromise)return magentaModelPromise;
  magentaModelPromise=(async()=>{
    onProgress('Loading TensorFlow.js and the Magenta AI engine…');
    await loadScriptOnce('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@2.8.6/dist/tf.min.js');
    await loadScriptOnce('https://cdn.jsdelivr.net/npm/@magenta/music@1.23.1/es6/core.js');
    await loadScriptOnce('https://cdn.jsdelivr.net/npm/@magenta/music@1.23.1/es6/music_vae.js');
    if(!window.tf)throw new Error('TensorFlow.js did not load.');
    // Prefer WebGL on supported phones; TensorFlow.js falls back to CPU if
    // WebGL is unavailable. Magenta 1.23.x is built against TF.js 2.x.
    try { await window.tf.setBackend('webgl'); } catch (_) {}
    await window.tf.ready();
    // Magenta's ES6 browser bundles expose the MusicVAE constructor as
    // the global namespace "music_vae" (not "mm").
    const MusicVAEClass=window.music_vae && window.music_vae.MusicVAE;
    if(typeof MusicVAEClass!=='function')throw new Error('The Magenta MusicVAE engine did not initialise. Please reload and try again.');
    const model=new MusicVAEClass(AI_CHECKPOINT);
    onProgress('Downloading the pretrained AI arrangement model (about 27 MB)…');
    await model.initialize();
    return model;
  })().catch(error=>{magentaModelPromise=null;throw error;});
  return magentaModelPromise;
}
const CHORD_NAMES=['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
function chordSymbol(chord,keyOffset){return CHORD_NAMES[(keyOffset+chord.root)%12]+(chord.quality==='min'?'m':'');}
function chooseGeneratedInstrument(program,isDrum,selected) {
  let preferred='piano';
  if(isDrum) preferred='drums';
  else if(program>=24&&program<=31) preferred='guitar';
  else if(program>=32&&program<=39) preferred='bass';
  else if(program>=40&&program<=55) preferred='strings';
  else if(program>=56&&program<=63) preferred='trumpet';
  else if(program>=64&&program<=79) preferred='saxophone';
  else if(program>=8&&program<=15) preferred='marimba';
  else if(program>=16&&program<=23) preferred='organ';
  if(selected.includes(preferred)) return preferred;
  const familyFallback={
    drums:['drums','percussion','bass','piano'],
    guitar:['guitar','piano','strings','organ'],
    bass:['bass','guitar','piano'],
    strings:['strings','organ','piano','guitar'],
    trumpet:['trumpet','saxophone','strings','piano'],
    saxophone:['saxophone','trumpet','guitar','piano'],
    marimba:['marimba','piano','guitar'],
    organ:['organ','piano','strings'],
    piano:['piano','guitar','organ','strings']
  };
  return (familyFallback[preferred]||[]).find(id=>selected.includes(id))||selected[0];
}

async function renderAiBacking(ctx,durationSeconds,config,onProgress) {
  const model=await loadAIMusicModel(onProgress);
  const bpm=config.bpm,secondsPerBeat=60/bpm,barLength=secondsPerBeat*4;
  const bars=Math.ceil(durationSeconds/barLength);
  const progression=progressions[config.progression]||progressions[0];
  const selected=[...new Set(config.selected.filter(id=>GM_INSTRUMENTS[id]))];
  if(!selected.length) throw new Error('Choose at least one instrument.');
  const players={};
  await Promise.all(selected.map(async id=>{
    onProgress('Loading sampled '+id+' instrument…');
    players[id]=await getSampledInstrument(ctx,GM_INSTRUMENTS[id]);
  }));
  const keyOffset=noteMap[config.key]??0;
  const aiBars=[];
  for(let i=0;i<progression.length;i++){
    onProgress('AI composing bar '+(i+1)+' of '+progression.length+'…');
    const chordName=chordSymbol(progression[i],keyOffset);
    // The multitrack_chords checkpoint is chord-conditioned, not key-conditioned.
    // Passing `key` makes Magenta reject the request with "Unexpected key provided".
    // Transposition is already applied in chordSymbol() above.
    const samples=await model.sample(1,0.85,{chordProgression:[chordName]});
    if(!samples||!samples[0]||!Array.isArray(samples[0].notes)) throw new Error('The AI model returned an empty musical arrangement.');
    aiBars.push(samples[0]);
  }
  let scheduledNotes=0;
  for(let bar=0;bar<bars;bar++){
    const sequence=aiBars[bar%aiBars.length];
    const stepsPerQuarter=sequence.quantizationInfo?.stepsPerQuarter||24;
    const secondsPerStep=secondsPerBeat/stepsPerQuarter;
    const tracks=new Map();
    sequence.notes.forEach(note=>{
      const trackIndex=Number.isInteger(note.instrument)?note.instrument:0;
      if(!tracks.has(trackIndex)) tracks.set(trackIndex,[]);
      tracks.get(trackIndex).push(note);
    });
    for(const [trackIndex,notes] of tracks.entries()){
      const meta=(sequence.instruments||[])[trackIndex]||{};
      const program=Number.isFinite(meta.program)?meta.program:(Number(notes[0]?.program)||0);
      const isDrum=Boolean(meta.isDrum||notes[0]?.isDrum);
      const instrumentId=chooseGeneratedInstrument(program,isDrum,selected);
      const player=players[instrumentId];
      if(!player) continue;
      for(const note of notes){
        const startStep=Number.isFinite(note.quantizedStartStep)?note.quantizedStartStep:0;
        const endStep=Number.isFinite(note.quantizedEndStep)?note.quantizedEndStep:startStep+1;
        const start=bar*barLength+startStep*secondsPerStep;
        const length=Math.max(0.055,(endStep-startStep)*secondsPerStep);
        const velocity=Math.max(0.18,Math.min(0.95,(Number(note.velocity)||88)/127));
        const pitch=Math.max(28,Math.min(92,Number(note.pitch)||60));
        scheduleSample(player,pitch,start,length,velocity*0.82);
        scheduledNotes++;
      }
    }
  }
  if(!scheduledNotes) throw new Error('The AI model generated no playable notes. Please try another chord progression.');
  onProgress('Arranged '+scheduledNotes+' AI-generated notes across '+bars+' bars.');
  return {scheduledNotes,bars};
}
$('generateBtn').addEventListener('click', async () => {
  if(!vocalBuffer){setStatus('Record or upload your vocals first.');return;}
  const selected=[...document.querySelectorAll('.instrument input:checked')].map(input=>input.value);
  if(!selected.some(id=>GM_INSTRUMENTS[id])){setStatus('Choose at least one instrument.');return;}
  const button=$('generateBtn');
  try {
    button.disabled=true;button.textContent='AI is composing…';
    $('exportBtn').disabled=true;$('playBtn').disabled=true;backingBuffer=null;
    const bpm=Number($('bpm').value),duration=vocalBuffer.duration;
    const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
    if(!Offline)throw new Error('Offline audio processing is not supported by this browser.');
    const ctx=new Offline(2,Math.ceil((duration+.5)*vocalBuffer.sampleRate),vocalBuffer.sampleRate);
    let usedFallback=false;
    try {
      await renderAiBacking(ctx,duration,{bpm,genre:$('genre').value,key:$('key').value,progression:Number($('progression').value),selected},message=>setStatus(message));
    } catch (modelError) {
      console.warn('Magenta AI arrangement unavailable; using the built-in sampled arranger instead.',modelError);
      usedFallback=true;
      setStatus('The online arrangement model is unavailable. Building your backing track with recorded instrument samples…');
      await renderSampledBacking(ctx,duration,{bpm,genre:$('genre').value,key:$('key').value,progression:Number($('progression').value),selected});
    }
    backingBuffer=normalizeBackingBuffer(await ctx.startRendering());
    $('exportBtn').disabled=false;$('playBtn').disabled=false;
    setStatus(usedFallback
      ? 'Your backing track is ready using recorded instrument samples. Play the mix or export your WAV. This is not AI-generated audio.'
      : 'Your AI-composed arrangement is ready using sampled instrument sounds. Play the mix or export your WAV.');
  } catch(error) {
    console.error(error);backingBuffer=null;
    setStatus('AI music generation failed: '+(error.message||'Please check your connection and try again.'));
  } finally {button.disabled=false;button.textContent='✦ CREATE BACKING SKETCH';}
});

$('playBtn').addEventListener('click', async () => {
  if (!vocalBuffer) {
    setStatus('Record or upload your vocals first.');
    return;
  }
  try {
    stopAll();
    const ctx = await unlockAudio();
    const start=trimStartSeconds,end=trimEndSeconds,duration=Math.max(.05,end-start);
    const fadeIn=Math.min(Number($('fadeIn').value),duration/2),fadeOut=Math.min(Number($('fadeOut').value),duration/2);
    const scheduleGain=(gain,level)=>{
      const now=ctx.currentTime;gain.gain.setValueAtTime(0,now);
      if(fadeIn>0){gain.gain.linearRampToValueAtTime(level,now+fadeIn);}else{gain.gain.setValueAtTime(level,now);}
      if(fadeOut>0){gain.gain.setValueAtTime(level,now+Math.max(fadeIn,duration-fadeOut));gain.gain.linearRampToValueAtTime(0,now+duration);}
    };
    if(!$('muteVoice').checked){
      const source=ctx.createBufferSource(),gain=ctx.createGain(),pan=ctx.createStereoPanner();
      source.buffer=vocalBuffer;pan.pan.value=Number($('voicePan').value)/100;scheduleGain(gain,Number($('voiceLevel').value)/100);
      source.connect(gain).connect(pan).connect(ctx.destination);source.start(0,start,duration);
      vocalPlaybackSource=source;vocalPlaybackGain=gain;source.onended=()=>{vocalPlaybackSource=null;vocalPlaybackGain=null;};
    }
    if(backingBuffer&&!$('muteBacking').checked){
      const source=ctx.createBufferSource(),gain=ctx.createGain(),pan=ctx.createStereoPanner();
      source.buffer=backingBuffer;pan.pan.value=Number($('backPan').value)/100;scheduleGain(gain,Number($('backLevel').value)/100);
      source.connect(gain).connect(pan).connect(ctx.destination);source.start(0,start,Math.min(duration,Math.max(0,backingBuffer.duration-start)));
      backingSource=source;backingPlaybackGain=gain;source.onended=()=>{backingSource=null;backingPlaybackGain=null;};
    }
    setStatus(backingBuffer ? 'Playing your edited vocal and backing tracks.' : 'Playing your edited vocal track. Generate a backing track to add instruments.');
  } catch (error) {
    console.error(error);
    setStatus('Playback could not start. Tap Play mix again to enable audio.');
  }
});

$('stopBtn').addEventListener('click', () => {
  stopAll();
  setStatus('Playback stopped.');
});

function wavBlob(buffer) {
  const channels = 2;
  const frames = buffer.length;
  const bytesPerSample = 2;
  const dataBytes = frames * channels * bytesPerSample;
  const arrayBuffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(arrayBuffer);
  const writeString = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataBytes, true);

  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 32768 : l * 32767, true);
    view.setInt16(offset + 2, r < 0 ? r * 32768 : r * 32767, true);
    offset += 4;
  }
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

$('exportBtn').addEventListener('click', async () => {
  if (!vocalBuffer) return;
  try {
    setStatus('Mixing your song and preparing the WAV file…');
    const start=trimStartSeconds,end=trimEndSeconds,duration=Math.max(.05,end-start);
    const frames=Math.ceil(duration*vocalBuffer.sampleRate);
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if(!Offline)throw new Error('Offline audio export is not supported in this browser.');
    const offline = new Offline(2, frames, vocalBuffer.sampleRate);
    const master=offline.createDynamicsCompressor();
    const preset=$('masterPreset').value;
    master.threshold.value=preset==='loud'?-14:preset==='warm'?-9:-6;
    master.knee.value=preset==='loud'?8:12;master.ratio.value=preset==='loud'?5:preset==='warm'?2:2.5;master.attack.value=.004;master.release.value=.2;master.connect(offline.destination);
    const fadeIn=Math.min(Number($('fadeIn').value),duration/2),fadeOut=Math.min(Number($('fadeOut').value),duration/2);
    const makeTrack=(buffer,level,panValue,muted)=>{
      if(!buffer||muted||start>=buffer.duration)return;
      const source=offline.createBufferSource(),gain=offline.createGain(),pan=offline.createStereoPanner();
      source.buffer=buffer;pan.pan.value=panValue/100;
      const actualLevel=level/100,available=Math.min(duration,buffer.duration-start);
      gain.gain.setValueAtTime(0,0);
      if(fadeIn>0)gain.gain.linearRampToValueAtTime(actualLevel,Math.min(fadeIn,available));else gain.gain.setValueAtTime(actualLevel,0);
      if(fadeOut>0&&available>fadeOut){gain.gain.setValueAtTime(actualLevel,available-fadeOut);gain.gain.linearRampToValueAtTime(0,available);}
      source.connect(gain).connect(pan).connect(master);source.start(0,start,available);
    };
    makeTrack(vocalBuffer,Number($('voiceLevel').value),Number($('voicePan').value),$('muteVoice').checked);
    makeTrack(backingBuffer,Number($('backLevel').value),Number($('backPan').value),$('muteBacking').checked);
    const mixed = await offline.startRendering();
    let outputPeak=0;
    for(let channel=0;channel<mixed.numberOfChannels;channel++){const samples=mixed.getChannelData(channel);for(let i=0;i<samples.length;i++)outputPeak=Math.max(outputPeak,Math.abs(samples[i]));}
    const peakTarget=preset==='loud'?.97:preset==='warm'?.88:.92;
    if(outputPeak>0.00001){const scale=Math.min(4,peakTarget/outputPeak);for(let channel=0;channel<mixed.numberOfChannels;channel++){const samples=mixed.getChannelData(channel);for(let i=0;i<samples.length;i++)samples[i]*=scale;}}
    const blob = wavBlob(mixed);
    try { await saveSongToLibrary(blob); } catch (libraryError) { console.warn('Could not save to local library', libraryError); }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'izwi-jam-mix.wav';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    setStatus('Your stereo WAV mix has been saved. Check your Downloads folder.');
  } catch (error) {
    console.error(error);
    setStatus('WAV export failed. Try a shorter vocal recording.');
  }
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(console.warn));
}


// Visible startup and runtime diagnostics: never leave the studio silently unresponsive.
window.addEventListener('error', event => {
  console.error('IZWI JAM runtime error:', event.error || event.message);
  const status = $('mixStatus');
  if (status) status.textContent = 'A studio control encountered an error: ' + (event.message || 'Please reload the page.');
});
window.addEventListener('unhandledrejection', event => {
  console.error('IZWI JAM audio error:', event.reason);
  const status = $('mixStatus');
  if (status) status.textContent = 'An audio operation failed: ' + ((event.reason && event.reason.message) || 'Please try again.');
});
if ($('mixStatus')) setStatus('Studio ready. Upload or record your voice, or preview a style to get started.');


function openSongDB(){return new Promise((resolve,reject)=>{const request=indexedDB.open('izwiJamStudio',1);request.onupgradeneeded=()=>request.result.createObjectStore('songs',{keyPath:'id',autoIncrement:true});request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}
async function saveSongToLibrary(blob){
  const db=await openSongDB();
  await new Promise((resolve,reject)=>{const tx=db.transaction('songs','readwrite');tx.objectStore('songs').add({name:'IZWI JAM Mix '+new Date().toLocaleString(),created:Date.now(),blob});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
  db.close();renderSongLibrary();
}
async function renderSongLibrary(){
  const holder=$('savedSongs');if(!holder||!window.indexedDB)return;
  try{const db=await openSongDB();const items=await new Promise((resolve,reject)=>{const tx=db.transaction('songs','readonly');const req=tx.objectStore('songs').getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});db.close();holder.innerHTML='';
    if(!items.length){holder.innerHTML='<p class="hint">No exported songs yet. Create a mix and export it to save it here.</p>';return;}
    items.sort((a,b)=>b.created-a.created).forEach(item=>{const row=document.createElement('div');row.className='song-item';const title=document.createElement('b');title.textContent=item.name;const date=document.createElement('small');date.textContent=new Date(item.created).toLocaleString();const actions=document.createElement('div');actions.className='song-actions';const download=document.createElement('button');download.className='button secondary';download.textContent='↓ Download';download.onclick=()=>{const url=URL.createObjectURL(item.blob);const a=document.createElement('a');a.href=url;a.download='izwi-jam-mix.wav';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);};const play=document.createElement('button');play.className='button secondary';play.textContent='▶ Listen';play.onclick=()=>{const audio=document.createElement('audio');audio.controls=true;audio.src=URL.createObjectURL(item.blob);row.appendChild(audio);audio.play();};actions.append(download,play);row.append(title,date,actions);holder.appendChild(row);});
  }catch(error){holder.textContent='Your browser could not open the local song library.';console.warn(error);}
}
renderSongLibrary();


// isiXhosa / isiZulu starter dictionary and optional browser speech recognition.
// Recognition is supplied by the browser; availability and accuracy vary by device.
const izwiWords = [
  {en:'voice',xh:'ilizwi',zu:'izwi'},
  {en:'music',xh:'umculo',zu:'umculo'},
  {en:'song',xh:'ingoma',zu:'ingoma'},
  {en:'love',xh:'uthando',zu:'uthando'},
  {en:'heart',xh:'intliziyo',zu:'inhliziyo'},
  {en:'friend',xh:'umhlobo',zu:'umngane'},
  {en:'peace',xh:'uxolo',zu:'ukuthula'},
  {en:'strength',xh:'amandla',zu:'amandla'},
  {en:'hope',xh:'ithemba',zu:'ithemba'},
  {en:'dance',xh:'umdaniso',zu:'umdanso'},
  {en:'sing',xh:'cula',zu:'cula'},
  {en:'let us sing',xh:'masicule',zu:'masicule'},
  {en:'I love you',xh:'ndiyakuthanda',zu:'ngiyakuthanda'},
  {en:'thank you',xh:'enkosi',zu:'ngiyabonga'},
  {en:'good morning',xh:'molweni',zu:'sawubona'}
];
function renderDictionary(query='') {
  const holder=$('dictionaryResults');
  if(!holder)return;
  const q=String(query).trim().toLocaleLowerCase();
  const matches=izwiWords.filter(item=>!q||[item.en,item.xh,item.zu].some(value=>value.toLocaleLowerCase().includes(q))).slice(0,12);
  holder.textContent='';
  if(!matches.length){holder.textContent='No match in this starter word list yet.';return;}
  matches.forEach(item=>{
    const row=document.createElement('div');row.className='dictionary-item';
    const en=document.createElement('b');en.textContent=item.en;
    const xh=document.createElement('span');xh.textContent='XH: '+item.xh;
    const zu=document.createElement('small');zu.textContent='ZU: '+item.zu;
    row.append(en,xh,zu);holder.appendChild(row);
  });
}
if($('dictionarySearch')){
  $('dictionarySearch').addEventListener('input',()=>renderDictionary($('dictionarySearch').value));
  renderDictionary();
}
let izwiRecognition=null;
$('speechToTextBtn')?.addEventListener('click',()=>{
  const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SpeechRecognition){
    $('analysisStatus').textContent='Speech recognition is not available in this browser. You can still type your lyrics above.';
    $('mixStatus').textContent='Try Chrome on Android with microphone permission enabled for voice-to-text.';
    return;
  }
  if(izwiRecognition){try{izwiRecognition.stop();}catch(_){}}
  izwiRecognition=new SpeechRecognition();
  izwiRecognition.lang=$('voiceLanguage').value;
  izwiRecognition.continuous=true;
  izwiRecognition.interimResults=false;
  izwiRecognition.onstart=()=>{
    $('speechToTextBtn').disabled=true;
    $('stopSpeechBtn').disabled=false;
    $('analysisStatus').textContent='Listening for lyrics in '+$('voiceLanguage').selectedOptions[0].text+'…';
  };
  izwiRecognition.onresult=event=>{
    let transcript='';
    for(let i=event.resultIndex;i<event.results.length;i++) if(event.results[i].isFinal) transcript+=event.results[i][0].transcript+' ';
    if(transcript){const field=$('lyricsText');field.value+=(field.value?' ':'')+transcript.trim();}
  };
  izwiRecognition.onerror=event=>{
    $('analysisStatus').textContent='Speech recognition issue: '+event.error+'. You can type your lyrics instead.';
  };
  izwiRecognition.onend=()=>{
    $('speechToTextBtn').disabled=false;
    $('stopSpeechBtn').disabled=true;
    if($('analysisStatus')) $('analysisStatus').textContent='Voice typing stopped. Please review the spelling of your lyrics.';
  };
  try{izwiRecognition.start();}catch(error){$('analysisStatus').textContent='Could not start speech recognition: '+error.message;}
});
$('stopSpeechBtn')?.addEventListener('click',()=>{if(izwiRecognition)izwiRecognition.stop();});


// ===== IZWI JAM mobile multitrack editor =====
function initialiseEditor(duration){
  trimStartSeconds=0;trimEndSeconds=duration;
  const start=$('trimStart'),end=$('trimEnd');
  start.max=String(duration);end.max=String(duration);
  start.value='0';end.value=String(duration);
  $('fadeIn').max=String(Math.min(8,duration/2));$('fadeOut').max=String(Math.min(8,duration/2));
  $('fadeIn').value='0';$('fadeOut').value='0';
  $('timelineDuration').textContent=durationText(duration);
  $('vocalTrackTime').textContent=durationText(duration);
  $('backingTrackTime').textContent='Waiting for AI backing';
  $('resetTrimBtn').disabled=false;$('normaliseBtn').disabled=false;
  updateEditorReadouts();drawWaveform($('vocalWaveform'),vocalBuffer);
  drawWaveform($('backingWaveform'),null);
}
function updateEditorReadouts(){
  $('trimStartOut').textContent=durationText(trimStartSeconds);
  $('trimEndOut').textContent=durationText(trimEndSeconds);
  $('fadeInOut').textContent=Number($('fadeIn').value).toFixed(1)+'s';
  $('fadeOutOut').textContent=Number($('fadeOut').value).toFixed(1)+'s';
  $('trimStart').value=String(trimStartSeconds);$('trimEnd').value=String(trimEndSeconds);
}
function drawWaveform(canvas,buffer){
  if(!canvas)return;
  const ratio=window.devicePixelRatio||1,width=Math.max(300,canvas.clientWidth||300),height=76;
  canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
  const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);ctx.clearRect(0,0,width,height);
  ctx.fillStyle='#0a111b';ctx.fillRect(0,0,width,height);
  ctx.strokeStyle='#344155';ctx.beginPath();ctx.moveTo(0,height/2);ctx.lineTo(width,height/2);ctx.stroke();
  if(!buffer){ctx.fillStyle='#78869a';ctx.font='11px sans-serif';ctx.fillText('No backing track generated yet',12,42);return;}
  const data=buffer.getChannelData(0),step=Math.max(1,Math.floor(data.length/width)),middle=height/2;
  ctx.fillStyle=canvas.id==='vocalWaveform'?'#ffd83d':'#00d28a';
  for(let x=0;x<width;x++){let peak=0;for(let i=0;i<step;i++){const value=Math.abs(data[x*step+i]||0);if(value>peak)peak=value;}const bar=Math.max(1,peak*middle*.9);ctx.fillRect(x,middle-bar,1.2,bar*2);}
}
$('trimStart').addEventListener('input',()=>{
  const value=Number($('trimStart').value);
  trimStartSeconds=Math.min(value,Math.max(0,trimEndSeconds-.25));
  updateEditorReadouts();
});
$('trimEnd').addEventListener('input',()=>{
  const value=Number($('trimEnd').value);
  trimEndSeconds=Math.max(value,trimStartSeconds+.25);
  updateEditorReadouts();
});
['fadeIn','fadeOut'].forEach(id=>$(id).addEventListener('input',updateEditorReadouts));
$('resetTrimBtn').addEventListener('click',()=>{
  if(!vocalBuffer)return;
  trimStartSeconds=0;trimEndSeconds=vocalBuffer.duration;
  $('fadeIn').value='0';$('fadeOut').value='0';
  $('muteVoice').checked=false;$('muteBacking').checked=false;
  $('voicePan').value='0';$('backPan').value='0';
  updateEditorReadouts();setStatus('Track edits reset.');
});
$('normaliseBtn').addEventListener('click',()=>{
  if(!vocalBuffer)return;
  const data=vocalBuffer.getChannelData(0);let peak=0;
  for(let i=0;i<data.length;i++)peak=Math.max(peak,Math.abs(data[i]));
  if(peak<.00001){setStatus('This vocal is silent or too quiet to normalise.');return;}
  const factor=Math.min(4,.92/peak);
  const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  const offline=new Offline(vocalBuffer.numberOfChannels,vocalBuffer.length,vocalBuffer.sampleRate);
  const source=offline.createBufferSource(),gain=offline.createGain();source.buffer=vocalBuffer;gain.gain.value=factor;
  source.connect(gain).connect(offline.destination);source.start();
  offline.startRendering().then(buffer=>{vocalBuffer=buffer;drawWaveform($('vocalWaveform'),vocalBuffer);$('analysisStatus').textContent='Vocal peak normalised locally. Review the level; this is not AI restoration.';setStatus('Vocal normalisation applied.');}).catch(error=>setStatus('Normalisation failed: '+error.message));
});
window.addEventListener('resize',()=>{if(vocalBuffer)drawWaveform($('vocalWaveform'),vocalBuffer);if(backingBuffer)drawWaveform($('backingWaveform'),backingBuffer);});


// ===== ACE-Step remote AI producer integration =====
// Connects to the documented ACE-Step REST API; the model itself runs on a remote GPU server.
function aceBase(){return $('aceServerUrl').value.trim().replace(/\/+$/,'');}
function aceHeaders(json=false){const headers={};if(json)headers['Content-Type']='application/json';const key=$('aceApiKey').value.trim();if(key)headers.Authorization='Bearer '+key;return headers;}
async function aceRequest(path,options={}){
  const base=aceBase();if(!base)throw new Error('Enter your ACE-Step server URL first.');
  const response=await fetch(base+path,{...options,headers:{...aceHeaders(false),...(options.headers||{})}});
  if(!response.ok)throw new Error('AI server returned HTTP '+response.status+'. Check the server address, API key and server logs.');
  return response;
}
$('aceConnectBtn').addEventListener('click',async()=>{
  const button=$('aceConnectBtn'),status=$('aceConnectionStatus');
  button.disabled=true;status.textContent='Checking AI server…';status.classList.remove('connected');
  try{
    const response=await aceRequest('/health');
    const data=await response.json();
    if(data.error)throw new Error(data.error);
    const modelsResponse=await aceRequest('/v1/models');
    const modelsPayload=await modelsResponse.json();
    aceLoadedModels=(modelsPayload.data?.models||[]).map(model=>String(model.name||'').toLowerCase()).filter(Boolean);
    aceConnected=aceLoadedModels.length>0;
    if(!aceConnected){
      status.textContent='Server online · no loaded music model found';
      status.classList.remove('connected');$('aceGenerateBtn').disabled=true;
      setStatus('The AI server is reachable, but no loaded music model was reported. Load a model on the server.');
    }else{
      status.textContent='Connected · '+aceLoadedModels.join(', ');
      status.classList.add('connected');
      updateAceGenerateAvailability();
      setStatus('ACE-Step server connected. Complete, Lego and Extract require the Base model; Cover and Repaint work with other supported models.');
    }
  }catch(error){aceConnected=false;aceLoadedModels=[];$('aceGenerateBtn').disabled=true;status.textContent=error.message;setStatus('AI connection failed: '+error.message);}
  finally{button.disabled=false;}
});
$('aceServerUrl').addEventListener('input',()=>{aceConnected=false;aceLoadedModels=[];$('aceGenerateBtn').disabled=true;$('aceConnectionStatus').textContent='Connection not tested';$('aceConnectionStatus').classList.remove('connected');});
$('aceApiKey').addEventListener('input',()=>{aceConnected=false;aceLoadedModels=[];$('aceGenerateBtn').disabled=true;$('aceConnectionStatus').textContent='Connection not tested';$('aceConnectionStatus').classList.remove('connected');});
async function generateWithAceStep(){
  if(!vocalBuffer)throw new Error('Record or upload your vocal first.');
  if(!aceBase())throw new Error('Connect an ACE-Step server first.');
  const task=$('aceTaskType').value;
  const layers=[...$('aceLayers').selectedOptions].map(option=>option.value);
  const target=$('aceTrackName').value;
  if(task==='complete'&&!layers.length)throw new Error('Select at least one accompaniment layer.');
  const prompt=$('acePrompt').value.trim()||'Create a musical accompaniment around the uploaded lead vocal. Keep the original lead vocal and do not add a new lead singer.';
  let instruction=prompt;
  if(task==='complete')instruction='Complete the input vocal track with '+layers.join(', ')+'. Generate instrumental accompaniment only; preserve and support the original lead vocal. '+prompt;
  if(task==='lego')instruction='Generate the '+target+' track based on the uploaded audio context: '+prompt;
  if(task==='extract')instruction='Extract and isolate the '+target+' track from the uploaded audio.';
  if(task==='repaint')instruction='Regenerate the selected section of the uploaded audio while preserving the rest of the song: '+prompt;
  if(task==='cover')instruction='Restyle the uploaded recording while preserving its musical structure: '+prompt;
  const form=new FormData();
  form.append('task_type',task);
  form.append('src_audio',wavBlob(vocalBuffer),'izwi-jam-source.wav');
  form.append('instruction',instruction);
  if(task==='complete')form.append('complete_track_classes',JSON.stringify(layers));
  if(task==='lego'||task==='extract')form.append('track_name',target);
  form.append('caption',prompt);
  form.append('audio_format','wav');
  form.append('bpm',String(Number($('bpm').value)));
  form.append('key_scale',$('key').value+' Major');
  form.append('thinking','false');
  form.append('inference_steps','8');
  if(task==='repaint'){
    const repaintStart=Math.max(0,Number($('aceRepaintStart').value)||0);
    const repaintEnd=Number($('aceRepaintEnd').value);
    if(repaintEnd!==-1&&repaintEnd<=repaintStart)throw new Error('Section end must be after section start, or use -1 for the end of the song.');
    form.append('repainting_start',String(repaintStart));
    form.append('repainting_end',String(repaintEnd));
  }
  if(task==='cover')form.append('audio_cover_strength','0.85');
  setStatus('Uploading your vocal securely to the connected AI server…');
  const submitted=await aceRequest('/release_task',{method:'POST',body:form});
  const payload=await submitted.json();
  if(payload.error)throw new Error(payload.error);
  const taskId=payload.data?.task_id;
  if(!taskId)throw new Error('AI server did not return a task ID.');
  let completed=null;
  for(let attempt=0;attempt<180;attempt++){
    await new Promise(resolve=>setTimeout(resolve,3000));
    const response=await aceRequest('/query_result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task_id_list:[taskId]})});
    const result=await response.json();
    if(result.error)throw new Error(result.error);
    const job=result.data?.[0];
    if(!job)continue;
    if(job.status===2)throw new Error(job.error||'The AI server could not complete this generation.');
    if(job.status===1){
      let parsed=job.result;
      if(typeof parsed==='string'){try{parsed=JSON.parse(parsed);}catch(_){throw new Error('AI result could not be read.');}}
      completed=Array.isArray(parsed)?parsed[0]:parsed;
      break;
    }
    setStatus('AI producer is arranging your track… '+Math.min(99,Math.round((attempt+1)/180*100))+'%');
  }
  if(!completed?.file)throw new Error('AI generation timed out. The server may still be processing; please try again later.');
  setStatus('Downloading your AI-produced track…');
  const audioResponse=await aceRequest(completed.file.startsWith('http')?new URL(completed.file).pathname+new URL(completed.file).search:completed.file);
  const blob=await audioResponse.blob();
  const ctx=await unlockAudio();
  aceGeneratedBuffer=await ctx.decodeAudioData(await blob.arrayBuffer());
  if(aceGeneratedUrl)URL.revokeObjectURL(aceGeneratedUrl);
  aceGeneratedUrl=URL.createObjectURL(blob);
  $('aceResultAudio').src=aceGeneratedUrl;
  $('aceDownloadLink').href=aceGeneratedUrl;
  $('aceResultPanel').hidden=false;
  if(task==='complete'||task==='lego'||task==='extract'){
    if(task==='lego'&&backingBuffer)backingBuffer=await combineBackingLayers(backingBuffer,aceGeneratedBuffer);
    else backingBuffer=aceGeneratedBuffer;
    drawWaveform($('backingWaveform'),backingBuffer);
    $('backingTrackTime').textContent=durationText(backingBuffer.duration);
    $('playBtn').disabled=false;$('exportBtn').disabled=false;
  }
  try{await saveSongToLibrary(blob);}catch(error){console.warn('Could not save AI production to song library',error);}
  setStatus(task==='complete'?'AI accompaniment generated and loaded as your backing track. Play it with your original vocal or export the mix.':task==='lego'?'AI instrument layer generated and loaded as your backing track.':task==='extract'?'AI stem extracted and loaded as your backing track.':'AI-produced version is ready to listen to and download.');
}
$('aceGenerateBtn').addEventListener('click',async()=>{
  const button=$('aceGenerateBtn');button.disabled=true;button.textContent='AI PRODUCER IS WORKING…';
  try{await generateWithAceStep();}
  catch(error){console.error(error);setStatus('AI producer could not finish: '+(error.message||'Unknown error'));}
  finally{button.disabled=false;button.textContent='✦ GENERATE WITH AI PRODUCER';}
});

function updateAceGenerateAvailability(){
  const task=$('aceTaskType').value;
  const needsBase=['complete','lego','extract'].includes(task);
  const hasBase=aceLoadedModels.some(name=>name.includes('base'));
  const allowed=aceConnected&&(!needsBase||hasBase);
  $('aceGenerateBtn').disabled=!allowed||!vocalBuffer;
  if(aceConnected&&needsBase&&!hasBase)$('aceConnectionStatus').textContent='Connected · this task requires acestep-v15-base';
}
$('aceTaskType').addEventListener('change',updateAceGenerateAvailability);

async function combineBackingLayers(existingBuffer,newLayer){
  const sampleRate=existingBuffer.sampleRate;
  const length=Math.ceil(Math.max(existingBuffer.duration,newLayer.duration)*sampleRate);
  const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  const offline=new Offline(2,length,sampleRate);
  [existingBuffer,newLayer].forEach(buffer=>{
    const source=offline.createBufferSource(),gain=offline.createGain();
    source.buffer=buffer;gain.gain.value=.72;source.connect(gain).connect(offline.destination);source.start();
  });
  return normalizeBackingBuffer(await offline.startRendering(),.88);
}

const openAiProducerButton=$('openAiProducerBtn');
const closeAiProducerButton=$('closeAiProducerBtn');
const aiProducerModal=$('aiProducerModal');
if(openAiProducerButton&&aiProducerModal){
  openAiProducerButton.addEventListener('click',()=>{
    const frame=$('aiProducerFrame');
    if(!frame.src)frame.src='https://ace-music-ace-step-v1-5.hf.space/';
    aiProducerModal.hidden=false;
    document.body.classList.add('ai-producer-open');
  });
}
if(closeAiProducerButton&&aiProducerModal){
  closeAiProducerButton.addEventListener('click',()=>{
    aiProducerModal.hidden=true;
    document.body.classList.remove('ai-producer-open');
  });
}
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&aiProducerModal&&!aiProducerModal.hidden){
    aiProducerModal.hidden=true;
    document.body.classList.remove('ai-producer-open');
  }
});
