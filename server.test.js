const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('./server');
const vercelChat = require('./api/chat');
const vercelHealth = require('./api/health');
const vercelTranscribe = require('./api/transcribe');

async function startServer(options) {
  const server = createServer(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

function makeWav() {
  const wav = Buffer.alloc(46);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(38, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(2, 40);
  return wav;
}

function makeResponse() {
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    writeHead(status, headers) {
      this.statusCode = status;
      Object.assign(this.headers, headers);
    },
    end(body) {
      this.body = body;
    },
  };
}

test('exposes health and missing-key errors through Vercel function handlers', async () => {
  const originalApiKey = process.env.SARVAM_API_KEY;
  delete process.env.SARVAM_API_KEY;

  try {
    const healthResponse = makeResponse();
    vercelHealth({ method: 'GET' }, healthResponse);
    assert.equal(healthResponse.statusCode, 200);
    assert.deepEqual(JSON.parse(healthResponse.body), {
      configured: false,
      chatModel: 'sarvam-105b-conversations',
      sttModel: 'saaras:v4',
    });

    const chatResponse = makeResponse();
    await vercelChat({ method: 'POST' }, chatResponse);
    assert.equal(chatResponse.statusCode, 503);

    const transcriptionResponse = makeResponse();
    await vercelTranscribe({ method: 'POST' }, transcriptionResponse);
    assert.equal(transcriptionResponse.statusCode, 503);
  } finally {
    if (originalApiKey === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = originalApiKey;
  }
});

test('proxies the conversation to Sarvam and returns the generated reply', async (t) => {
  let upstreamUrl;
  let upstreamOptions;
  let upstreamBody;
  const app = await startServer({
    apiKey: 'test-key',
    fetchImpl: async (url, options) => {
      upstreamUrl = url;
      upstreamOptions = options;
      upstreamBody = JSON.parse(options.body);
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'Which part feels hardest?' } }],
      }), { status: 200 });
    },
  });
  t.after(app.close);

  const response = await fetch(`${app.url}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [
        { role: 'user', content: 'I am stuck on algebra.' },
        { role: 'model', content: 'Which topic is hardest?' },
        { role: 'user', content: 'Equations.' },
      ],
    }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'Which part feels hardest?' });
  const healthResponse = await fetch(`${app.url}/api/health`);
  assert.deepEqual(await healthResponse.json(), {
    configured: true,
    chatModel: 'sarvam-105b-conversations',
    sttModel: 'saaras:v4',
  });
  assert.equal(upstreamUrl, 'https://api.sarvam.ai/v1/chat/completions');
  assert.equal(upstreamOptions.headers['api-subscription-key'], 'test-key');
  assert.equal(upstreamBody.model, 'sarvam-105b-conversations');
  assert.deepEqual(upstreamBody.messages.map((message) => message.role), ['system', 'user', 'assistant', 'user']);
  assert.equal(upstreamBody.messages[1].content, 'I am stuck on algebra.');
  assert.equal(upstreamBody.messages[2].content, 'Which topic is hardest?');
  assert.match(upstreamBody.messages[0].content, /trusted adult/);
  assert.match(upstreamBody.messages[0].content, /language the student used/);
});

test('reports missing Sarvam configuration instead of returning a fake answer', async (t) => {
  const app = await startServer({ apiKey: '' });
  t.after(app.close);

  const healthResponse = await fetch(`${app.url}/api/health`);
  assert.deepEqual(await healthResponse.json(), {
    configured: false,
    chatModel: 'sarvam-105b-conversations',
    sttModel: 'saaras:v4',
  });

  const response = await fetch(`${app.url}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'I need help.' }] }),
  });

  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /SARVAM_API_KEY/);
});

test('rejects invalid chat history without calling Sarvam', async (t) => {
  let called = false;
  const app = await startServer({
    apiKey: 'test-key',
    fetchImpl: async () => {
      called = true;
      return new Response('{}', { status: 200 });
    },
  });
  t.after(app.close);

  const response = await fetch(`${app.url}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [null] }),
  });

  assert.equal(response.status, 400);
  assert.equal(called, false);
});

test('explains Sarvam authorization failures without exposing upstream details', async (t) => {
  const app = await startServer({
    apiKey: 'test-key',
    fetchImpl: async () => new Response(JSON.stringify({
      error: { message: 'Sensitive upstream detail.' },
    }), { status: 403 }),
  });
  t.after(app.close);

  const response = await fetch(`${app.url}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Can you help me?' }] }),
  });
  const result = await response.json();

  assert.equal(response.status, 502);
  assert.match(result.error, /Sarvam denied access/);
  assert.doesNotMatch(result.error, /Sensitive upstream detail/);
});

test('transcribes WAV audio with Saaras and returns transcript language', async (t) => {
  let upstreamUrl;
  let upstreamOptions;
  const audioBase64 = makeWav().toString('base64');
  const app = await startServer({
    apiKey: 'test-key',
    fetchImpl: async (url, options) => {
      upstreamUrl = url;
      upstreamOptions = options;
      return new Response(JSON.stringify({
        transcript: 'Bonjour, je suis perdu en mathématiques.',
        language_code: 'fr-FR',
      }), { status: 200 });
    },
  });
  t.after(app.close);

  const response = await fetch(`${app.url}/api/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audioBase64, mimeType: 'audio/wav' }),
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(result, {
    transcript: 'Bonjour, je suis perdu en mathématiques.',
    languageCode: 'fr-FR',
  });
  assert.equal(upstreamUrl, 'https://api.sarvam.ai/speech-to-text');
  assert.equal(upstreamOptions.headers['api-subscription-key'], 'test-key');
  assert.equal(upstreamOptions.body.get('model'), 'saaras:v4');
  assert.equal(upstreamOptions.body.get('language_code'), 'unknown');
  assert.equal(upstreamOptions.body.get('mode'), 'transcribe');
  const uploadedFile = upstreamOptions.body.get('file');
  assert.equal(uploadedFile.type, 'audio/wav');
  assert.deepEqual(Buffer.from(await uploadedFile.arrayBuffer()), Buffer.from(audioBase64, 'base64'));
});

test('rejects malformed audio without calling Sarvam', async (t) => {
  let called = false;
  const app = await startServer({
    apiKey: 'test-key',
    fetchImpl: async () => {
      called = true;
      return new Response('{}', { status: 200 });
    },
  });
  t.after(app.close);

  const response = await fetch(`${app.url}/api/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audioBase64: 'bm90LWF1ZGlv', mimeType: 'audio/wav' }),
  });

  assert.equal(response.status, 400);
  assert.equal(called, false);
});
