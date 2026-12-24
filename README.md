# Grasp (Grasp of Knowledge)

[![CI](https://github.com/uuu4/grasp/actions/workflows/ci.yml/badge.svg)](https://github.com/uuu4/grasp/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-e0a43e.svg)](LICENSE)

**Don't consume lectures. Beat them.**

Grasp is a local, zero-dependency, topic-agnostic **active-recall learning engine** that refuses to let you fake understanding. Instead of passive summaries, podcasts, or multiple-choice quizzes, Grasp turns any topic, PDF, notes, or YouTube lecture into **roguelike closed-book mastery rooms**, **Manim & interactive concept labs**, **3-phase Bloom's Taxonomy Boss fights**, and **atomic Markdown study notes**.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/demo-math.gif" alt="Math & ML — MIT 6.S184 Flow Matching & Diffusion Manim animations and closed-book gate" width="100%" /><br/>
      <strong>Math &amp; ML · Flow Matching &amp; Diffusion</strong><br/>
      <sub>Manim ODE &amp; Euler stability animations · closed-book frosted shutter</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/demo-physics.gif" alt="Physics — Quantum Tunneling continuous Schrodinger wave and exponential STM lab" width="100%" /><br/>
      <strong>Physics · Quantum Tunneling &amp; STM</strong><br/>
      <sub>Continuous Schrödinger wave across V₀ &gt; E · exponential barrier lab</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="assets/demo-biology.gif" alt="Molecular Biology — CRISPR-Cas9 3D DNA double helix R-loop unzip and NHEJ vs HDR repair" width="100%" /><br/>
      <strong>Molecular Biology · CRISPR-Cas9</strong><br/>
      <sub>3D DNA double-helix R-loop cleavage · NHEJ knockout vs. HDR donor repair</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/demo-systems.gif" alt="Computer Systems — OS Virtual Memory 2D MMU translation schematic and thrashing sparkline" width="100%" /><br/>
      <strong>Computer Systems · OS Virtual Memory</strong><br/>
      <sub>Interactive 2D MMU address schematic · thrashing collapse sparkline</sub>
    </td>
  </tr>
</table>

Ships with **eight built-in English sample lessons** spanning Math, AI, Physics, Chemistry, Molecular Biology, and Computer Systems. Four are showcase lessons — *MIT 6.S184 · Flow Matching & Diffusion* (3 reproducible Manim animations + interactive labs), *Quantum Mechanics · Quantum Tunneling & Potential Barriers* (continuous Manim Schrödinger wave + exponential STM curve + STM feedback `schematic`), *Molecular Biology · CRISPR-Cas9 Gene Editing* (3D DNA double-helix Manim animations for PAM/R-loop cleavage & NHEJ vs. HDR + off-target cliff curve), and *Operating Systems · Virtual Memory & Paging* (2D vector `schematic` MMU translation & thrashing simulations + EAT `parametric_curve`). Four more were compiled by Grasp itself from a one-line topic with `--manim`, then reviewed and corrected before bundling — *Galois Theory: Why the Quintic Has No Formula*, *How Does a Hash Table Stay Fast as It Grows?*, *Transformers: How Words Learn to Look at Each Other*, and *Why Does Soap Clean Grease?* — so you can run Grasp in **30 seconds** with zero setup. Custom topics you compile automatically generate interactive 2D `schematic` and `parametric_curve` labs; start with `python3 server.py --manim` to also render on-demand local Manim animations for your own rooms. Works with **OpenAI, OpenRouter, Groq, DeepSeek, local Ollama, Claude Code CLI, Anthropic API, or Gemini API**, with in-app diagnostics and `Test Connection`.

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
```

Start Grasp with **one** of the following commands,
depending on how Python 3.10+ is installed.

**macOS / Linux**

```bash
python3 server.py --open
```

**Windows** (or any system where `python` runs Python 3.10+)

```powershell
python server.py --open
```

Open **http://127.0.0.1:8765** *(optional CLI flags: `--port 8765`, `--provider ollama`, `--model ...`, `--manim`, `--open`)*. All eight built-in English sample lessons (**Flow Matching & Diffusion**, **Quantum Tunneling & Potential Barriers**, **CRISPR-Cas9 Gene Editing**, **Virtual Memory & Paging**, **Galois and the Quintic**, **Hash Tables**, **Transformers**, and **Soap vs. Grease**) are ready to open from the sample library. You can also inspect or configure your LLM backend directly inside the lesson menu (**Configure** → **Test Connection**, saved locally to `.env` with `0600` permissions, strictly restricted to localhost).

### Optional: Local Manim Hook for Custom Topics (`--manim`)

The bundled samples ship with pre-rendered Manim MP4s and interactive labs out of the box (zero extra installs). When you compile **your own** topics, Grasp automatically builds interactive 2D `schematic` and `parametric_curve` labs. If you also want locally rendered Manim animations for custom rooms (e.g., waves, 3D molecules, geometric flows), launch Grasp with `--manim` (or set `GRASP_MANIM=1` in `.env`):

```bash
python3 server.py --manim --open
```

- Automatically detects a local `manim` binary or `uv` (`uv run --with manim manim`) — still zero `pip install` inside Grasp.
- Adds a **Render Manim** button inside unlocked rooms plus an opt-in checkbox when compiling a new Room Lesson (with 1-shot automatic error repair).
- **Safety-gated by default:** opt-in only, localhost + CSRF token required, strict Python AST gate (allows only `manim`, `numpy`, `math`; blocks filesystem, network, subprocess, `eval`/`exec`, and dunder escapes), and strips API keys from the render subprocess environment.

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
- Enter any topic, paste lecture notes, or drop a `.pdf` / `.md` / `.txt` file to compile **3–6 progressive conceptual rooms** with live stage progress and real server-side cancellation (works for CS, math, physics, biology, medicine, law, economics, history — in any language).
- Each room teaches **intuition first, formalism second**, with KaTeX math, live interactive labs (automatic declarative `schematic` 2D vector mechanism animations with bit-strips, tables, memory/slot grids, live sparkline meters, animated data rails, and click-to-predict spatial checks — plus safe zero-`eval` `parametric_curve` plotters with mandatory **Predict First** prompts), and optional Manim animations (`samples/manim_scenes.py`).
- Press `G` (or click **Hide →**) to collapse the Gate Exam panel for distraction-free reading, highlight any confusing sentence on desktop to **Park selection (`Q`)**, and type `$...$` in Gate/Boss answers for an automatic live KaTeX preview.
- Click **Challenge Gate** to drop the closed-book frosted shutter over the lesson and defend the core mechanism in your own words.
- A calibrated 10-point judge (**Intuition 4 + Domain Rigor Axis 4 + Clarity 2**, pass threshold `≥ 8/10` with at least `3/4` on both 4-point axes) scores mechanism over keyword parroting with strict single-axis penalties.
- Below that? The question is **burned immediately**. Debrief your blind spot inline, then click **Draw Fresh Question →** to face an unseen angle.
- Clear every room to unlock the **3-Phase Bloom Boss**.
- Open **Review mistakes** in the lesson menu to revisit burned questions from cleared rooms across all your lessons. Try the prompt from memory, then reveal the original feedback and compare it with your old answer. Practice never changes gate scores or Boss progress.
  - **Again** brings the card back in 10 minutes and restarts its schedule. **Remembered** spaces reviews by 1, 3, 7, 14 and then 30 days.
  - Reviews use no LLM calls. Your practice text stays in the browser. Grasp saves the schedule with your local progress, clears it on reset and leaves it out of curriculum exports.
- Share any curriculum as a portable, clean **`.grasp.json`** (`format_version: 1`) from the lesson menu (**Export / Import / Reset / Delete**).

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

- `server.py` — `ThreadingHTTPServer`, strict server-side room/stop/Boss gating, hidden rubric sanitization, per-route body caps, localhost + Host + CSRF-guarded `/api/config` & `/api/config/test`, background compile jobs with real cancel (`/api/jobs/*`), portable `.grasp.json` export/import, and LAN mobile upload (`/m/<lesson_id>`).
- `compiler.py` — Multi-provider stdlib LLM router (`claude-cli`, `openai`, `ollama`, `anthropic`, `gemini`), LaTeX-safe JSON extraction + fallback repair ladder, atomic locked `lesson.json` writes, declarative `visual_spec` validator + safe ASCII math parser, Room Mode & YouTube compilers, calibrated judge, sample seeder, and multimodal Markdown note synthesizer.
- `samples/` — Eight bundled English samples across disciplines (`flow-matching-en`, `quantum-tunneling-en`, `crispr-cas9-en`, `virtual-memory-en`, `galois-quintic-en`, `hash-table-en`, `transformers-en`, and `soap-grease-en`), combining reproducible Manim animations in `manim_scenes.py` (continuous ODE flows, Schrödinger wave tunneling, 3D rotating DNA double helices) with declarative 2D `schematic` hardware/protocol simulations and `parametric_curve` explorers.
- `static/` — Minimal Swiss dark architectural workspace (`Instrument Sans` + `IBM Plex Mono` + `Newsreader` + KaTeX + responsive desktop/tablet/mobile layout + unified Swiss `mobile.html`).
- `tests/test_grasp.py` — Self-contained end-to-end backend, security, provider, visual-validator, job-cancel, and import/export test suite (no live LLM calls required).

## License

MIT — see [`LICENSE`](LICENSE).

## Tests

```bash
python3 -m unittest discover -s tests -v
```
