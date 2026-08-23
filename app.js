// Speaking Trainer — client-side app logic.
// Uses the browser's built-in Web Speech API for speech-to-text and text-to-speech
// (free, but reliably available only in Chrome / Edge), and calls two small
// serverless endpoints (/api/turn and /api/feedback) that talk to the Gemini API.

(function () {
  'use strict';

  // ---------- Feature detection ----------
  var SpeechRecognitionImpl = window.SpeechRecognition || window.webkitSpeechRecognition;
  var speechSynthesisSupported = 'speechSynthesis' in window;

  // ---------- Constants ----------
  var WARMUP_SECONDS = 5 * 60;
  var MAIN_SECONDS = 15 * 60;
  var STORAGE_KEY = 'speakingTrainerProfile';
  var LOW_CONFIDENCE_THRESHOLD = 0.6;
  var MAX_STORED_SESSIONS = 20;

  // ---------- DOM helpers ----------
  function el(id) { return document.getElementById(id); }

  var screens = {
    unsupported: el('screen-unsupported'),
    welcome: el('screen-welcome'),
    session: el('screen-session'),
    loading: el('screen-loading'),
    feedback: el('screen-feedback'),
  };

  function showScreen(name) {
    Object.keys(screens).forEach(function (key) {
      screens[key].classList.add('hidden');
    });
    screens[name].classList.remove('hidden');
  }

  function showError(msg) {
    var banner = el('error-banner');
    banner.textContent = msg;
    banner.classList.remove('hidden');
    window.clearTimeout(showError._t);
    showError._t = window.setTimeout(function () {
      banner.classList.add('hidden');
    }, 7000);
  }

  // ---------- State ----------
  var state = {
    category: null,
    phase: null,            // 'warmup' | 'main'
    topic: null,
    history: [],            // turns within the CURRENT phase only: [{role, text}]
    mainTranscript: [],     // full transcript of the MAIN phase only (used for feedback)
    previousFeedback: null,
    secondsLeft: 0,
    timerHandle: null,
    recognizing: false,
    confidences: [],        // [{text, confidence}] from the main phase, for pronunciation heuristics
  };

  var pendingFinalTranscript = '';
  var pendingFinalConfidence = null;

  // ---------- Profile storage (localStorage — single device only) ----------
  function loadProfile() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : null;
      if (parsed && Array.isArray(parsed.sessions)) return parsed;
    } catch (e) { /* ignore corrupt/blocked storage */ }
    return { sessions: [] };
  }

  function saveProfile(profile) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    } catch (e) { /* storage full or blocked — feedback still shown on screen */ }
  }

  function lastSession() {
    var profile = loadProfile();
    return profile.sessions.length ? profile.sessions[profile.sessions.length - 1] : null;
  }

  function persistSession(feedback) {
    var profile = loadProfile();
    profile.sessions.push({
      date: new Date().toISOString(),
      category: state.category,
      topic: state.topic,
      feedback: feedback,
    });
    if (profile.sessions.length > MAX_STORED_SESSIONS) {
      profile.sessions = profile.sessions.slice(profile.sessions.length - MAX_STORED_SESSIONS);
    }
    saveProfile(profile);
  }

  // ---------- Small helpers ----------
  function categoryLabel(cat) {
    var map = { ielts: 'IELTS Academic', everyday: 'Everyday Life', workplace: 'Workplace' };
    return map[cat] || cat || '';
  }

  function formatDate(iso) {
    try {
      return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    } catch (e) { return iso; }
  }

  function isTimeUp() { return state.secondsLeft <= 0; }

  // ---------- Timer ----------
  function startTimer() {
    window.clearInterval(state.timerHandle);
    updateTimerDisplay();
    state.timerHandle = window.setInterval(function () {
      state.secondsLeft -= 1;
      updateTimerDisplay();
      if (state.secondsLeft <= 0) {
        window.clearInterval(state.timerHandle);
      }
    }, 1000);
  }

  function updateTimerDisplay() {
    var s = Math.max(0, state.secondsLeft);
    var m = String(Math.floor(s / 60)).padStart(2, '0');
    var sec = String(s % 60).padStart(2, '0');
    el('timer').textContent = m + ':' + sec;
  }

  // ---------- Transcript UI ----------
  function clearTranscriptUI() { el('transcript').innerHTML = ''; }

  function addMessageToUI(role, text) {
    var wrap = document.createElement('div');
    wrap.className = 'msg ' + role;
    var speaker = document.createElement('span');
    speaker.className = 'speaker';
    speaker.textContent = role === 'trainer' ? 'Trainer' : 'You';
    var bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = text;
    wrap.appendChild(speaker);
    wrap.appendChild(bubble);
    var container = el('transcript');
    container.appendChild(wrap);
    container.scrollTop = container.scrollHeight;
  }

  function addDividerToUI(text) {
    var div = document.createElement('div');
    div.className = 'divider';
    div.textContent = text;
    var container = el('transcript');
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
  }

  function setMicEnabled(enabled) { el('btn-mic').disabled = !enabled; }
  function setMicStatus(text) { el('mic-status').textContent = text; }

  function recordTranscript(role, text) {
    state.history.push({ role: role, text: text });
    if (state.phase === 'main') {
      state.mainTranscript.push({ role: role, text: text });
    }
  }

  // ---------- Text-to-speech ----------
  function speak(text, onDone) {
    try {
      window.speechSynthesis.cancel();
      var utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = 1;
      utter.onend = function () { onDone && onDone(); };
      utter.onerror = function () { onDone && onDone(); };
      window.speechSynthesis.speak(utter);
    } catch (e) {
      onDone && onDone();
    }
  }

  // ---------- Speech recognition ----------
  var recognition = null;

  function getRecognition() {
    if (recognition) return recognition;
    recognition = new SpeechRecognitionImpl();
    recognition.lang = 'en-US';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = function () {
      state.recognizing = true;
      el('btn-mic').classList.add('recording');
      setMicStatus('Listening… (tap again to stop)');
    };

    recognition.onresult = function (event) {
      var interim = '';
      var final = '';
      var finalConfidence = null;
      for (var i = event.resultIndex; i < event.results.length; i++) {
        var result = event.results[i];
        if (result.isFinal) {
          final += result[0].transcript;
          finalConfidence = result[0].confidence;
        } else {
          interim += result[0].transcript;
        }
      }
      if (interim) el('live-caption').textContent = interim;
      if (final) {
        el('live-caption').textContent = '';
        pendingFinalTranscript = (pendingFinalTranscript + ' ' + final).trim();
        pendingFinalConfidence = finalConfidence;
      }
    };

    recognition.onerror = function (event) {
      state.recognizing = false;
      el('btn-mic').classList.remove('recording');
      if (event.error === 'no-speech') {
        setMicStatus("Didn't hear anything — tap and try again");
        setMicEnabled(true);
      } else if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        showError('Microphone access is blocked. Allow microphone permission for this site and reload.');
        setMicStatus('Microphone blocked');
      } else if (event.error === 'aborted') {
        // caused by our own rec.stop() call — normal, no message needed
      } else {
        showError('Speech recognition error: ' + event.error);
        setMicStatus('Tap the mic to try again');
        setMicEnabled(true);
      }
    };

    recognition.onend = function () {
      state.recognizing = false;
      el('btn-mic').classList.remove('recording');
      el('live-caption').textContent = '';
      var text = pendingFinalTranscript;
      var confidence = pendingFinalConfidence;
      pendingFinalTranscript = '';
      pendingFinalConfidence = null;
      if (text) {
        onUserUtterance(text, confidence);
      } else {
        setMicStatus('Tap the mic and speak');
        setMicEnabled(true);
      }
    };

    return recognition;
  }

  // ---------- Server calls ----------
  function fetchTurn(opts) {
    opts = opts || {};
    var payload = {
      phase: state.phase,
      category: state.category,
      topic: state.topic,
      history: state.history,
      previousFeedback: state.history.length === 0 ? state.previousFeedback : null,
      wrapUp: !!opts.wrapUp,
    };
    return fetch('/api/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(function (resp) {
      if (!resp.ok) {
        return resp.json().catch(function () { return {}; }).then(function (body) {
          throw new Error(body.error || ('Server error ' + resp.status));
        });
      }
      return resp.json();
    });
  }

  function computeAvgConfidence() {
    var valid = state.confidences.filter(function (c) {
      return typeof c.confidence === 'number' && c.confidence > 0;
    });
    if (!valid.length) return null;
    var sum = valid.reduce(function (acc, c) { return acc + c.confidence; }, 0);
    return sum / valid.length;
  }

  function goToFeedback() {
    showScreen('loading');
    var avgConfidence = computeAvgConfidence();
    var lowConfidenceUtterances = state.confidences
      .filter(function (c) { return typeof c.confidence === 'number' && c.confidence > 0 && c.confidence < LOW_CONFIDENCE_THRESHOLD; })
      .map(function (c) { return c.text; })
      .slice(0, 8);

    fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: state.category,
        topic: state.topic,
        transcript: state.mainTranscript,
        recognitionSignal: { avgConfidence: avgConfidence, lowConfidenceUtterances: lowConfidenceUtterances },
      }),
    }).then(function (resp) {
      if (!resp.ok) {
        return resp.json().catch(function () { return {}; }).then(function (body) {
          throw new Error(body.error || ('Server error ' + resp.status));
        });
      }
      return resp.json();
    }).then(function (feedback) {
      persistSession(feedback);
      renderFeedback(feedback);
      showScreen('feedback');
    }).catch(function (err) {
      showError('Could not generate feedback: ' + err.message);
      renderFeedback(null);
      showScreen('feedback');
    });
  }

  function fillSection(name, data) {
    el('fb-' + name + '-summary').textContent = (data && data.summary) || '—';
    var list = el('fb-' + name + '-issues');
    list.innerHTML = '';
    var issues = (data && data.issues) || [];
    issues.forEach(function (item) {
      var li = document.createElement('li');
      var strong = document.createElement('strong');
      strong.textContent = item.issue;
      var example = document.createElement('span');
      example.className = 'example';
      example.textContent = 'You said: "' + item.example + '" — ' + item.suggestion;
      li.appendChild(strong);
      li.appendChild(example);
      list.appendChild(li);
    });
  }

  function renderFeedback(feedback) {
    el('feedback-meta').textContent = categoryLabel(state.category) + ' — ' + (state.topic || '') + ' — ' + formatDate(new Date().toISOString());
    if (!feedback) {
      el('fb-grammar-summary').textContent = 'Feedback could not be generated this time. You can try another session shortly.';
      el('fb-vocabulary-summary').textContent = '';
      el('fb-pronunciation-summary').textContent = '';
      ['fb-grammar-issues', 'fb-vocabulary-issues', 'fb-pronunciation-issues'].forEach(function (id) { el(id).innerHTML = ''; });
      return;
    }
    fillSection('grammar', feedback.grammar);
    fillSection('vocabulary', feedback.vocabulary);
    fillSection('pronunciation', feedback.pronunciation);
  }

  // ---------- Conversation flow ----------
  function deliverTrainerMessage(message, isWrapUp) {
    recordTranscript('trainer', message);
    addMessageToUI('trainer', message);
    setMicStatus('Trainer is speaking…');
    setMicEnabled(false);
    speak(message, function () {
      if (isWrapUp) {
        transitionAfterPhase();
      } else {
        setMicStatus('Tap the mic and speak');
        setMicEnabled(true);
      }
    });
  }

  function onUserUtterance(transcriptText, confidence) {
    if (!transcriptText || !transcriptText.trim()) {
      setMicStatus("Didn't catch that — tap and try again");
      setMicEnabled(true);
      return;
    }
    recordTranscript('user', transcriptText);
    addMessageToUI('user', transcriptText);
    if (state.phase === 'main' && typeof confidence === 'number' && !isNaN(confidence)) {
      state.confidences.push({ text: transcriptText, confidence: confidence });
    }
    setMicEnabled(false);
    setMicStatus('Trainer is thinking…');

    var wrapUp = isTimeUp();
    fetchTurn({ wrapUp: wrapUp }).then(function (data) {
      if (data.topic) state.topic = data.topic;
      deliverTrainerMessage(data.message, wrapUp);
    }).catch(function (err) {
      showError('Lost connection to the trainer: ' + err.message);
      setMicStatus('Tap the mic to try again');
      setMicEnabled(true);
    });
  }

  function startPhase(phase) {
    state.phase = phase;
    state.history = [];
    state.secondsLeft = phase === 'warmup' ? WARMUP_SECONDS : MAIN_SECONDS;
    el('phase-label').textContent = phase === 'warmup'
      ? 'Warm-up · checking last session'
      : ('Main session · ' + categoryLabel(state.category));
    startTimer();
    setMicStatus('Loading trainer…');
    setMicEnabled(false);

    fetchTurn({ wrapUp: false }).then(function (data) {
      if (data.topic) state.topic = data.topic;
      deliverTrainerMessage(data.message, false);
    }).catch(function (err) {
      showError('Could not reach the trainer: ' + err.message);
      setMicStatus('Something went wrong. Please refresh the page and try again.');
    });
  }

  function transitionAfterPhase() {
    window.clearInterval(state.timerHandle);
    if (state.phase === 'warmup') {
      addDividerToUI('Main session starting…');
      startPhase('main');
    } else {
      goToFeedback();
    }
  }

  function beginSession() {
    state.topic = null;
    state.history = [];
    state.mainTranscript = [];
    state.confidences = [];
    clearTranscriptUI();
    showScreen('session');

    var last = lastSession();
    state.previousFeedback = (last && last.feedback) ? last.feedback : null;

    if (state.previousFeedback) {
      startPhase('warmup');
    } else {
      startPhase('main');
    }
  }

  // ---------- Welcome screen ----------
  function renderWelcome() {
    var last = lastSession();
    var box = el('last-session-summary');
    if (last && last.feedback) {
      box.classList.remove('hidden');
      el('last-session-meta').textContent = formatDate(last.date) + ' · ' + categoryLabel(last.category) + (last.topic ? (' — ' + last.topic) : '');
      el('last-grammar-summary').textContent = (last.feedback.grammar && last.feedback.grammar.summary) || '—';
      el('last-vocabulary-summary').textContent = (last.feedback.vocabulary && last.feedback.vocabulary.summary) || '—';
      el('last-pronunciation-summary').textContent = (last.feedback.pronunciation && last.feedback.pronunciation.summary) || '—';
    } else {
      box.classList.add('hidden');
    }
  }

  function resetCategorySelection() {
    var buttons = document.querySelectorAll('.category-btn');
    buttons.forEach(function (b) { b.classList.remove('selected'); });
    state.category = null;
    var startBtn = el('btn-start');
    startBtn.disabled = true;
    startBtn.textContent = 'Select a focus to begin';
  }

  // ---------- Event wiring ----------
  function wireWelcomeEvents() {
    var buttons = document.querySelectorAll('.category-btn');
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        buttons.forEach(function (b) { b.classList.remove('selected'); });
        btn.classList.add('selected');
        state.category = btn.dataset.category;
        var startBtn = el('btn-start');
        startBtn.disabled = false;
        startBtn.textContent = 'Start session';
      });
    });
    el('btn-start').addEventListener('click', beginSession);
  }

  function wireSessionEvents() {
    el('btn-mic').addEventListener('click', function () {
      var rec = getRecognition();
      if (state.recognizing) {
        rec.stop();
        return;
      }
      pendingFinalTranscript = '';
      pendingFinalConfidence = null;
      el('live-caption').textContent = '';
      try {
        rec.start();
      } catch (e) {
        // start() throws if recognition is already active; safe to ignore
      }
    });
  }

  function wireFeedbackEvents() {
    el('btn-done').addEventListener('click', function () {
      resetCategorySelection();
      renderWelcome();
      showScreen('welcome');
    });
  }

  // ---------- Init ----------
  function init() {
    if (!SpeechRecognitionImpl || !speechSynthesisSupported) {
      showScreen('unsupported');
      return;
    }
    renderWelcome();
    wireWelcomeEvents();
    wireSessionEvents();
    wireFeedbackEvents();
    showScreen('welcome');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
