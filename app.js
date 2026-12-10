const $ = id => document.getElementById(id);

let vocalBuffer = null;
let backingBuffer = null;
let vocalUrl = null;
let audioCtx = null;
let backingSource = null;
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
  $('mixStatus').textContent = message;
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
    $('exportBtn').disabled = true;
    $('playBtn').disabled = false;
    $('fileInfo').hidden = false;
    $('analyseBtn').disabled = false;
    $('enhanceBtn').disabled = false;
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

async function previewInstrument(name) {
  try {
    const ctx = await unlockAudio();
    const now = ctx.currentTime + 0.04;
    const root = midiHz(60);
    if (name === 'piano') {
      [0, 4, 7].forEach((step, index) => addTone(ctx, ctx.destination, root * Math.pow(2, step / 12), now + index * 0.16, 1.05, 'triangle', 0.22));
    } else if (name === 'guitar') {
      [0, 7, 12, 7].forEach((step, index) => addTone(ctx, ctx.destination, root * Math.pow(2, step / 12), now + index * 0.13, 0.72, 'sawtooth', 0.10));
    } else if (name === 'bass') {
      [0, 0, 7].forEach((step, index) => addTone(ctx, ctx.destination, midiHz(40 + step), now + index * 0.25, 0.30, 'sine', 0.26));
    } else if (name === 'marimba') {
      [0, 4, 7, 12].forEach((step, index) => addTone(ctx, ctx.destination, root * Math.pow(2, step / 12), now + index * 0.19, 0.52, 'sine', 0.22));
    } else if (name === 'custom') {
      if (customInstrument) [0,4,7,12].forEach((n,i)=>playRecipeTone(ctx,ctx.destination,root*Math.pow(2,n/12),now+i*.17,.85,customInstrument,.17));
      else { $('builderStatus').textContent='Build your custom instrument first, then select My sound.'; }
    } else if (name === 'drums') {
      for (let beat = 0; beat < 4; beat++) {
        const at = now + beat * 0.24;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(110, at);
        osc.frequency.exponentialRampToValueAtTime(38, at + 0.13);
        gain.gain.setValueAtTime(0.48, at);
        gain.gain.exponentialRampToValueAtTime(0.001, at + 0.15);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.16);
      }
    }
  } catch (error) {
    console.error(error);
    setStatus('Tap the instrument again to enable sound in your browser.');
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


async function previewSelectedStyle() {
  const button=$('previewStyleBtn');
  try {
    button.disabled=true; button.textContent='Preparing preview…';
    const ctx=await unlockAudio();
    const bpm=Number($('bpm').value), beat=60/bpm, genre=$('genre').value;
    const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
    if(!Offline) throw new Error('Offline audio is not supported in this browser.');
    const offline=new Offline(2,Math.ceil(8*beat*ctx.sampleRate),ctx.sampleRate);
    const key=noteMap[$('key').value], progression=progressions[Number($('progression').value)]||progressions[0];
    const groove={afropop:{kick:[0,2],snare:[1,3],hat:[.5,1.5,2.5,3.5]},soul:{kick:[0,2.5],snare:[1,3],hat:[1,3]},amapiano:{kick:[0,2.75],snare:[2],hat:[.5,1.5,2.5,3,3.5]},hiphop:{kick:[0,2.5],snare:[2],hat:[0,1,2,3]},gospel:{kick:[0,2],snare:[1,3],hat:[.5,1.5,2.5,3.5]},acoustic:{kick:[0],snare:[2],hat:[1,3]}}[genre];
    for(let bar=0;bar<2;bar++){
      const chord=progression[bar%progression.length], root=48+key+chord.root, tones=chord.quality==='min'?[0,3,7]:[0,4,7], at=bar*4*beat;
      const styleGain=genre==='amapiano'?.18:genre==='hiphop'?.13:.10;
      if(genre==='gospel'||genre==='soul'){
        tones.forEach((n,i)=>addTone(offline,offline.destination,midiHz(root+n+12),at,beat*3.7,'triangle',styleGain*.55));
        [0,2].forEach(n=>addTone(offline,offline.destination,midiHz(root-12+n),at+n*beat,beat*.8,'sine',.14));
      } else if(genre==='acoustic'){
        [0,1,2,3].forEach((n)=>tones.forEach((t,k)=>addTone(offline,offline.destination,midiHz(root+t+12),at+n*beat+k*.025,beat*.38,'triangle',.045)));
      } else {
        [0,2].forEach(n=>tones.forEach(t=>addTone(offline,offline.destination,midiHz(root+t+12),at+n*beat,beat*.75,'triangle',.06)));
      }
      groove.kick.forEach(n=>addDrumHit(offline,at+n*beat,'kick'));
      groove.snare.forEach(n=>addDrumHit(offline,at+n*beat,'snare'));
      groove.hat.forEach(n=>addDrumHit(offline,at+n*beat,'hat'));
      if(genre==='amapiano') [0,1.5,2.75].forEach(n=>addTone(offline,offline.destination,midiHz(root-12),at+n*beat,beat*.55,'sine',.25));
      else if(genre==='hiphop') [0,2.5].forEach(n=>addTone(offline,offline.destination,midiHz(root-12),at+n*beat,beat*.9,'sine',.20));
      else [0,2].forEach(n=>addTone(offline,offline.destination,midiHz(root-12),at+n*beat,beat*.8,'sine',.15));
    }
    const demo=await offline.startRendering();
    const source=ctx.createBufferSource(), gain=ctx.createGain();
    source.buffer=demo;gain.gain.value=.85;source.connect(gain).connect(ctx.destination);source.start();
    setStatus('Previewing '+$('genre').selectedOptions[0].text+'. Adjust the style, tempo or key and preview again.');
  } catch(error) {
    console.error(error);setStatus('Style preview failed: '+(error.message||'audio is unavailable.'));
  } finally {button.disabled=false;button.textContent='▶ Preview selected style';}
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

$('generateBtn').addEventListener('click', async () => {
  if (!vocalBuffer) {
    setStatus('Record or upload your vocals first. You can tap Preview selected style to hear a demo without vocals.');
    return;
  }
  const selected = [...document.querySelectorAll('.instrument input:checked')].map(input => input.value).filter(value => value !== 'custom' || Boolean(customInstrument));
  if (!selected.length) {
    setStatus('Choose at least one instrument before creating your backing track.');
    return;
  }
  try {
    stopAll();
    setStatus('Creating your backing track on this device…');
    const bpm = Number($('bpm').value);
    const genre = $('genre') ? $('genre').value : 'afropop';
    const groove = {afropop:{kick:[0,2],snare:[1,3],hat:[.5,1.5,2.5,3.5]},soul:{kick:[0,2.5],snare:[1,3],hat:[1,3]},amapiano:{kick:[0,2.75],snare:[2],hat:[.5,1.5,2.5,3,3.5]},hiphop:{kick:[0,2.5],snare:[2],hat:[0,1,2,3]},gospel:{kick:[0,2],snare:[1,3],hat:[.5,1.5,2.5,3.5]},acoustic:{kick:[0],snare:[2],hat:[1,3]}}[genre] || {kick:[0,2],snare:[1,3],hat:[.5,1.5,2.5,3.5]};
    const beat = 60 / bpm;
    const barLength = beat * 4;
    const bars = Math.ceil(vocalBuffer.duration / barLength);
    const length = Math.ceil((bars * barLength + 0.2) * 44100);
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Offline) throw new Error('Offline audio is not supported in this browser.');
    const offline = new Offline(2, length, 44100);
    const keyOffset = noteMap[$('key').value];
    const progression = progressions[Number($('progression').value)] || progressions[0];
    const chordTones = quality => quality === 'min' ? [0, 3, 7] : [0, 4, 7];

    for (let barIndex = 0; barIndex < bars; barIndex++) {
      const chord = progression[barIndex % progression.length];
      const start = barIndex * barLength;
      const chordRoot = 48 + keyOffset + chord.root;
      const tones = chordTones(chord.quality);

      if (selected.includes('piano')) {
        for (let beatIndex = 0; beatIndex < 4; beatIndex++) {
          const at = start + beatIndex * beat;
          tones.forEach((tone, index) => {
            addTone(offline, offline.destination, midiHz(chordRoot + tone + (index === 2 ? 12 : 0)), at, beat * 0.82, 'triangle', 0.055);
          });
        }
      }
      if (selected.includes('guitar')) {
        for (let beatIndex = 0; beatIndex < 4; beatIndex++) {
          const at = start + beatIndex * beat;
          const strum = beatIndex % 2 === 0 ? [0, 1, 2] : [2, 1, 0];
          strum.forEach((toneIndex, strumIndex) => {
            addTone(offline, offline.destination, midiHz(chordRoot + tones[toneIndex] + 12), at + strumIndex * 0.025, beat * 0.42, 'triangle', 0.025);
          });
        }
      }
      if (selected.includes('bass')) {
        const bassSteps = genre === 'amapiano' ? [0, 1.5, 2.75] : genre === 'soul' ? [0, 1.5, 2, 3] : genre === 'gospel' ? [0, 2, 3] : genre === 'acoustic' ? [0, 2] : genre === 'hiphop' ? [0, 2.5] : [0, 2];
        bassSteps.forEach((step, index) => {
          const note = genre === 'amapiano' && index === 1 ? chordRoot - 5 : chordRoot - 12;
          addTone(offline, offline.destination, midiHz(note), start + step * beat, beat * (genre === 'amapiano' ? 0.52 : 0.82), 'sine', genre === 'amapiano' ? 0.25 : 0.19);
        });
      }
      if (selected.includes('custom') && customInstrument) {
        const customNotes = customInstrument.family === 'bass' ? [chordRoot - 12, chordRoot - 5, chordRoot - 12, chordRoot + 2] :
          customInstrument.family === 'drum' ? [chordRoot - 24, chordRoot - 24, chordRoot - 24, chordRoot - 24] :
          [chordRoot, chordRoot + tones[1], chordRoot + tones[2] + 12, chordRoot + 12];
        customNotes.forEach((note, index) => playRecipeTone(offline, offline.destination, midiHz(note), start + index * beat, beat * .72, customInstrument, customInstrument.family === 'bass' ? .22 : .12));
      }
      if (selected.includes('marimba')) {
        for (let beatIndex = 0; beatIndex < 4; beatIndex++) {
          const tone = tones[beatIndex % tones.length] + 12;
          addTone(offline, offline.destination, midiHz(chordRoot + tone), start + beatIndex * beat + beat * 0.5, beat * 0.32, 'sine', 0.075);
        }
      }
      if (selected.includes('drums')) {
        groove.kick.forEach(step => addDrumHit(offline, start + step * beat, 'kick'));
        groove.snare.forEach(step => addDrumHit(offline, start + step * beat, 'snare'));
        groove.hat.forEach(step => addDrumHit(offline, start + step * beat, 'hat'));
      }
    }

    backingBuffer = await offline.startRendering();
    $('exportBtn').disabled = false;
    $('playBtn').disabled = false;
    setStatus('Backing track created! Press Play mix to hear your voice with the instruments, or Export WAV to save it.');
  } catch (error) {
    console.error(error);
    setStatus('The backing track could not be created. Try a shorter recording and fewer instruments.');
  }
});

$('playBtn').addEventListener('click', async () => {
  if (!vocalBuffer) {
    setStatus('Record or upload your vocals first.');
    return;
  }
  try {
    stopAll();
    const ctx = await unlockAudio();
    $('vocalAudio').volume = Number($('voiceLevel').value) / 100;
    $('vocalAudio').currentTime = 0;
    await $('vocalAudio').play();
    if (backingBuffer) {
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = backingBuffer;
      gain.gain.value = Number($('backLevel').value) / 100;
      source.connect(gain).connect(ctx.destination);
      source.start();
      backingSource = source;
      backingPlaybackGain = gain;
      backingSource.onended = () => { backingSource = null; backingPlaybackGain = null; };
    }
    setStatus(backingBuffer ? 'Playing your vocal and backing track together.' : 'Playing your vocal recording. Create a backing track to add instruments.');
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
  if (!vocalBuffer || !backingBuffer) return;
  try {
    setStatus('Mixing your song and preparing the WAV file…');
    const length = Math.max(vocalBuffer.length, backingBuffer.length);
    const offline = new OfflineAudioContext(2, length, vocalBuffer.sampleRate);
    const vocalSource = offline.createBufferSource();
    const backingTrackSource = offline.createBufferSource();
    const vocalGain = offline.createGain();
    const backingGain = offline.createGain();
    vocalSource.buffer = vocalBuffer;
    backingTrackSource.buffer = backingBuffer;
    vocalGain.gain.value = Number($('voiceLevel').value) / 100;
    backingGain.gain.value = Number($('backLevel').value) / 100;
    vocalSource.connect(vocalGain).connect(offline.destination);
    backingTrackSource.connect(backingGain).connect(offline.destination);
    vocalSource.start();
    backingTrackSource.start();
    const mixed = await offline.startRendering();
    const blob = wavBlob(mixed);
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
