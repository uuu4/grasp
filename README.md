# Grasp (Grasp of Knowledge)

**Don't just consume lectures — beat them.**

Grasp is a local, topic-agnostic **active-recall learning engine** that refuses to let you fake understanding. Instead of passive summaries, podcasts, or multiple-choice quizzes, Grasp turns any topic, PDF, notes, or YouTube lecture into **roguelike closed-book mastery rooms**, **pre-reveal prediction stops**, **3-phase Bloom's Taxonomy Boss fights**, and **atomic Markdown study notes**.

![Grasp Demo — Closed-book gates, burned questions, fresh angles, live visuals, and 3-phase Bloom Boss](assets/demo.gif)

Works for anything: computer science, math, physics, medicine, biology, law, economics, history, or your own course PDFs. The UI is in English; generated lessons, grading, discussions, and notes automatically match whatever language you write in.

---

## Why Grasp?

| | ChatGPT / NotebookLM / AI Summarizers | Grasp |
|---|---|---|
| **Core loop** | Passive reading & summaries ("illusion of competence") | Closed-book gates — you cannot advance until you prove mastery |
| **On a wrong answer** | Hands you the answer immediately | **Burns (disqualifies)** the question, debriefs your mental gap, and rolls a fresh unseen angle |
| **Question format** | Multiple-choice crutches or shallow recall | Free-form intuition + technical/edge-case defense (`0–10` calibrated rubric) |
| **End-of-lesson test** | None | **3-Phase Bloom Boss**: `Apply` → fresh-domain `Transfer` → flawed-claim `Evaluate` |
| **Notes** | Auto-generated before you think | Synthesized *after* you beat the Boss from your handwritten notebook photos + breakthroughs |
| **API cost** | Paid API tokens or SaaS subscription | **$0 API cost** — runs locally via your Claude Code CLI subscription |

---

## How It Works

### 1. Roguelike Room Mode (Topic, Notes, or PDF)
- Enter any topic, paste lecture notes, or drop a `.pdf` / `.md` / `.txt` file to compile **3–6 progressive conceptual rooms**.
- Each room teaches **intuition first, formalism second**, with clean KaTeX math rendering when relevant.
- Click **Challenge Gate** to hide the lesson (closed book) and answer a focused free-form prompt.
- A calibrated 10-point judge (**Intuition 4 + Technical/Domain Axis 4 + Clarity 2**, pass threshold `≥ 8/10`) scores mechanism over keyword parroting with strict single-axis penalties.
- Score `< 8/10`? The question is **burned immediately**. Debrief your blind spot in an inline multi-turn chat, then click **Draw Fresh Question (New Angle)** to face an unseen angle.
- Clear every room to unlock the **3-Phase Bloom Boss**.

### 2. YouTube Lecture Mode
- Paste any YouTube lecture URL to compile **4 spoiler-audited Auto-Pause stops** + a **3-Phase Bloom Boss**.
- Playback stops right *before* the lecturer reveals a key step — lock in your prediction and confidence level before continuing.
- Built-in shortcuts: `Space` play/pause · `←`/`→` ±15s · `F` fullscreen · `S` capture frame (`yt-dlp` + `ffmpeg`) · `Q` park a question.

### 3. Question Park (`Q`) & Notebook → Markdown Notes
- Press `Q` in either mode to park questions mid-flow and discuss them with full lesson context.
- Once the Boss falls, upload handwritten notebook pages by drag-and-drop or by scanning the local LAN QR code from your phone. Grasp reads your pages, captured frames, and failure traces to draft an Obsidian-compatible atomic Markdown note + MOC index inside `./notes/` (or any custom vault folder).

---

## Requirements

- **Python 3.10+** (standard library only — zero `pip install` needed)
- **Claude Code CLI** (`claude` signed in locally — zero API keys)
- *(Optional, for YouTube Video Mode only)* `yt-dlp` and `ffmpeg`

---

## Quickstart

```bash
git clone https://github.com/uuu4/grasp.git
cd grasp
python3 server.py
```

Open **http://127.0.0.1:8765** and click **Create Room Lesson** or **Compile YouTube Lecture**.

### Optional Configuration (`.env`)

Copy `.env.example` to `.env` to customize:

| Variable | Default | Purpose |
|---|---|---|
| `GRASP_PORT` | `8765` | Local web server port (LAN-accessible for phone QR uploads) |
| `GRASP_NOTES_DIR` | `./notes` | Output directory for synthesized Markdown notes (point to your Obsidian vault if desired) |
| `GRASP_DATA_DIR` | `./data/lessons` | Storage directory for compiled lessons and progress |
| `GRASP_MODEL` | `sonnet` | Model passed to `claude -p --model` |
| `GRASP_CLAUDE_BIN` | `claude` | Path to the Claude CLI binary |

---

## Architecture

Zero third-party Python dependencies. Pure stdlib server + vanilla JS frontend:

- `server.py` — `ThreadingHTTPServer`, strict server-side room/stop/Boss gating, hidden rubric sanitization (never sent to client DevTools), and LAN mobile upload endpoint (`/m/<lesson_id>`).
- `compiler.py` — Topic-agnostic Room Mode & YouTube compilers, calibrated judge, debrief engine, fresh-angle question generator, and Markdown note synthesizer.
- `static/` — Minimal dark UI (`Newsreader` + `IBM Plex Sans` + `IBM Plex Mono` + KaTeX + responsive mobile layout).
- `tests/test_grasp.py` — Self-contained end-to-end backend test suite (no live LLM calls required).

## Tests

```bash
python3 -m unittest discover -s tests -v
```
