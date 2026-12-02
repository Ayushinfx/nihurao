const form = document.querySelector('#predict-form');
const result = document.querySelector('#result');
const fields = {
  attendance: document.querySelector('#attendance'),
  study: document.querySelector('#study'),
  previous: document.querySelector('#previous'),
  support: document.querySelector('#support'),
};

function syncRange(numberInput, rangeInput) {
  const update = (source, target) => {
    const min = Number(target.min);
    const max = Number(target.max);
    const value = Math.max(min, Math.min(max, Number(source.value) || min));
    target.value = value;
    target.style.setProperty('--progress', `${((value - min) / (max - min)) * 100}%`);
  };
  numberInput.addEventListener('input', () => update(numberInput, rangeInput));
  rangeInput.addEventListener('input', () => update(rangeInput, numberInput));
  update(numberInput, rangeInput);
}

syncRange(fields.attendance, document.querySelector('#attendance-range'));
syncRange(fields.study, document.querySelector('#study-range'));

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;

  const attendance = Math.min(30, Math.max(0, Number(fields.attendance.value)));
  const study = Math.min(40, Math.max(0, Number(fields.study.value)));
  const previous = Math.min(100, Math.max(0, Number(fields.previous.value)));
  const supportBoost = { limited: 0, some: 2, regular: 4 }[fields.support.value];
  const attendanceBoost = (attendance / 30) * 14;
  const studyBoost = Math.min(study, 20) * 0.55;
  const estimate = Math.round(Math.min(98, Math.max(20, previous * 0.72 + attendanceBoost + studyBoost + supportBoost)));

  document.querySelector('#result-number').textContent = estimate;
  document.querySelector('#result-copy').textContent = attendance >= 25
    ? 'Steady attendance is building a great foundation.'
    : study >= 12
      ? 'Dedicated study time is adding up to real progress.'
      : 'A small check-in could help uncover the next bright spot.';
  result.hidden = false;
  result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

document.querySelector('#close-result').addEventListener('click', () => {
  result.hidden = true;
});

const supportForm = document.querySelector('#support-form');
const issueInput = document.querySelector('#student-issue');
const voiceButton = document.querySelector('#voice-input');
const voiceStatus = document.querySelector('#voice-status');
const chatStatus = document.querySelector('#chat-status');
const chatLog = document.querySelector('#chat-log');
const sendButton = document.querySelector('#send-message');
const retryButton = document.querySelector('#retry-chat');
const readReplyButton = document.querySelector('#read-reply');
const conversation = [];
let lastReply = '';
let audioContext;
let audioSource;
let audioProcessor;
let audioMute;
let audioStream;
let audioChunks = [];
let audioFrameCount = 0;
let recordingTimeout;

fetch('/api/health')
  .then((response) => {
    if (!response.ok) throw new Error('The server could not check AI status.');
    return response.json();
  })
  .then((status) => {
    chatStatus.textContent = status.configured
      ? `Sarvam is configured: ${status.chatModel} for chat and ${status.sttModel} for transcription.`
      : 'Sarvam is not configured yet. Add SARVAM_API_KEY on the server, then restart it.';
  })
  .catch(() => {
    chatStatus.textContent = 'Could not reach the AI server. Start it with npm start and try again.';
  });

function addChatMessage(role, text) {
  const message = document.createElement('div');
  message.className = `chat-message ${role === 'user' ? 'user-message' : 'assistant-message'}`;
  const speaker = document.createElement('span');
  speaker.className = 'chat-speaker';
  speaker.textContent = role === 'user' ? 'YOU' : 'LITTLE WINS GUIDE';
  const content = document.createElement('p');
  content.textContent = text;
  message.append(speaker, content);
  chatLog.append(message);
  chatLog.scrollTop = chatLog.scrollHeight;
  return message;
}

function setRecordingState(isRecording) {
  voiceButton.setAttribute('aria-pressed', String(isRecording));
  voiceButton.classList.toggle('is-listening', isRecording);
  voiceButton.innerHTML = isRecording
    ? '<span aria-hidden="true">●</span> Stop recording'
    : '<span aria-hidden="true">●</span> Record voice';
}

