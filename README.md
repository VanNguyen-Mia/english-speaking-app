[README.md](https://github.com/user-attachments/files/31352268/README.md)
# Speaking Trainer

A free, browser-based English speaking trainer. It runs 15-minute topic-focused
conversations (IELTS academic / everyday life / workplace), gives feedback on
grammar, vocabulary, and (approximated) pronunciation, and opens each new
session with a 5-minute check-in built from your last session's feedback.

**No paid services required.** It uses:
- Your browser's built-in speech recognition and text-to-speech (Web Speech API) — free, no account needed, but only works reliably in **Google Chrome or Microsoft Edge**.
- Google's **Gemini API free tier** for the conversation and feedback (generous free daily limit, no credit card).
- **Vercel's free tier** to host the app with a real URL.
- Your **browser's local storage** to remember your progress (tied to one device/browser — see Limitations below).

You do not need to know how to code to set this up — just follow the steps below in order. It should take about 15–20 minutes the first time.

---

## Step 1 — Get a free Gemini API key

1. Go to **https://aistudio.google.com/apikey** and sign in with a Google account.
2. Click **Create API key**.
3. Copy the key somewhere safe (you'll paste it into Vercel in Step 3). Don't share it publicly or put it directly into any file you upload to GitHub.

## Step 2 — Put this code on GitHub

1. Go to **https://github.com** and create a free account if you don't have one.
2. Click the **+** icon (top right) → **New repository**. Name it something like `speaking-trainer`, keep it **Private** or **Public** (your choice), and click **Create repository**.
3. On the new repo's page, click **uploading an existing file**.
4. Drag in every file and folder from this project (`index.html`, `style.css`, `app.js`, `package.json`, `.gitignore`, the `api` folder, and the `lib` folder). GitHub's uploader preserves folder structure when you drag a whole folder in.
   - You do **not** need to upload `.env.example` — it's just a reference, not required.
5. Scroll down and click **Commit changes**.

## Step 3 — Deploy to Vercel

1. Go to **https://vercel.com** and sign up using your GitHub account (this makes importing the repo a one-click step).
2. Click **Add New…** → **Project**.
3. Find and **Import** the `speaking-trainer` repository you just created.
4. Before clicking Deploy, open **Environment Variables** and add:
   - Name: `GEMINI_API_KEY` → Value: *(paste the key from Step 1)*
   - (Optional) Name: `GEMINI_MODEL` → Value: `gemini-2.5-flash` — only needed if you later want to switch models.
5. Click **Deploy**. Wait about a minute.
6. Vercel gives you a URL like `https://speaking-trainer-yourname.vercel.app` — that's your app.

## Step 4 — Use it

1. Open your Vercel URL in **Chrome or Edge** (this matters — other browsers can't do speech recognition reliably).
2. When prompted, **allow microphone access**.
3. Pick a focus (IELTS Academic / Everyday Life / Workplace) and tap **Start session**.
4. Tap the mic button, speak, and it will automatically stop listening when you pause. The trainer replies out loud and the conversation continues for 15 minutes (plus a 5-minute check-in before that, once you've done at least one session).
5. At the end, you'll get feedback on grammar, vocabulary, and pronunciation. It's saved automatically so your next session's check-in can reference it.

That's it — no further setup needed for daily use.

---

## Updating the app later

If you (or I) ever want to change something: edit the files directly on GitHub (each file has a pencil/edit icon), commit the change, and Vercel automatically redeploys within a minute or two. No local coding environment required.

## Limitations, honestly

- **Chrome/Edge only.** Speech recognition in the browser (the free part) isn't reliably supported in Safari or Firefox.
- **Pronunciation feedback is approximate.** There's no free service that does true acoustic (sound-by-sound) pronunciation scoring. This app infers likely pronunciation issues from the speech-to-text transcript — hesitations, self-corrections, and how confident the recognizer was — which is a reasonable proxy but not the same as a human listening to you.
- **Progress is stored on one device/browser** (in local storage), not in the cloud. Clearing your browser's site data, or switching devices, resets your history. If you later want progress to follow you across devices, that would mean adding a small free database (e.g. Firebase or Supabase) — a bigger but doable upgrade.
- **Free tier limits.** The Gemini free tier currently allows roughly 1,500 requests/day on the default model — far more than one 20-minute daily session uses (a session is roughly 15–30 requests). If Google ever changes free-tier availability for the model named in `.env.example`, update the `GEMINI_MODEL` environment variable in Vercel to a current free model listed at https://ai.google.dev/gemini-api/docs/models.

## Troubleshooting

- **"Microphone access is blocked"** — click the padlock/site-info icon in the address bar and allow microphone permission for the site, then reload.
- **"Something went wrong" / trainer never responds** — usually means `GEMINI_API_KEY` isn't set correctly in Vercel, or the free-tier daily quota was hit. Check Vercel → your project → Settings → Environment Variables, and check usage at https://aistudio.google.com.
- **The app looks broken in Safari/Firefox** — expected; use Chrome or Edge (see Limitations).

## Project structure

```
index.html       Main page / UI
style.css        Styling
app.js           All client-side logic: speech recognition/synthesis, session
                 timers, conversation state, feedback rendering, local storage
api/turn.js      Serverless function: generates the trainer's next spoken line
api/feedback.js  Serverless function: generates end-of-session feedback
lib/gemini.js    Shared helper for calling the Gemini API
.env.example     Reference for the environment variables Vercel needs
```
