const { getProviderConfig, handleTranscriptionRequest, sendJson } = require('../server');

module.exports = async function transcribe(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    sendJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const { apiKey, sttModel, fetchImpl } = getProviderConfig();
  await handleTranscriptionRequest(request, response, { apiKey, sttModel, fetchImpl });
};

module.exports.config = {
  api: { bodyParser: false },
  maxDuration: 60,
};
