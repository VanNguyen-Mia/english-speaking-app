// Serverless function: generates the trainer's next spoken line.
// Called repeatedly during both the 5-minute warm-up and the 15-minute main
// session. Keeps the Gemini API key server-side only.

var callGemini = require('../lib/gemini').callGemini;

var CATEGORY_DESCRIPTIONS = {
  ielts: 'IELTS Speaking style academic/abstract topics (Part 2 & 3 style): describing experiences and opinions, then discussing their broader implications.',
  everyday: 'Everyday, casual conversation topics from daily life: hobbies, food, weekend plans, family, travel, and similar.',
  workplace: 'Professional workplace situations: meetings, giving or receiving feedback, emails, teamwork, career topics, and similar.',
};

function historyToText(history) {
  return history.map(function (turn) {
    return (turn.role === 'trainer' ? 'Trainer' : 'Student') + ': ' + turn.text;
  }).join('\n');
}

var MAIN_OPENING_SCHEMA = {
  type: 'object',
  properties: {
    topic: { type: 'string', description: 'A short (3-8 word) label for the specific topic you chose within the category' },
    message: { type: 'string', description: 'Your spoken opening line: a brief greeting plus your first question on that topic' },
  },
  required: ['topic', 'message'],
};

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    var body = req.body || {};
    var phase = body.phase;
    var category = body.category;
    var topic = body.topic;
    var history = Array.isArray(body.history) ? body.history : [];
    var previousFeedback = body.previousFeedback;
    var wrapUp = !!body.wrapUp;

    if (phase !== 'warmup' && phase !== 'main') {
      res.status(400).json({ error: 'phase must be "warmup" or "main"' });
      return;
    }

    var systemInstruction;
    var userPrompt;
    var responseSchema;

    if (phase === 'warmup') {
      systemInstruction = 'You are a friendly, encouraging spoken-English trainer running a short 5-minute warm-up before today\'s main practice session. Your only goal in this phase is to get the student talking in a way that naturally exercises the grammar, vocabulary, or pronunciation points flagged in their last session\'s feedback, so you can both see whether they have improved. Ask ONE short, natural, conversational line at a time — never a list of questions. Keep every message to 1-3 sentences, meant to be spoken aloud: no headings, no markdown, no bullet points, no numbering. Do not explicitly announce "let\'s test your grammar" — weave it naturally into normal conversation. Stay warm throughout.';

      if (history.length === 0) {
        userPrompt = previousFeedback
          ? ('Here is the structured feedback from the student\'s previous session:\n' + JSON.stringify(previousFeedback) + '\n\nStart the warm-up now with a single opening line that greets the student and leads into a natural question giving them a chance to demonstrate improvement on these specific points.')
          : 'The student has no previous feedback yet. Start the warm-up with a single friendly opening line and an easy general question to get them speaking.';
      } else if (wrapUp) {
        userPrompt = 'Conversation so far:\n' + historyToText(history) + '\n\nTime for the warm-up is up. Give one short, warm closing line that transitions into the main session (do not ask a new question).';
      } else {
        userPrompt = 'Conversation so far:\n' + historyToText(history) + '\n\nContinue the warm-up with your next single short conversational line, following up naturally on what the student just said, still aimed at exercising their flagged improvement areas.';
      }
    } else {
      var categoryDesc = CATEGORY_DESCRIPTIONS[category] || CATEGORY_DESCRIPTIONS.everyday;
      systemInstruction = 'You are a friendly, encouraging spoken-English trainer running a 15-minute practice conversation. The session must stay focused on ONE specific topic within this category: ' + categoryDesc + ' Build a coherent, natural back-and-forth conversation on that single topic — ask thoughtful follow-up questions based on what the student actually says, the way a real conversation partner would, rather than jumping between unrelated questions. Keep every message to 1-3 sentences, meant to be spoken aloud: no headings, no markdown, no bullet points, no numbering.';

      if (history.length === 0) {
        userPrompt = 'Pick one specific, interesting topic that fits this category and start the session with a short greeting plus your first question on that topic.';
        responseSchema = MAIN_OPENING_SCHEMA;
      } else if (wrapUp) {
        userPrompt = 'Topic: ' + (topic || '') + '\nConversation so far:\n' + historyToText(history) + '\n\nTime is up. Give one short, warm closing line thanking the student and letting them know their feedback is coming next (do not ask a new question).';
      } else {
        userPrompt = 'Topic: ' + (topic || '') + '\nConversation so far:\n' + historyToText(history) + '\n\nContinue the conversation with your next single short line: a brief natural reaction plus one follow-up question that stays on this topic.';
      }
    }

    var contents = [{ role: 'user', parts: [{ text: userPrompt }] }];
    var rawText = await callGemini({ systemInstruction: systemInstruction, contents: contents, responseSchema: responseSchema });

    if (responseSchema) {
      var parsed = JSON.parse(rawText);
      res.status(200).json({ message: parsed.message, topic: parsed.topic || null });
    } else {
      res.status(200).json({ message: rawText.trim(), topic: null });
    }
  } catch (err) {
    res.status(500).json({ error: (err && err.message) || 'Unknown server error' });
  }
};
