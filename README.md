# Little Wins — Student Support Guide

A responsive, single-page student performance dashboard with a warm paper palette, crayon-like details, and subtle motion.

## Run it locally

Requires Node.js 18 or newer and a Sarvam API key from the [Sarvam dashboard](https://indus.sarvam.ai/key-management).

In Command Prompt, from this folder:

```cmd
set "SARVAM_API_KEY=your-Sarvam-API-key"
npm start
```

In PowerShell, use `$env:SARVAM_API_KEY = "your-Sarvam-API-key"` before `npm start`. Then open `http://127.0.0.1:3000`. The key stays in the server process; never add it to browser JavaScript or commit it. The server binds to localhost by default. Do not expose it publicly without adding appropriate authentication, rate limiting, and operational safeguards.

The “Talk it through” guide uses `sarvam-105b-conversations` for supportive chat and `saaras:v4` for speech-to-text. Saaras automatically detects the spoken language and supports 22 Indian languages plus English. It does not support every language or guarantee perfect transcription. Recordings are limited to 25 seconds; the transcript is shown for review before it is sent as a chat message. Voice recordings and chat messages are sent to Sarvam AI through the local server. Avoid sharing names or other identifying details. Replies are AI-generated and are not a substitute for a trusted adult, teacher, counselor, or emergency service.

Set `SARVAM_CHAT_MODEL` or `SARVAM_STT_MODEL` to override the default models.

If a request fails, the page shows safe guidance for common API-key, quota, and service errors. Restart the server after changing environment variables.

## Deploy to Vercel

Import this repository into Vercel and add `SARVAM_API_KEY` under the project's Environment Variables for the deployments you use. Redeploy after saving the variable. The `api/` directory provides Vercel functions for health, chat, and transcription; the static page and assets are served from the project root.

## Existing demo features

The progress form estimates a score from previous score, attendance, weekly study time, and home support using a simple weighted formula in `app.js`. It is illustrative, not a trained or validated prediction model. The classroom summary and insight are examples.

Run the backend tests with `npm test`.
