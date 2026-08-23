// Serverless function: generates end-of-session feedback on grammar, vocabulary,
// and (approximated) pronunciation, from the main session's transcript.

var callGemini = require('../lib/gemini').callGemini;

function issueSection(label) {
  return {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'One or two encouraging, specific sentences summarizing ' + label + ' for this session.' },
      issues: {
        type: 'array',
        description: 'Up to 4 specific, concrete issues noticed, most important first. Use an empty array if nothing notable was found.',
        items: {
          type: 'object',
          properties: {
            issue: { type: 'string', description: 'Short description of the specific issue.' },
            example: { type: 'string', description: 'A short quote or close paraphrase from the student\'s own speech showing the issue.' },
            suggestion: { type: 'string', description: 'A concrete, actionable correction or suggestion.' },
          },
          required: ['issue', 'example', 'suggestion'],
        },
      },
    },
    required: ['summary', 'issues'],
  };
}

var FEEDBACK_SCHEMA = {
  type: 'object',
  properties: {
    grammar: issueSection('grammar accuracy'),
    vocabulary: issueSection('vocabulary range and word choice'),
    pronunciation: issueSection('likely pronunciation and fluency issues'),
  },
  required: ['grammar', 'vocabulary', 'pronunciation'],
};

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    var body = req.body || {};
    var category = body.category;
    var topic = body.topic;
    var transcript = Array.isArray(body.transcript) ? body.transcript : [];
    var recognitionSignal = body.recognitionSignal || {};

    var studentLines = transcript.filter(function (t) { return t.role === 'user'; });
    if (studentLines.length === 0) {
      res.status(400).json({ error: 'No student speech to give feedback on.' });
      return;
    }

    var transcriptText = transcript.map(function (t) {
      return (t.role === 'trainer' ? 'Trainer' : 'Student') + ': ' + t.text;
    }).join('\n');

    var signalNote = '';
    var avgConfidence = recognitionSignal.avgConfidence;
    var lowConfidenceUtterances = recognitionSignal.lowConfidenceUtterances || [];
    var noteParts = [];
    if (typeof avgConfidence === 'number') {
      noteParts.push('Average speech-recognition confidence across the session: ' + avgConfidence.toFixed(2) + ' (0-1 scale; lower CAN indicate less clear pronunciation, but can also just reflect background noise or microphone quality, so treat it as one weak hint, not proof).');
    }
    if (lowConfidenceUtterances.length) {
      noteParts.push('Utterances the speech recognizer was least confident about: ' + lowConfidenceUtterances.map(function (u) { return '"' + u + '"'; }).join(', ') + '.');
    }
    if (noteParts.length) {
      signalNote = '\n\nSpeech-recognition signal (use only as a loose hint for the pronunciation section, alongside disfluencies, self-corrections, and unusual phrasing visible in the text itself):\n' + noteParts.join(' ');
    }

    var systemInstruction = 'You are an encouraging, precise spoken-English trainer giving structured written feedback after a practice session. You do NOT have access to actual audio, only a speech-to-text transcript (plus a rough recognition-confidence signal). Because of this, treat pronunciation feedback as an informed approximation based on textual evidence: repeated words or false starts, self-corrections, filler-heavy or fragmented phrasing, non-standard spellings the recognizer produced, and any low-confidence signal provided — never claim to have heard specific phonemes or sounds directly. Be specific and reference the student\'s own words. Be warm but honest; do not invent issues the transcript doesn\'t support — if an area had few or no issues, say so plainly and keep its issues list short or empty.';

    var userPrompt = 'Category: ' + (category || '') + '\nTopic: ' + (topic || 'n/a') + '\n\nFull session transcript:\n' + transcriptText + signalNote + '\n\nWrite structured feedback on the student\'s grammar, vocabulary use, and pronunciation (approximated as described) for this session.';

    var contents = [{ role: 'user', parts: [{ text: userPrompt }] }];
    var rawText = await callGemini({ systemInstruction: systemInstruction, contents: contents, responseSchema: FEEDBACK_SCHEMA });
    var parsed = JSON.parse(rawText);

    res.status(200).json(parsed);
  } catch (err) {
    res.status(500).json({ error: (err && err.message) || 'Unknown server error' });
  }
};
