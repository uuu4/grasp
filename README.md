# Grasp (Grasp of Knowledge)

**Don't consume lectures. Beat them.**

Grasp is a local, zero-dependency, topic-agnostic **active-recall learning engine** that refuses to let you fake understanding. Instead of passive summaries, podcasts, or multiple-choice quizzes, Grasp turns any topic, PDF, notes, or YouTube lecture into **roguelike closed-book mastery rooms**, **Manim & interactive concept labs**, **3-phase Bloom's Taxonomy Boss fights**, and **atomic Markdown study notes**.

![Grasp Demo — Closed-book gates, Manim animations, burned questions, fresh angles, interactive visuals, and 3-phase Bloom Boss](assets/demo.gif)

Ships with a **built-in English sample lesson** (*MIT 6.S184 · Flow Matching & Diffusion*, complete with 3 reproducible Manim concept animations and interactive sliders) so you can run Grasp in **30 seconds** with zero setup. Works with **OpenAI, OpenRouter, Groq, DeepSeek, local Ollama, Claude Code CLI, Anthropic API, or Gemini API**.

---

## Why Grasp?

| | ChatGPT / NotebookLM / AI Summarizers | Grasp |
|---|---|---|
| **Core loop** | Passive reading & summaries ("illusion of competence") | Closed-book frosted shutter gates — advance only when you prove mastery |
| **On a wrong answer** | Hands you the answer immediately | **Burns (disqualifies)** the question, debriefs your mental gap, and rolls a fresh unseen angle |
| **Visual intuition** | Wall of text | **Manim mathematical animations + live interactive sliders** inside each room |
| **Question format** | Multiple-choice crutches or shallow recall | Free-form intuition + technical/edge-case defense (`0–10` calibrated rubric) |
| **End-of-lesson test** | None | **3-Phase Bloom Boss**: `Apply` → fresh-domain `Transfer` → flawed-claim `Evaluate` |
| **Notes** | Auto-generated before you think | Synthesized *after* you beat the Boss from handwritten notebook photos + breakthroughs |
| **Backends & cost** | Locked into one paid SaaS | **Bring any model** — free local Ollama, Claude Code CLI ($0 API), OpenAI/OpenRouter/Groq/DeepSeek, Anthropic, or Gemini |

---

## 30-Second Quickstart

**Python 3.10+ only — zero `pip install` needed.**

```bash
git clone https://github.com/uuu4/grasp.git
cd grasp
python3 server.py
```

Open **http://127.0.0.1:8765**. On first launch, Grasp automatically seeds the built-in **Flow Matching & Diffusion** sample lesson (3 rooms with Manim animations, interactive labs, closed-book gates, and a 3-phase Bloom Boss) so you can explore immediately.

### Connect Any LLM Backend (`.env` or environment)

Grasp auto-detects your backend (`GRASP_PROVIDER=auto`), or you can pick one explicitly:

| Backend | Setup | Default Model |
|---|---|---|
| **OpenAI / OpenRouter / Groq / DeepSeek / vLLM** | `export OPENAI_API_KEY=sk-...` *(optional `OPENAI_BASE_URL`)* | `gpt-4o-mini` |
| **Local Ollama (100% free & offline)** | Run `ollama serve` *(optional `GRASP_PROVIDER=ollama`)* | First installed model (`qwen2.5:14b`) |
| **Claude Code CLI ($0 API cost)** | Sign in to `claude` locally (`GRASP_PROVIDER=claude-cli`) | `sonnet` |
| **Anthropic API** | `export ANTHROPIC_API_KEY=sk-ant-...` | `claude-sonnet-4-20250514` |
| **Google Gemini API** | `export GEMINI_API_KEY=...` | `gemini-2.5-flash` |

Override the model anytime with `GRASP_MODEL=...`. See [`.env.example`](.env.example) for a copy-paste template.

---

## How It Works

### 1. Roguelike Room Mode (Any Topic, Notes, or PDF)
- Enter any topic, paste lecture notes, or drop a `.pdf` / `.md` / `.txt` file to compile **3–6 progressive conceptual rooms** (works for CS, math, physics, biology, medicine, law, economics, history — in any language).
- Each room teaches **intuition first, formalism second**, with KaTeX math, live interactive sliders, and optional Manim animations (`samples/manim_scenes.py`).
- Click **Challenge Gate** to drop the closed-book frosted shutter over the lesson and defend the core mechanism in your own words.
- A calibrated 10-point judge (**Intuition 4 + Domain Rigor Axis 4 + Clarity 2**, pass threshold `≥ 8/10`) scores mechanism over keyword parroting with strict single-axis penalties.
- Score `< 8/10`? The question is **burned immediately**. Debrief your blind spot inline, then click **Draw Fresh Question (New Angle)** to face an unseen angle.
- Clear every room to unlock the **3-Phase Bloom Boss**.

### 2. YouTube Lecture Mode
- Paste any YouTube lecture URL *(requires `yt-dlp` and `ffmpeg`)* to compile **4 spoiler-audited Auto-Pause stops** + a **3-Phase Bloom Boss**.
- Playback pauses right *before* the lecturer reveals a key step — lock in your prediction and confidence before continuing.
- Shortcuts: `Space` play/pause · `←`/`→` ±15s · `F` fullscreen · `S` capture frame · `Q` park a question.

### 3. Question Park (`Q`) & Notebook → Markdown Notes
- Press `Q` anytime to park questions mid-flow and discuss them with full room/transcript context.
- After defeating the Boss, upload handwritten notebook pages by drag-and-drop or LAN QR code from your phone. Grasp inspects your pages (multimodal vision across all supported providers) and synthesizes an Obsidian-compatible atomic Markdown note + MOC index into `./notes/` (or your vault via `GRASP_NOTES_DIR`).

---

## Architecture

Zero third-party Python dependencies. Pure stdlib server + vanilla JS frontend:

- `server.py` — `ThreadingHTTPServer`, strict server-side room/stop/Boss gating, hidden rubric sanitization (never sent to DevTools), `/api/config`, and LAN mobile upload (`/m/<lesson_id>`).
- `compiler.py` — Multi-provider stdlib LLM router (`claude-cli`, `openai`, `ollama`, `anthropic`, `gemini`), Room Mode & YouTube compilers, calibrated judge, fresh-angle generator, sample lesson seeder, and multimodal Markdown note synthesizer.
- `samples/` — Bundled English sample lesson (`flow-matching-en/lesson.json`) and reproducible Manim Community script (`manim_scenes.py`) for the 3 concept films in `static/samples/flow-matching-en/`.
- `static/` — Minimal Swiss dark architectural workspace (`Instrument Sans` + `IBM Plex Mono` + `Newsreader` + KaTeX + responsive mobile layout).
- `tests/test_grasp.py` — Self-contained end-to-end backend, provider, and sample-asset test suite (no live LLM calls required).

## Tests

```bash
python3 -m unittest discover -s tests -v
```
