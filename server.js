const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = __dirname;
const MAX_TRANSCRIPTION_AUDIO_BYTES = 1500000;
const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/support.css': ['support.css', 'text/css; charset=utf-8'],
};
const SYSTEM_INSTRUCTION = `You are Little Wins, a warm, thoughtful AI guide for students. Have a real conversation: listen to what the student says, reflect it briefly, ask at most one useful follow-up question when more context would help, and otherwise offer a small, realistic next step. Use clear, age-appropriate language and keep replies concise. Reply in the language the student used unless they ask for another language. Do not claim to be human, a therapist, or a school official. Do not diagnose or request identifying or sensitive details such as full name, address, school, passwords, or contact information. Respect the student's agency; don't shame, pressure, or promise secrecy. For ordinary school challenges, help them reason through options rather than just giving answers. Encourage talking with a trusted adult, teacher, or school counselor when a problem is serious or persistent. If they mention suicide, self-harm, abuse, bullying, immediate danger, or being unsafe, respond with care, encourage them to tell a trusted adult in person now, and advise seeking local emergency help if there is immediate danger. Do not provide harmful instructions.`;
const SARVAM_ERROR_MESSAGES = {
  400: 'Sarvam rejected the request. Check the audio or chat request settings.',
  403: 'Sarvam denied access. Check that SARVAM_API_KEY is valid and active in your Sarvam dashboard.',
  404: 'Sarvam could not find the requested API or model. Check the configured Sarvam model.',
  422: 'Sarvam could not process this request. Check the audio format or request settings.',
  429: 'Sarvam quota or credits are exhausted. Check usage and credits in your Sarvam dashboard.',
  503: 'Sarvam is temporarily unavailable. Please try again in a moment.',
};

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

function readJsonBody(request, maxLength = 40000) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooLarge = false;
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > maxLength) {
        tooLarge = true;
        body = '';
      }
    });
    request.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('Request is too large.'), { status: 413 }));
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }));
      }
    });
    request.on('error', reject);
  });
}

function validateMessages(payload) {
  if (!payload || !Array.isArray(payload.messages) || payload.messages.length < 1 || payload.messages.length > 16) {
    return 'Send between 1 and 16 chat messages.';
  }
  const firstMessage = payload.messages[0];
  const lastMessage = payload.messages[payload.messages.length - 1];
  if (!firstMessage || firstMessage.role !== 'user' || !lastMessage || lastMessage.role !== 'user') {
    return 'Chat history must start and end with a student message.';
  }
  for (const message of payload.messages) {
    if (!message || !['user', 'model'].includes(message.role) || typeof message.content !== 'string') {
      return 'Each chat message needs a valid role and text.';
    }
    if (!message.content.trim() || message.content.length > 1200) {
      return 'Each chat message must contain 1 to 1,200 characters.';
    }
  }
  return null;
}

function getProviderConfig(options = {}) {
  return {
    apiKey: options.apiKey === undefined ? process.env.SARVAM_API_KEY : options.apiKey,
    chatModel: options.chatModel || process.env.SARVAM_CHAT_MODEL || 'sarvam-105b-conversations',
    sttModel: options.sttModel || process.env.SARVAM_STT_MODEL || 'saaras:v4',
    fetchImpl: options.fetchImpl || fetch,
  };
}

function createServer(options = {}) {
  const { apiKey, chatModel, sttModel, fetchImpl } = getProviderConfig(options);
  const root = options.staticRoot || ROOT;

  return http.createServer((request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'microphone=(self)');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");

    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/api/health') {
      sendJson(response, 200, { configured: Boolean(apiKey), chatModel, sttModel });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/chat') {
      handleChatRequest(request, response, { apiKey, chatModel, fetchImpl });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/transcribe') {
      handleTranscriptionRequest(request, response, { apiKey, sttModel, fetchImpl });
      return;
    }

    const staticFile = STATIC_FILES[url.pathname];
    if ((request.method !== 'GET' && request.method !== 'HEAD') || !staticFile) {
      sendJson(response, 404, { error: 'Page not found.' });
      return;
    }

    const filePath = path.join(root, staticFile[0]);
    fs.readFile(filePath, (error, content) => {
      if (error) {
        sendJson(response, 500, { error: 'The page could not be loaded.' });
        return;
      }
      response.writeHead(200, {
        'Content-Type': staticFile[1],
        'Cache-Control': 'no-store',
      });
      response.end(request.method === 'HEAD' ? undefined : content);
    });
  });
}