async function stopRecording() {
  window.clearTimeout(recordingTimeout);
  if (!audioContext || !audioProcessor) return;

  const context = audioContext;
  const frameCount = audioFrameCount;
  const chunks = audioChunks;
  const sampleRate = context.sampleRate;
  disconnectAudioCapture();

  let audioBuffer;
  let captureError;
  try {
    if (frameCount) {
      audioBuffer = context.createBuffer(1, frameCount, sampleRate);
      const samples = audioBuffer.getChannelData(0);
      let offset = 0;
      for (const chunk of chunks) {
        samples.set(chunk, offset);
        offset += chunk.length;
      }
    }
  } catch (error) {
    captureError = error;
  }

  setRecordingState(false);
  try {
    await context.close();
  } catch (error) {
    captureError = captureError || error;
  }
  if (captureError) {
    voiceStatus.textContent = captureError.message || 'Could not prepare the recording. Try again.';
  } else if (!audioBuffer) {
    voiceStatus.textContent = 'No audio was recorded. Try again or type your message.';
  } else {
    await transcribeAudio(audioBuffer);
  }
}

function disconnectAudioCapture() {
  if (audioProcessor) {
    audioProcessor.onaudioprocess = null;
    audioProcessor.disconnect();
  }
  if (audioSource) audioSource.disconnect();
  if (audioMute) audioMute.disconnect();
  if (audioStream) audioStream.getTracks().forEach((track) => track.stop());
  audioProcessor = null;
  audioSource = null;
  audioMute = null;
  audioStream = null;
  audioContext = null;
  audioChunks = [];
  audioFrameCount = 0;
}

function createWavBlob(audioBuffer) {
  const sampleRate = 16000;
  const frameCount = Math.ceil(audioBuffer.duration * sampleRate);
  const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineContext || frameCount < 1) {
    throw new Error('Audio conversion is not supported in this browser.');
  }

  const offlineContext = new OfflineContext(1, frameCount, sampleRate);
  const source = offlineContext.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(offlineContext.destination);
  source.start();

  return offlineContext.startRendering().then((resampled) => {
    const samples = resampled.getChannelData(0);
    const dataLength = samples.length * 2;
    const wav = new ArrayBuffer(44 + dataLength);
    const view = new DataView(wav);
    const writeText = (offset, text) => {
      for (let index = 0; index < text.length; index += 1) {
        view.setUint8(offset + index, text.charCodeAt(index));
      }
    };

    writeText(0, 'RIFF');
    view.setUint32(4, 36 + dataLength, true);
    writeText(8, 'WAVE');
    writeText(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeText(36, 'data');
    view.setUint32(40, dataLength, true);

    for (let index = 0; index < samples.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, samples[index]));
      view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    }

    return new Blob([wav], { type: 'audio/wav' });
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      const dataUrl = String(reader.result);
      resolve(dataUrl.slice(dataUrl.indexOf(',') + 1));
    });
    reader.addEventListener('error', () => reject(new Error('Could not read the recorded audio.')));
    reader.readAsDataURL(blob);
  });
}

async function transcribeAudio(audioBuffer) {
  voiceButton.disabled = true;
  voiceStatus.textContent = 'Transcribing and detecting the spoken language…';

  try {
    const wav = await createWavBlob(audioBuffer);

    if (wav.size > 1500000) {
      throw new Error('This recording is too large. Try a shorter voice message.');
    }

    const response = await fetch('/api/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64: await blobToBase64(wav), mimeType: 'audio/wav' }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not transcribe this recording.');
    if (typeof data.transcript !== 'string' || !data.transcript.trim()) {
      throw new Error('No speech was detected. Try again or type your message.');
    }

    const existingText = issueInput.value.trim();
    issueInput.value = `${existingText}${existingText ? ' ' : ''}${data.transcript.trim()}`;
    issueInput.focus();
    const detectedLanguage = data.languageCode ? ` (${data.languageCode})` : '';
    voiceStatus.textContent = `Transcript added${detectedLanguage}. Review or edit it, then send it to your guide.`;
  } catch (error) {
    voiceStatus.textContent = error instanceof TypeError
      ? 'Could not reach the app server. Make sure npm start is running, then try again.'
      : error.message || 'Transcription failed. Try again or type your message.';
  } finally {
    voiceButton.disabled = false;
  }
}

