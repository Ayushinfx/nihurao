const { getProviderConfig, handleChatRequest, sendJson } = require('../server');

module.exports = async function chat(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    sendJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const { apiKey, chatModel, fetchImpl } = getProviderConfig();
  await handleChatRequest(request, response, { apiKey, chatModel, fetchImpl });
};

module.exports.config = {
  api: { bodyParser: false },
  maxDuration: 60,
};
