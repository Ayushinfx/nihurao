const { getProviderConfig, sendJson } = require('../server');

module.exports = function health(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    sendJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const { apiKey, chatModel, sttModel } = getProviderConfig();
  sendJson(response, 200, { configured: Boolean(apiKey), chatModel, sttModel });
};