async function startRecording() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!navigator.mediaDevices?.getUserMedia || !AudioContext) {
    voiceStatus.textContent = 'Audio recording is not supported in this browser. You can type your message instead.';
    return;
  }

  try {
    audioContext = new AudioContext();
    if (!audioContext.createScriptProcessor) {
      throw new Error('Audio recording is not supported in this browser. You can type your message instead.');
    }
    await audioContext.resume();
    audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioSource = audioContext.createMediaStreamSource(audioStream);
    audioProcessor = audioContext.createScriptProcessor(4096, 1, 1);
    audioMute = audioContext.createGain();
    audioMute.gain.value = 0;
    audioChunks = [];
    audioFrameCount = 0;
    audioProcessor.onaudioprocess = (event) => {
      const samples = event.inputBuffer.getChannelData(0);
      audioChunks.push(new Float32Array(samples));
      audioFrameCount += samples.length;
    };
    audioSource.connect(audioProcessor);
    audioProcessor.connect(audioMute);
    audioMute.connect(audioContext.destination);
    setRecordingState(true);
    voiceStatus.textContent = 'Recording… speak in your language. Select Stop recording when finished (25 seconds max).';
    recordingTimeout = window.setTimeout(stopRecording, 25000);
  } catch (error) {
    const context = audioContext;
    disconnectAudioCapture();
    if (context && context.state !== 'closed') {
      context.close().catch((closeError) => console.error('Could not close the audio recorder.', closeError));
    }
    setRecordingState(false);
    voiceStatus.textContent = error.name === 'NotAllowedError'
      ? 'Microphone access was blocked. Allow it in browser settings, or type your message.'
      : error.name === 'NotFoundError'
        ? 'No microphone was found. Connect one or type your message.'
        : error.message || 'Recording could not start. Check your microphone and try again.';
  }
}

voiceButton.addEventListener('click', () => {
  if (voiceButton.getAttribute('aria-pressed') === 'true') {
    stopRecording();
  } else {
    startRecording();
  }
});

if (
  !navigator.mediaDevices?.getUserMedia
  || !(window.AudioContext || window.webkitAudioContext)
) {
  voiceButton.disabled = true;
  voiceStatus.textContent = 'Audio recording is not supported in this browser. You can still type your message.';
}

async function requestGuideReply() {
  sendButton.disabled = true;
  retryButton.hidden = true;
  chatStatus.textContent = 'Your guide is thinking…';

  try {
    const messages = conversation.slice(-16);
    while (messages.length && messages[0].role !== 'user') messages.shift();
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages }),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'The AI guide could not reply. Please try again.');
    }
    if (typeof data.reply !== 'string' || !data.reply.trim()) {
      throw new Error('The AI guide returned an empty reply. Please try again.');
    }

    lastReply = data.reply.trim();
    conversation.push({ role: 'model', content: lastReply });
    addChatMessage('model', lastReply);
    chatStatus.textContent = '';
  } catch (error) {
    chatStatus.textContent = error instanceof TypeError
      ? 'Can’t reach the app server. Start it with npm start, keep that terminal open, then try again.'
      : error.message || 'Could not reach the AI guide. Check your connection and try again.';
    retryButton.hidden = false;
  } finally {
    sendButton.disabled = false;
    issueInput.focus();
  }
}

supportForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const message = issueInput.value.trim();
  if (!message) {
    issueInput.setCustomValidity('Write or say a little about what is happening first.');
    supportForm.reportValidity();
    return;
  }
  issueInput.setCustomValidity('');
  if (message.length > 1200) {
    chatStatus.textContent = 'Please keep each message under 1,200 characters.';
    return;
  }

  conversation.push({ role: 'user', content: message });
  addChatMessage('user', message);
  issueInput.value = '';
  await requestGuideReply();
});

issueInput.addEventListener('input', () => issueInput.setCustomValidity(''));

retryButton.addEventListener('click', requestGuideReply);

function speakLastReply() {
  if (!lastReply || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(lastReply);
  utterance.lang = navigator.language || 'en-US';
  window.speechSynthesis.speak(utterance);
}

if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
  readReplyButton.disabled = true;
  readReplyButton.title = 'Spoken replies are not supported in this browser.';
}

readReplyButton.addEventListener('click', () => {
  if (!lastReply) {
    chatStatus.textContent = 'Send a message first, then you can listen to the reply.';
    return;
  }
  speakLastReply();
});
