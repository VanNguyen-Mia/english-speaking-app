// Shared helper for calling the Google Gemini API (free tier) from serverless functions.
// Docs: https://ai.google.dev/api/generate-content
//
// Reads GEMINI_API_KEY (required) and GEMINI_MODEL (optional) from environment
// variables, which you set in Vercel's Project Settings → Environment Variables.
// Never put the API key in client-side code — that would expose it publicly.

var DEFAULT_MODEL = 'gemini-2.5-flash';

async function callGemini(options) {
  var systemInstruction = options.systemInstruction;
  var contents = options.contents;
  var responseSchema = options.responseSchema;

  var apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not set on the server. Add it in Vercel → Project Settings → Environment Variables, then redeploy.');
  }

  var model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + encodeURIComponent(apiKey);

  var generationConfig = { temperature: 0.8 };
  if (responseSchema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = responseSchema;
  }

  var body = { contents: contents, generationConfig: generationConfig };
  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  var resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    var errText = '';
    try { errText = await resp.text(); } catch (e) { /* ignore */ }
    throw new Error('Gemini API error ' + resp.status + ': ' + errText.slice(0, 500));
  }

  var data = await resp.json();
  var candidate = data.candidates && data.candidates[0];
  var parts = candidate && candidate.content && candidate.content.parts;
  var text = parts ? parts.map(function (p) { return p.text || ''; }).join('') : '';

  if (!text) {
    throw new Error('Gemini API returned no usable content: ' + JSON.stringify(data).slice(0, 500));
  }
  return text;
}

module.exports = { callGemini: callGemini, DEFAULT_MODEL: DEFAULT_MODEL };