async function handleChatRequest(request, response, { apiKey, chatModel, fetchImpl }) {
  if (!apiKey) {
    sendJson(response, 503, { error: 'Sarvam is not configured. Set SARVAM_API_KEY on the server and restart it.' });
    return;
  }

  try {
    const payload = await readJsonBody(request);
    const validationError = validateMessages(payload);
    if (validationError) {
      sendJson(response, 400, { error: validationError });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    let sarvamResponse;
    try {
      sarvamResponse = await fetchImpl(
        'https://api.sarvam.ai/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-subscription-key': apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: chatModel,
            messages: [
              { role: 'system', content: SYSTEM_INSTRUCTION },
              ...payload.messages.map((message) => ({
                role: message.role === 'model' ? 'assistant' : 'user',
                content: message.content,
              })),
            ],
            temperature: 0.6,
            max_tokens: 700,
          }),
        },
      );
    } finally {
      clearTimeout(timeout);
    }

    if (!sarvamResponse.ok) {
      console.error(`Sarvam chat request failed with status ${sarvamResponse.status}.`);
      const error = SARVAM_ERROR_MESSAGES[sarvamResponse.status]
        || `Sarvam returned an error (${sarvamResponse.status}). Check the server connection and try again.`;
      sendJson(response, 502, { error });
      return;
    }

    const data = await sarvamResponse.json();
    const reply = data.choices?.[0]?.message?.content?.trim();
    if (!reply) {
      sendJson(response, 502, { error: 'The AI guide did not return a reply. Please try again.' });
      return;
    }
    sendJson(response, 200, { reply });
  } catch (error) {
    if (error.status) {
      sendJson(response, error.status, { error: error.message });
      return;
    }
    if (error.name === 'AbortError') {
      sendJson(response, 504, { error: 'The AI guide took too long to reply. Please try again.' });
      return;
    }
    console.error('Unable to complete Sarvam chat request.', error.message);
    sendJson(response, 502, { error: 'Could not reach the AI guide. Check the server connection and try again.' });
  }
}

function validateAudioPayload(payload) {
  if (!payload || payload.mimeType !== 'audio/wav' || typeof payload.audioBase64 !== 'string') {
    return { error: 'Send a WAV recording to transcribe.' };
  }
  if (
    payload.audioBase64.length > 2100000
    || payload.audioBase64.length % 4 !== 0
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.audioBase64)
  ) {
    return { error: 'The recording is invalid or too large. Try a shorter recording.' };
  }

  const audio = Buffer.from(payload.audioBase64, 'base64');
  if (
    audio.length < 46
    || audio.length > MAX_TRANSCRIPTION_AUDIO_BYTES
    || audio.toString('base64') !== payload.audioBase64
    || audio.toString('ascii', 0, 4) !== 'RIFF'
    || audio.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    return { error: 'The recording is invalid or too large. Try recording again.' };
  }
  return { audioBase64: payload.audioBase64 };
}

async function handleTranscriptionRequest(request, response, { apiKey, sttModel, fetchImpl }) {
  if (!apiKey) {
    sendJson(response, 503, { error: 'Sarvam is not configured. Set SARVAM_API_KEY on the server and restart it.' });
    return;
  }

  try {
    const payload = await readJsonBody(request, 2100000);
    const audio = validateAudioPayload(payload);
    if (audio.error) {
      sendJson(response, 400, { error: audio.error });
      return;
    }

    const formData = new FormData();
    formData.set('file', new Blob([Buffer.from(audio.audioBase64, 'base64')], { type: 'audio/wav' }), 'student-voice.wav');
    formData.set('model', sttModel);
    formData.set('mode', 'transcribe');
    formData.set('language_code', 'unknown');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
    let sarvamResponse;
    try {
      sarvamResponse = await fetchImpl(
        'https://api.sarvam.ai/speech-to-text',
        {
          method: 'POST',
          headers: { 'api-subscription-key': apiKey },
          signal: controller.signal,
          body: formData,
        },
      );
    } finally {
      clearTimeout(timeout);
    }

    if (!sarvamResponse.ok) {
      console.error(`Sarvam transcription failed with status ${sarvamResponse.status}.`);
      const error = SARVAM_ERROR_MESSAGES[sarvamResponse.status]
        || `Sarvam returned an error (${sarvamResponse.status}). Check the server connection and try again.`;
      sendJson(response, 502, { error });
      return;
    }

    const data = await sarvamResponse.json();
    sendJson(response, 200, {
      transcript: typeof data.transcript === 'string' ? data.transcript.trim() : '',
      languageCode: data.language_code || null,
    });
  } catch (error) {
    if (error.status) {
      sendJson(response, error.status, { error: error.message });
      return;
    }
    if (error.name === 'AbortError') {
      sendJson(response, 504, { error: 'Transcription took too long. Try a shorter recording.' });
      return;
    }
    console.error('Unable to complete Sarvam transcription.', error.message);
    sendJson(response, 502, { error: 'Could not reach Sarvam to transcribe the recording. Check the server connection and try again.' });
  }
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`Little Wins is running at http://${host}:${port}`);
    if (!process.env.SARVAM_API_KEY) {
      console.warn('Set SARVAM_API_KEY in this terminal to enable the AI guide.');
    }
  });
}

module.exports = {
  createServer,
  getProviderConfig,
  handleChatRequest,
  handleTranscriptionRequest,
  sendJson,
  validateMessages,
  validateAudioPayload,
};
