# Grasp (Grasp of Knowledge)

[![CI](https://github.com/uuu4/grasp/actions/workflows/ci.yml/badge.svg)](https://github.com/uuu4/grasp/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-e0a43e.svg)](LICENSE)

**Don't consume lectures. Beat them.**

Grasp is a local, zero-dependency, topic-agnostic **active-recall learning engine** that refuses to let you fake understanding. Instead of passive summaries, podcasts, or multiple-choice quizzes, Grasp turns any topic, PDF, notes, or YouTube lecture into **roguelike closed-book mastery rooms**, **Manim & interactive concept labs**, **3-phase Bloom's Taxonomy Boss fights**, and **atomic Markdown study notes**.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/demo-math.gif" alt="Math & ML — MIT 6.S184 Flow Matching & Diffusion Manim animations and closed-book gate" width="100%" /><br/>
      <strong>Math &amp; ML · Flow Matching &amp; Diffusion</strong><br/>
      <sub>Manim ODE &amp; Euler stability animations · closed-book questions</sub>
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
| **Core loop** | Passive reading & summaries ("illusion of competence") | Clear a closed-book Gate to unlock the next room |
| **On a wrong answer** | Hands you the answer immediately | **Burns (disqualifies)** the question, debriefs your mental gap, and rolls a fresh unseen angle |
| **Visual intuition** | Wall of text | **Manim mathematical animations + live interactive sliders** inside each room |
| **Question format** | Multiple-choice crutches or shallow recall | Free-form intuition + technical/edge-case defense (`0–10` calibrated rubric) |
| **End-of-lesson test** | None | **3-Phase Bloom Boss**: `Apply` → fresh-domain `Transfer` → flawed-claim `Evaluate` |
| **Notes** | Auto-generated before you think | Synthesized *after* you beat the Boss from handwritten notebook photos + breakthroughs |
| **Backends & cost** | Locked into one paid SaaS | **Bring any model** — free local Ollama, Claude Code CLI ($0 API), OpenAI/OpenRouter/Groq/DeepSeek, Anthropic, or Gemini |

---

## 30-Second Quickstart

**The core app runs on Python 3.10+ with no pip dependencies.** For video imports, see [YouTube Lecture Mode](#2-youtube-lecture-mode).

```bash
git clone https://github.com/uuu4/grasp.git
cd grasp
```

Start Grasp with **one** of the following commands, depending on how Python 3.10+ is installed.

**macOS / Linux**

```bash
python3 server.py --open
```

**Windows** (or any system where `python` runs Python 3.10+)

```powershell
python server.py --open
```

Open **http://127.0.0.1:8765**. Optional CLI flags include `--port 8765`, `--provider ollama`, `--model ...`, and `--open`.

**My library** starts empty. Choose **PDF or notes** to preview a document, **YouTube** for a video, or type a topic. You can also import a `.grasp.json` file. Use **New lesson** to add more later.

**Continue learning** opens your last unfinished lesson, including the room or playlist video you visited in this browser. Search by lesson or chapter title to jump to a saved lesson. Chapters you haven't generated yet open in the course outline without a model call.

**Sample library** has eight lessons you can read without connecting a model. Grading needs a connected model. Sample progress stays separate from your personal library, including progress from earlier versions. Use the lesson menu to reset a sample.

To try **Interactive Manim**, open **Flow Matching & Diffusion**, select **t = 0.5**, then switch to **Live lab**. The slider starts at the selected time. You can also scrub a clip, step one frame at a time, or change playback speed. The clips are pre-rendered. The companion labs run in your browser. New room lessons can reuse bundled scenes for flow transport, Euler stability, Brownian scaling, or quantum tunneling when the topic matches.

Open the [**Live Lab preview**](http://127.0.0.1:8765/?preview_stage=labs) on the default local server. Try doubling the speed of the cart, then select momentum. In [Opening night](http://127.0.0.1:8765/?preview_stage=labs&example=lab), select a person and switch between the graph and timeline. Each view remembers its position while the room stays open. All 16 examples run locally without a model, library changes or Gate attempts.

New rooms can include a graph, hierarchy, flow, timeline, comparison, matrix or simulation. A single prediction can connect two views. The model supplies [structured data](LIVE_LABS.md) alongside the lesson. The browser handles layout, playback and calculations. No extra packages or rendering service are needed.

When a saved room has no visual, Grasp first tries the eight existing examples covering recurrence, attention, binary search and exponential decay. If none match, it can use an explicit Markdown table, dated list or numbered sequence from that room. Unstructured prose can stay text-only. These local fallbacks need no regeneration. PDF **Text only** and `GRASP_VISUALS=off` disable automatic selection.

Use the same controls to play, pause, step, scrub, reset, change speed or enter full screen. The slider moves by frame, step or parameter value. Unanswered diagram predictions stop forward seeking. Linked Manim scenes follow the corresponding lab value when the clip contains that state. Independent settings such as wave phase and barrier width keep their own positions.

Use **Configure** → **Test Connection** in the lesson menu to check your LLM backend. Configuration is saved locally to `.env` and can only be changed from localhost.

### Optional: Local Manim Hook for Custom Topics (`--manim`)

The bundled samples ship with pre-rendered Manim MP4s and interactive labs out of the box (zero extra installs). When you compile **your own** topics, Grasp automatically builds interactive 2D `schematic` and `parametric_curve` labs. If you also want locally rendered Manim animations for custom rooms (e.g., waves, 3D molecules, geometric flows), launch Grasp with `--manim` (or set `GRASP_MANIM=1` in `.env`):

```bash
python3 server.py --manim --open
```

- Automatically detects a local `manim` binary or `uv` (`uv run --with manim manim`) — still zero `pip install` inside Grasp.
- Adds a **Render Manim** button inside unlocked rooms and a checkbox when creating a lesson from a topic or pasted notes. PDF generation only uses the selected pages and a single model request. You can request a render separately after opening a room.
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

### PDF preview and Course Mode

1. Choose **PDF or notes** or attach a PDF in **New lesson → File or topic**. Grasp first tries `pdftotext`, then the optional Python module `pypdf`. If neither returns text, the browser loads the bundled PDF.js worker from the local Grasp server. No npm or pip install is needed. Image-only scans need a text copy. Grasp does not run OCR.
2. Check **PDF type** and **Study mode** independently. Local rules use headings, publication markers, text density and, when available, PDF.js bookmarks and page orientation. Types include textbook, lecture notes, slides and research paper. A long set of notes can become a course. A short book can fit in one lesson.
3. Pick **One lesson**, **Page range** or **Course Mode**. Page numbers count physical PDF pages from 1, including blank pages. Expand a chapter to see its opening text. **Edit chapters** lets you rename, split, merge and move boundaries before saving.
4. **Save course** writes the plan and extracted text to the local Grasp server under `GRASP_DATA_DIR/.courses/`. It makes no model request. The original PDF is discarded. A course has one library card with progress across chapters.
5. Choose **Preview** beside a chapter to inspect the extracted pages and input estimate. **Create lesson** sends the selected text, physical page markers, title, document type and lesson instructions to the configured model. Reopening a generated chapter uses its saved lesson and progress. **Delete course** removes the plan, extracted chapters and their generated lessons.

#### Checking PDF sources

- **Preview extracted text** lets you read the selection before generating. Grasp flags empty pages, unreadable characters and possible table, column or formula layout issues. Check the original document if reading order looks wrong.
- Each new PDF room requires one to three supporting quotes. **Check source** highlights the passage on its numbered page with the surrounding text. Grasp matches the quoted text against the indicated page after normalizing whitespace and Unicode. A matching quote establishes where the passage appears. You still need to check the explanation against it.
- Missing evidence, out-of-range pages, unmatched quotes and invalid JSON stop generation without saving a partial lesson or silently spending another request. Retry the affected chapter after reviewing the selection. **New copy** and smaller chapter ranges create standalone lessons, preserving the original course and its progress.
- Earlier lessons remain usable. New evidence is available on newly generated PDF lessons. The dedicated source excerpts are hidden during closed-book questions and omitted from curriculum exports.
- Both PDF modes request optional Live Labs together with the lesson in one model call. Grasp checks numerical table values and timeline dates against the selected text locally. This cannot establish that a value belongs in a particular row or that the explanation is correct. A rejected visual leaves the lesson and its source checks intact.

#### Controlling PDF input

**Adjust** shows source and instruction counts. **Concise** is the PDF default. It requests 100–160 words per room, a worked example, one exact excerpt, an application question and three final challenges for the lesson. **Detailed** requests 350–650 words per room and supports the full visual schema. Both use every selected page. A shorter answer can also reduce generation time. You can change the number of rooms for a single course chapter without changing the rest of the course.

Choose **Text only** to omit visual instructions, narrow the selection, or set an input token limit. The browser remembers the limit for this site. The server rechecks the full prompt before calling the model. Preview and course saving use no model calls.

The default estimate runs locally with the Python standard library. For a matching local tokenizer, set `GRASP_TOKENIZER_FILE` to a compatible `tokenizer.json` and make the optional `tokenizers` module available. Grasp never fetches tokenizer files. `GRASP_PDF_INPUT_LIMIT` sets an optional server ceiling. If both limits are set, the lower one applies. These limits cover the PDF lesson prompt only. Provider formatting, generated answers and later grading requests can add usage.

There is no page-count cutoff. Sections fit the existing 45,000-character source allowance per lesson, including page markers. Actual token usage varies by model and language. If a manual edit exceeds the allowance, split the chapter or select fewer pages. A single oversized page needs a shorter pasted excerpt. Files above 256 MiB use the browser reader directly. Requests that transfer extracted text to the local server are limited to 64 MiB of JSON.

#### Claude CLI generation

Use a current Claude Code CLI with [streaming output](https://code.claude.com/docs/en/headless#stream-responses). PDF and YouTube lessons run a single tool-free generation. Grasp reports connection status and the number of response characters received. Only the final result can become a lesson. The Sonnet and Opus aliases use low effort for these structured tasks. Progress contains no answer text.

By default the CLI allows 120 seconds without new content and 480 seconds total, so a long response can keep streaming past four minutes. Override these with positive integers in `GRASP_CLAUDE_IDLE_SECONDS` and `GRASP_CLAUDE_MAX_SECONDS`. Cancel stops local generation. Your provider may already have counted input or partial output. Grasp does not automatically resubmit a failed PDF or video lesson.

See the [development roadmap](ROADMAP.md) for the next work on source accuracy and the study interface.

### 1. Roguelike Room Mode (Any Topic, Notes, or PDF)

Topic and note lessons use two additional model requests by default to check facts and grading criteria. Set `GRASP_FACTCHECK=off` to skip these checks. PDF lessons use local source matching and local visual fallbacks to stay within the previewed budget.
- Enter any topic, paste lecture notes, or drop a `.pdf` / `.md` / `.txt` file to compile **3–6 progressive conceptual rooms** with live stage progress and real server-side cancellation (works for CS, math, physics, biology, medicine, law, economics, history — in any language).
- Each room teaches **intuition first, formalism second**, with KaTeX math, live interactive labs (automatic declarative `schematic` 2D vector mechanism animations with bit-strips, tables, memory/slot grids, live sparkline meters, animated data rails, and click-to-predict spatial checks — plus safe zero-`eval` `parametric_curve` plotters with mandatory **Predict First** prompts), and optional Manim animations (`samples/manim_scenes.py`).
- In **Reading Mode**, open **Room 1 of 3** (or the current room number) to see the lesson outline. Jump to any unlocked room using the list or the progress bar. Expand a PDF page reference to check the original passage.
- Press `G` to jump between the reading and the Gate. Choose **Challenge Gate** when you're ready to answer one question from memory. The reading and source passages stay hidden until you submit.
- Press `Q` to open **Questions**. On desktop, highlight a confusing sentence to save it for later. Type `$...$` in Gate or Boss answers for a live KaTeX preview.
- A calibrated 10-point judge (**Intuition 4 + Domain Rigor Axis 4 + Clarity 2**, pass threshold `≥ 8/10` with at least `3/4` on both 4-point axes) scores mechanism over keyword parroting with strict single-axis penalties.
- A missed question is **burned**. Open **Review answer and score** for the breakdown or **Discuss this mistake** for a follow-up. Choose **Read again** to revisit the room or **Reroll** for a new question on the same concept.
- Clear every room to unlock the **3-Phase Bloom Boss**. Open the **Bloom Boss** menu to see your progress. **Strike** submits your answer. If you miss, use the hint to edit the same answer and **Strike again**. After the last phase, choose **Open notes**.
- In both challenges, submit with `Ctrl+Enter` or `⌘+Enter`. Drafts stay in memory while you move between rooms and the Boss. Reloading or switching lessons clears them.
- **Daily review** shows how many missed questions from cleared rooms are due. Open it from **My library** or choose **Review mistakes** in the lesson menu. Sample reviews stay separate from your own lessons. Try the prompt from memory, then reveal the original feedback and compare it with your old answer. Practice never changes gate scores or Boss progress.
  - **Again** brings the card back in 10 minutes and restarts its schedule. **Remembered** spaces reviews by 1, 3, 7, 14 and then 30 days.
  - Reviews use no LLM calls. Your practice text stays in the browser. Grasp saves the schedule with your local progress, clears it on reset and leaves it out of curriculum exports.
- Share any curriculum as a portable, clean **`.grasp.json`** (`format_version: 1`) from the lesson menu (**Export / Import / Reset / Delete**).

### 2. YouTube Lecture Mode

One video creates one lesson. A watch link with a playlist parameter defaults to **This video**. **Preview video** checks the transcript and input size before using a model. You can paste timestamps and text or open a VTT, SRT or timestamped TXT file with no optional tools. For start-only transcripts, enter the video length too.

For automatic retrieval, Grasp uses `yt-dlp` with Deno or Node.js. It prefers the video's original language and also looks for English and Turkish. The preview distinguishes creator captions, automatic captions and translations. FFmpeg is optional for manual frame capture. The project can use a newer Python for `yt-dlp` while the app still runs on Python 3.10.

On Windows, run these commands from the project folder using Python 3.12 for the optional tools.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -U "yt-dlp[default]"
```

If the Windows launcher cannot find Python 3.12, use the full path to that interpreter in place of `py -3.12`. On macOS or Linux, use `python3 -m venv .venv` and `.venv/bin/python -m pip install -U "yt-dlp[default]"`.

Restart Grasp after updating its code. It checks the project’s `.venv`, the running Python environment and then the system PATH for `yt-dlp`. No activation is required.

- Review original timestamps, gaps of 45 seconds or more and the percentage of time covered by timed captions. Coverage measures time, not transcription accuracy. Preview links jump to the corresponding time on YouTube.
- The default is the whole video. Choose an optional start and end, or a creator chapter, to study a smaller interval as one lesson. Grasp excludes captions that cross a boundary. For start-only text it uses the next start as the boundary.
- Set an input token limit in the preview or configure `GRASP_YOUTUBE_INPUT_LIMIT`. The lower value applies. The Ollama integration reserves 4,096 of its 16,384 context tokens for output. The local estimate includes instructions and every selected caption with its time in seconds. A local `GRASP_TOKENIZER_FILE` also works here. Provider counts and wrappers can differ.
- An over-budget selection blocks generation. **Find a range that fits** suggests an end time for approval. Grasp never shortens the request automatically. A preview is reusable for up to 30 minutes, subject to a 16-preview memory limit.
- Generation uses one model request. Grasp checks each prediction against an actual caption and quote, then pauses just before the cited moment. Caption matching cannot verify the lecturer’s on-screen material or the model’s interpretation.
- The preview shows how many predictions to expect. Typical targets are 1–2 for 5–15 minutes, 2–4 for 15–30 minutes and 4–6 for 30–60 minutes. Long lectures can have up to eight. Sparse captions and long gaps lower the count. The model picks the relevant concepts within the same lesson.
- Open **Transcript** during playback to search and replay watched passages. After the reveal, the corresponding caption is marked with its prediction number. Reopening a saved video or range preserves progress and costs no model tokens. Only the selected captions are saved with the local lesson.
- Shortcuts: `Space` play/pause · `←`/`→` ±15s · `F` fullscreen · `S` capture frame · `Q` park a question.

#### Playlist Course Mode

Paste a public or unlisted playlist or select **Whole playlist** on a watch link. Grasp fetches an ordered list of video metadata. The preview notes duplicate and unavailable entries. **Save course** stores the list locally with zero model calls. Reimporting opens the saved course.

Preview one video in the course to fetch its captions and check its input size. Full-video lessons and progress are shared across playlists. Choosing a shorter time range creates a separate lesson. Removing a playlist keeps the generated videos in your library. A playlist is a snapshot of the order at import time.

### 3. Question Park (`Q`) & Notebook → Markdown Notes
- Press `Q` anytime to park questions mid-flow and discuss them with full room/transcript context.
- After defeating the Boss, upload handwritten notebook pages by drag-and-drop or LAN QR code from your phone. Grasp inspects your pages (multimodal vision across all supported providers) and synthesizes an Obsidian-compatible atomic Markdown note + MOC index into `./notes/` (or your vault via `GRASP_NOTES_DIR`).

---

## Architecture

Zero third-party Python dependencies. Pure stdlib server + vanilla JS frontend:

- `courses.py`, `pdf_source.py` and `static/course.js` handle PDF plans, source matching, input estimates and chapter generation. The [PDF.js license](static/vendor/pdfjs/LICENSE) covers the two bundled legacy modules from `pdfjs-dist@6.5.438`.
- `server.py` — `ThreadingHTTPServer`, strict server-side room/stop/Boss gating, hidden rubric sanitization, per-route body caps, localhost + Host + CSRF-guarded `/api/config` & `/api/config/test`, background compile jobs with real cancel (`/api/jobs/*`), portable `.grasp.json` export/import, and LAN mobile upload (`/m/<lesson_id>`).
- `compiler.py` — Multi-provider stdlib LLM router (`claude-cli`, `openai`, `ollama`, `anthropic`, `gemini`), LaTeX-safe JSON extraction + fallback repair ladder, atomic locked `lesson.json` writes, declarative `visual_spec` validator + safe ASCII math parser, Room Mode & YouTube compilers, calibrated judge, library index, and multimodal Markdown note synthesizer.
- `samples/` — Eight bundled English samples across disciplines (`flow-matching-en`, `quantum-tunneling-en`, `crispr-cas9-en`, `virtual-memory-en`, `galois-quintic-en`, `hash-table-en`, `transformers-en`, and `soap-grease-en`), combining reproducible Manim animations in `manim_scenes.py` (continuous ODE flows, Schrödinger wave tunneling, 3D rotating DNA double helices) with declarative 2D `schematic` hardware/protocol simulations and `parametric_curve` explorers.
- `static/` — Minimal Swiss dark architectural workspace (`Instrument Sans` + `IBM Plex Mono` + `Newsreader` + KaTeX + responsive desktop/tablet/mobile layout + unified Swiss `mobile.html`).
- `tests/test_grasp.py` — Self-contained end-to-end backend, security, provider, visual-validator, job-cancel, and import/export test suite (no live LLM calls required).
- `tests/test_courses.py` covers reader order, type suggestions, page boundaries, concurrent jobs, cancellation, retries and the exact pages in model requests.

## License

MIT — see [`LICENSE`](LICENSE).

## Tests

```bash
python3 -m unittest discover -s tests -v
```
