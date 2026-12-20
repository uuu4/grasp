#!/usr/bin/env python3
"""Grasp (Grasp of Knowledge) — Topic-agnostic Room & YouTube lesson compiler and multi-provider AI engine.

Zero pip dependencies (Python stdlib only): supports local Claude Code CLI (`claude -p`),
OpenAI-compatible APIs (OpenAI, OpenRouter, Groq, DeepSeek, vLLM), local Ollama,
Anthropic API, and Google Gemini API.
"""
from __future__ import annotations

import base64
import glob
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent


def _load_dotenv(path: Path) -> None:
    """Load simple KEY=VALUE pairs from a local .env file without overriding existing env vars."""
    if not path.exists() or not path.is_file():
        return
    try:
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in ("'", '"'):
                v = v[1:-1]
            if k:
                os.environ.setdefault(k, v)
    except Exception:
        pass


_load_dotenv(BASE_DIR / ".env")

DATA_DIR = Path(os.environ.get("GRASP_DATA_DIR") or (BASE_DIR / "data" / "lessons")).expanduser()
SAMPLES_DIR = BASE_DIR / "samples"
VAULT_KNOWLEDGE = Path(
    os.environ.get("GRASP_NOTES_DIR")
    or os.environ.get("GRASP_VAULT_DIR")
    or (BASE_DIR / "notes")
).expanduser()
CLAUDE_BIN = os.environ.get("GRASP_CLAUDE_BIN", "claude")
DEFAULT_MODEL = os.environ.get("GRASP_MODEL", "")

_DEFAULT_MODELS = {
    "claude-cli": "sonnet",
    "openai": "gpt-4o-mini",
    "ollama": "qwen2.5:14b",
    "anthropic": "claude-sonnet-4-20250514",
    "gemini": "gemini-2.5-flash",
}

# Cache resolved YouTube direct stream URLs per video_id (valid for ~4h, refresh every 30m)
_STREAM_CACHE: dict[str, tuple[float, str]] = {}


def get_lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def extract_video_id(url: str) -> str:
    url = url.strip()
    m = re.search(r"(?:v=|youtu\.be/|embed/|shorts/)([A-Za-z0-9_-]{11})", url)
    if m:
        return m.group(1)
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", url):
        return url
    raise ValueError("No valid YouTube URL or video ID found.")


def format_ts(sec: float) -> str:
    sec = max(0, int(round(sec)))
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    if h > 0:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def resolve_stream_url(video_id: str, force: bool = False) -> str:
    now = time.time()
    if not force and video_id in _STREAM_CACHE:
        ts, url = _STREAM_CACHE[video_id]
        if now - ts < 1800:
            return url
    yt_url = f"https://www.youtube.com/watch?v={video_id}"
    fmt = "bestvideo[height<=720][vcodec^=avc1]/best[height<=720][ext=mp4]/bestvideo[height<=720]"
    r = subprocess.run(
        ["yt-dlp", "--no-warnings", "-f", fmt, "-g", yt_url],
        capture_output=True, text=True, timeout=30, check=True,
    )
    stream = r.stdout.strip().splitlines()[0]
    _STREAM_CACHE[video_id] = (now, stream)
    return stream


def capture_frame(video_id: str, time_sec: float, out_path: Path) -> Path:
    """Capture a crisp HD JPEG frame at `time_sec` from YouTube via yt-dlp + ffmpeg."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    ts_str = f"{max(0.0, float(time_sec)):.2f}"
    last_err = ""
    for attempt in range(2):
        try:
            stream = resolve_stream_url(video_id, force=(attempt > 0))
            r = subprocess.run(
                [
                    "ffmpeg", "-y", "-ss", ts_str, "-i", stream,
                    "-frames:v", "1", "-q:v", "2", str(out_path),
                    "-loglevel", "error",
                ],
                capture_output=True, text=True, timeout=35,
            )
            if r.returncode == 0 and out_path.exists() and out_path.stat().st_size > 1000:
                return out_path
            last_err = r.stderr.strip()
        except Exception as exc:
            last_err = str(exc)

    # Reliable fallback: yt-dlp --download-sections (handles strict signed URLs)
    yt_url = f"https://www.youtube.com/watch?v={video_id}"
    t0 = max(0, int(time_sec))
    t1 = t0 + 2
    with tempfile.TemporaryDirectory(prefix="grasp-cap-") as td:
        clip_tpl = os.path.join(td, "clip.%(ext)s")
        r = subprocess.run(
            [
                "yt-dlp", "--no-warnings", "-f", "bestvideo[height<=720]/best[height<=720]",
                "--download-sections", f"*{t0}-{t1}",
                "-o", clip_tpl, yt_url,
            ],
            capture_output=True, text=True, timeout=60,
        )
        clips = glob.glob(os.path.join(td, "clip.*"))
        if clips:
            subprocess.run(
                ["ffmpeg", "-y", "-i", clips[0], "-frames:v", "1", "-q:v", "2", str(out_path), "-loglevel", "error"],
                check=True, timeout=25,
            )
            if out_path.exists() and out_path.stat().st_size > 1000:
                return out_path
        raise RuntimeError(f"Could not capture frame ({ts_str}s): {last_err or r.stderr[:240]}")


def fetch_youtube_metadata_and_transcript(video_id: str) -> tuple[dict[str, Any], str]:
    yt_url = f"https://www.youtube.com/watch?v={video_id}"
    with tempfile.TemporaryDirectory(prefix="grasp-sub-") as td:
        r = subprocess.run(
            [
                "yt-dlp", "--no-warnings", "--skip-download", "--dump-single-json",
                "--write-sub", "--write-auto-sub", "--sub-lang", "en,tr",
                "--sub-format", "vtt", "-o", os.path.join(td, "v"), yt_url,
            ],
            capture_output=True, text=True, timeout=60,
        )
        if r.returncode != 0:
            raise RuntimeError(f"Could not fetch video metadata: {r.stderr[:300]}")
        meta = json.loads(r.stdout)
        vtts = glob.glob(os.path.join(td, "*.vtt"))
        if not vtts:
            # Separate pass to write vtt (--dump-single-json sometimes skips file write)
            subprocess.run(
                [
                    "yt-dlp", "--no-warnings", "--skip-download",
                    "--write-sub", "--write-auto-sub", "--sub-lang", "en,tr",
                    "--sub-format", "vtt", "-o", os.path.join(td, "v"), yt_url,
                ],
                capture_output=True, text=True, timeout=60,
            )
            vtts = glob.glob(os.path.join(td, "*.vtt"))
        if not vtts:
            raise RuntimeError("No English or Turkish subtitles found for this video.")

        vtt = open(vtts[0], encoding="utf-8", errors="ignore").read()

    blocks = re.split(r"\n\s*\n", vtt)
    chunks: list[tuple[int, str, str]] = []
    seen: list[str] = []
    for b in blocks:
        m = re.search(r"(\d{2}:\d{2}:\d{2})\.\d+\s*-->\s*(\d{2}:\d{2}:\d{2})", b)
        if not m:
            continue
        ts = m.group(1)
        h, mn, s = map(int, ts.split(":"))
        sec = h * 3600 + mn * 60 + s
        raw_lines = [
            l for l in b.splitlines()
            if "-->" not in l and not l.startswith(("WEBVTT", "Kind:", "Language:"))
        ]
        for rl in raw_lines:
            clean = re.sub(r"<[^>]+>", "", rl).strip()
            if not clean:
                continue
            if seen and clean == seen[-1]:
                continue
            if len(seen) >= 2 and clean == seen[-2]:
                continue
            seen.append(clean)
            chunks.append((sec, format_ts(sec), clean))

    out: list[str] = []
    cur_bucket = -1
    buf: list[str] = []
    cur_ts = ""
    for sec, ts, line in chunks:
        bucket = sec // 45
        if bucket != cur_bucket and buf:
            out.append(f"[{cur_ts}] " + " ".join(buf))
            buf = []
        if not buf:
            cur_ts = ts
        buf.append(line)
        cur_bucket = bucket
    if buf:
        out.append(f"[{cur_ts}] " + " ".join(buf))

    return {
        "video_id": video_id,
        "title": meta.get("title") or video_id,
        "channel": meta.get("channel") or "",
        "duration_sec": int(meta.get("duration") or 0),
        "playable_in_embed": bool(meta.get("playable_in_embed", True)),
    }, "\n".join(out)


def _extract_json_block(text: str) -> Any:
    text = text.strip()
    text = re.sub(r"^```json\s*", "", text, flags=re.IGNORECASE)
    text = re.sub(r"^```\s*", "", text)
    text = re.sub(r"\s*```$", "", text)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, flags=re.DOTALL)
        if m:
            return json.loads(m.group(0))
        raise


def _ollama_host() -> str:
    return (os.environ.get("OLLAMA_HOST") or "http://127.0.0.1:11434").rstrip("/")


def _ollama_reachable(timeout: float = 0.6) -> bool:
    try:
        req = urllib.request.Request(f"{_ollama_host()}/api/tags", method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


def _first_ollama_model() -> str:
    try:
        req = urllib.request.Request(f"{_ollama_host()}/api/tags", method="GET")
        with urllib.request.urlopen(req, timeout=1.5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            models = data.get("models") or []
            if models and isinstance(models[0], dict) and models[0].get("name"):
                return str(models[0]["name"])
    except Exception:
        pass
    return _DEFAULT_MODELS["ollama"]


def resolve_provider() -> str:
    """Resolve active LLM provider from GRASP_PROVIDER or environment auto-detection."""
    explicit = (os.environ.get("GRASP_PROVIDER") or "auto").strip().lower()
    aliases = {
        "claude": "claude-cli",
        "claude_cli": "claude-cli",
        "claude-cli": "claude-cli",
        "openai": "openai",
        "openrouter": "openai",
        "ollama": "ollama",
        "anthropic": "anthropic",
        "gemini": "gemini",
        "google": "gemini",
    }
    if explicit and explicit != "auto":
        if explicit in aliases:
            return aliases[explicit]
        raise ValueError(
            f"Unsupported GRASP_PROVIDER='{explicit}'. Choose one of: auto, claude-cli, openai, ollama, anthropic, gemini."
        )
    if os.environ.get("OPENAI_API_KEY"):
        return "openai"
    if os.environ.get("ANTHROPIC_API_KEY"):
        return "anthropic"
    if os.environ.get("GEMINI_API_KEY"):
        return "gemini"
    if shutil.which(CLAUDE_BIN):
        return "claude-cli"
    if os.environ.get("OLLAMA_HOST") or _ollama_reachable():
        return "ollama"
    return "unconfigured"


def resolve_model(provider: str, model: str | None = None) -> str:
    if model:
        return model
    env_m = (os.environ.get("GRASP_MODEL") or DEFAULT_MODEL or "").strip()
    if env_m:
        return env_m
    if provider == "ollama":
        return _first_ollama_model()
    return _DEFAULT_MODELS.get(provider, "sonnet")


def get_provider_info() -> dict[str, Any]:
    """Return non-secret provider metadata for /api/config and startup diagnostics."""
    prov = resolve_provider()
    return {
        "provider": prov,
        "model": resolve_model(prov) if prov != "unconfigured" else "",
        "configured": prov != "unconfigured",
    }


def _http_post_json(url: str, payload: dict[str, Any], headers: dict[str, str], timeout: int) -> dict[str, Any]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req_headers = {"Content-Type": "application/json", **headers}
    req = urllib.request.Request(url, data=data, headers=req_headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="ignore")[:400]
        except Exception:
            pass
        raise RuntimeError(f"LLM API HTTP {exc.code}: {err_body or exc.reason}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Could not reach LLM endpoint ({url}): {exc.reason}") from exc


def _image_to_b64(path: Path) -> tuple[str, str]:
    mime = mimetypes.guess_type(str(path))[0] or "image/jpeg"
    return mime, base64.b64encode(path.read_bytes()).decode("ascii")


def _call_claude_cli_subprocess(
    prompt: str,
    model: str,
    tools: str = "",
    add_dirs: list[Path] | None = None,
    timeout: int = 120,
) -> str:
    """Invoke local subscription Claude CLI from a clean isolated /tmp cwd (zero API cost)."""
    with tempfile.TemporaryDirectory(prefix="grasp-cli-") as td:
        cmd = [
            CLAUDE_BIN, "-p",
            "--model", model,
            "--setting-sources", "local",
            "--disable-slash-commands",
            "--no-session-persistence",
            f"--tools={tools}",
        ]
        for d in add_dirs or []:
            cmd.extend(["--add-dir", str(d)])
        cmd.extend(["--", prompt])
        r = subprocess.run(cmd, cwd=td, capture_output=True, text=True, timeout=timeout)
        if r.returncode != 0:
            raise RuntimeError(f"Claude CLI error: {(r.stderr or r.stdout)[:400]}")
        return r.stdout.strip()


def _call_openai_api(prompt: str, model: str, images: list[Path] | None = None, timeout: int = 120) -> str:
    api_key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    base_url = (os.environ.get("OPENAI_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
    if not api_key and "api.openai.com" in base_url:
        raise RuntimeError("OPENAI_API_KEY is required when using GRASP_PROVIDER=openai.")
    if images:
        content: Any = [{"type": "text", "text": prompt}]
        for img in images:
            if img.exists():
                mime, b64 = _image_to_b64(img)
                content.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}})
    else:
        content = prompt
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    data = _http_post_json(
        f"{base_url}/chat/completions",
        {"model": model, "messages": [{"role": "user", "content": content}], "temperature": 0.3},
        headers=headers,
        timeout=timeout,
    )
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError(f"OpenAI-compatible API returned no choices: {str(data)[:300]}")
    msg = choices[0].get("message") or {}
    out = msg.get("content")
    if isinstance(out, list):
        return "".join(str(part.get("text", "")) for part in out if isinstance(part, dict)).strip()
    return str(out or "").strip()


def _call_ollama_api(prompt: str, model: str, images: list[Path] | None = None, timeout: int = 180) -> str:
    msg: dict[str, Any] = {"role": "user", "content": prompt}
    if images:
        enc = [_image_to_b64(p)[1] for p in images if p.exists()]
        if enc:
            msg["images"] = enc
    data = _http_post_json(
        f"{_ollama_host()}/api/chat",
        {"model": model, "messages": [msg], "stream": False, "options": {"temperature": 0.3}},
        headers={},
        timeout=timeout,
    )
    out = (data.get("message") or {}).get("content") or data.get("response") or ""
    return str(out).strip()


def _call_anthropic_api(prompt: str, model: str, images: list[Path] | None = None, timeout: int = 120) -> str:
    api_key = (os.environ.get("ANTHROPIC_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError("ANTHROPIC_API_KEY is required when using GRASP_PROVIDER=anthropic.")
    blocks: list[dict[str, Any]] = []
    for img in images or []:
        if img.exists():
            mime, b64 = _image_to_b64(img)
            blocks.append({"type": "image", "source": {"type": "base64", "media_type": mime, "data": b64}})
    blocks.append({"type": "text", "text": prompt})
    data = _http_post_json(
        "https://api.anthropic.com/v1/messages",
        {"model": model, "max_tokens": 4096, "messages": [{"role": "user", "content": blocks}]},
        headers={"x-api-key": api_key, "anthropic-version": "2023-06-01"},
        timeout=timeout,
    )
    parts = [str(b.get("text", "")) for b in (data.get("content") or []) if isinstance(b, dict) and b.get("type") == "text"]
    return "\n".join(parts).strip()


def _call_gemini_api(prompt: str, model: str, images: list[Path] | None = None, timeout: int = 120) -> str:
    api_key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is required when using GRASP_PROVIDER=gemini.")
    parts: list[dict[str, Any]] = []
    for img in images or []:
        if img.exists():
            mime, b64 = _image_to_b64(img)
            parts.append({"inlineData": {"mimeType": mime, "data": b64}})
    parts.append({"text": prompt})
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    data = _http_post_json(url, {"contents": [{"parts": parts}]}, headers={}, timeout=timeout)
    cands = data.get("candidates") or []
    if not cands:
        raise RuntimeError(f"Gemini API returned no candidates: {str(data)[:300]}")
    out_parts = ((cands[0].get("content") or {}).get("parts") or [])
    return "\n".join(str(p.get("text", "")) for p in out_parts if isinstance(p, dict)).strip()


def call_llm(
    prompt: str,
    model: str | None = None,
    tools: str = "",
    add_dirs: list[Path] | None = None,
    images: list[Path] | None = None,
    timeout: int = 120,
) -> str:
    """Route an LLM request to the configured provider (Claude CLI, OpenAI-compatible, Ollama, Anthropic, or Gemini)."""
    prov = resolve_provider()
    if prov == "unconfigured":
        raise RuntimeError(
            "No LLM backend configured. Set OPENAI_API_KEY (works with OpenAI/OpenRouter/Groq/DeepSeek), "
            "run Ollama locally (ollama serve), set ANTHROPIC_API_KEY / GEMINI_API_KEY, or install Claude Code CLI."
        )
    use_model = resolve_model(prov, model=model)
    if prov == "claude-cli":
        return _call_claude_cli_subprocess(prompt, model=use_model, tools=tools, add_dirs=add_dirs, timeout=timeout)
    if prov == "openai":
        return _call_openai_api(prompt, model=use_model, images=images, timeout=timeout)
    if prov == "ollama":
        return _call_ollama_api(prompt, model=use_model, images=images, timeout=max(timeout, 180))
    if prov == "anthropic":
        return _call_anthropic_api(prompt, model=use_model, images=images, timeout=timeout)
    if prov == "gemini":
        return _call_gemini_api(prompt, model=use_model, images=images, timeout=timeout)
    raise RuntimeError(f"Unknown provider: {prov}")


def call_claude_cli(
    prompt: str,
    model: str | None = None,
    tools: str = "",
    add_dirs: list[Path] | None = None,
    images: list[Path] | None = None,
    timeout: int = 120,
) -> str:
    """Backward-compatible entry point delegating to the multi-provider `call_llm` router."""
    return call_llm(prompt, model=model, tools=tools, add_dirs=add_dirs, images=images, timeout=timeout)


def _extract_pdf_text(pdf_path: Path) -> str:
    """Best-effort local PDF text extraction for non-CLI providers (pdftotext or pypdf if installed)."""
    if shutil.which("pdftotext"):
        try:
            r = subprocess.run(["pdftotext", str(pdf_path), "-"], capture_output=True, text=True, timeout=30)
            if r.returncode == 0 and r.stdout.strip():
                return r.stdout.strip()
        except Exception:
            pass
    try:
        import pypdf  # type: ignore
        reader = pypdf.PdfReader(str(pdf_path))
        return "\n\n".join((p.extract_text() or "") for p in reader.pages).strip()
    except Exception:
        return ""


def evaluate_stop_prediction(stop: dict[str, Any], prediction: str, confidence: int) -> dict[str, Any]:
    """Live intuitive response after the learner locks a pre-reveal prediction.

    IMPORTANT: Never spoil the upcoming lecture segment! Acknowledge their intuition,
    sharpen what to watch for in the next 60-90 seconds, and match the learner's language.
    """
    prompt = f"""You are an intuitive, high-signal thinking partner inside Grasp.
The learner just paused at an Auto-Pause stop RIGHT BEFORE the lecturer reveals a key idea, and locked in their prediction.

Stop prompt: {stop['prompt_md']}
Hidden pedagogy context (DO NOT SPOIL): {stop.get('rubric', '')}
Learner's prediction (Confidence {confidence}%): {prediction}

RULES:
1. NEVER reveal or spoil the answer ahead of time (the lecturer will explain it in the next 60-90 seconds; preserve the discovery).
2. In 2 short, clear sentences, reflect the intuitive strength or tension in their prediction, and point out exactly what to watch for in the next minute.
3. LANGUAGE RULE: Respond in the same language as the stop prompt and the learner's prediction (e.g., Turkish if Turkish, English if English).
4. Use clean LaTeX ($...$) when math notation helps; lead with intuition over jargon. Do not use em dashes (—).

Return ONLY valid JSON:
{{"feedback_md": "...", "watch_for_md": "...", "high_confidence_tension": true/false}}"""
    try:
        raw = call_claude_cli(prompt, timeout=45)
        data = _extract_json_block(raw)
        return {
            "feedback_md": str(data.get("feedback_md") or "Prediction locked. Now watch how the lecturer's argument aligns with or breaks your intuition."),
            "watch_for_md": str(data.get("watch_for_md") or ""),
            "high_confidence_tension": bool(data.get("high_confidence_tension", False)),
        }
    except Exception:
        return {
            "feedback_md": "Prediction locked. Resume the lecture and watch where the lecturer's reasoning confirms or challenges your intuition.",
            "watch_for_md": "",
            "high_confidence_tension": False,
        }


def evaluate_boss_answer(phase: dict[str, Any], answer: str) -> dict[str, Any]:
    """Strict, calibrated, intuitive Bloom Boss evaluator.

    If wrong or incomplete: NEVER hand over the final answer! Point intuitively
    to the exact fractured assumption in 1-2 crisp sentences so the learner hits again.
    """
    prompt = f"""You are the rigorous yet fair Bloom Boss evaluator in Grasp (Stanford CS193T 'do not suggest fixes' + intuition-first principle).

Phase: {phase['bloom_label']} - {phase['title']}
Prompt: {phase['prompt_md']}
Hidden solution and acceptance criteria: {phase['rubric']}
Learner's answer: {answer}

EVALUATION RULES:
- LANGUAGE RULE: Write `feedback_md` and `break_summary` in the same language as the prompt and learner's answer (Turkish if Turkish, English if English).
- If the learner nailed the core mechanism and the main requested parts, set passed = true. Never fail someone for casual phrasing, typos, missing LaTeX formatting, or not parroting exact rubric keywords.
- If there is a real conceptual flaw, a reversed mechanism, or a critical requested part is missing, set passed = false.
- EVIDENCE RULE: Never claim the learner missed or inverted something they explicitly got right; base your critique strictly on what they actually wrote.
- When passed = false, NEVER GIVE AWAY THE SOLUTION OR FINAL FORMULA! Point intuitively to the exact fractured assumption or broken step in 1-2 crisp sentences so they try again.
- When passed = true, confirm what they nailed in 1-2 sentences and add one brief deepening note.
- Use clean LaTeX ($...$ or $$...$$) when math is needed. Do not use em dashes (—).
- When passed = false, record the actual misconception in 1 short sentence in `break_summary` (for post-lesson notes).

Return ONLY valid JSON:
{{"passed": true/false, "feedback_md": "...", "break_summary": "..."}}"""
    raw = call_claude_cli(prompt, timeout=60)
    data = _extract_json_block(raw)
    return {
        "passed": bool(data.get("passed", False)),
        "feedback_md": str(data.get("feedback_md") or ""),
        "break_summary": str(data.get("break_summary") or ""),
    }


def _today_str() -> str:
    return time.strftime("%Y-%m-%d")


def _parse_ts_to_sec(ts: str) -> int:
    parts = [int(p) for p in ts.split(":")]
    if len(parts) == 3:
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    if len(parts) == 2:
        return parts[0] * 60 + parts[1]
    return parts[0]


def get_transcript_window(lesson_id: str, time_sec: int, window_sec: int = 210) -> str:
    """Return the local transcript excerpt around `time_sec` (±3.5 min) if transcript.txt exists."""
    p = DATA_DIR / lesson_id / "transcript.txt"
    if not p.exists():
        return ""
    lines = p.read_text(encoding="utf-8", errors="ignore").splitlines()
    picked = []
    for ln in lines:
        m = re.match(r"^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$", ln)
        if not m:
            continue
        sec = _parse_ts_to_sec(m.group(1))
        if abs(sec - time_sec) <= window_sec:
            picked.append(ln)
    return "\n".join(picked)[:6000]


def discuss_question(
    lesson: dict[str, Any],
    question: dict[str, Any],
    user_followup: str | None = None,
) -> str:
    """Intuitive, context-grounded multi-turn discussion for a parked question (video or room mode)."""
    is_rooms = lesson.get("mode") == "rooms"
    t_sec = int(question.get("time_sec", 0))
    t_lbl = question.get("time_label") or (format_ts(t_sec) if not is_rooms else "Room")

    history_lines = []
    for msg in question.get("messages", []):
        role_lbl = "Learner" if msg.get("role") == "user" else "Guide"
        history_lines.append(f"{role_lbl}: {msg.get('md', '')}")
    if user_followup:
        history_lines.append(f"Learner: {user_followup}")

    if is_rooms:
        room_id = question.get("room_id")
        room = next((r for r in lesson.get("rooms", []) if r.get("id") == room_id), None)
        if not room and lesson.get("rooms"):
            room = lesson["rooms"][0]
        context_block = (
            f"Room: {room['title']}\nContent:\n{room.get('lesson_md', '')[:5000]}"
            if room
            else "(Room context unavailable.)"
        )
        spoiler_rule = (
            "The learner is actively studying this room. Do not hand out ready-made answers to the gate exam question; clarify the underlying intuition and formalism. Avoid spoiling locked future rooms."
        )
        context_heading = "Relevant room lesson:"
    else:
        excerpt = get_transcript_window(lesson["id"], t_sec, window_sec=210)
        video_done = bool(lesson.get("state", {}).get("video_completed", False))
        context_block = excerpt or "(No transcript excerpt available; use general lesson context.)"
        spoiler_rule = (
            "The lecture is finished; connect freely across the entire lesson."
            if video_done
            else f"The learner has not finished the lecture yet (currently around {t_lbl}). Do not spoil answers to future Auto-Pause stops; ground your intuitive explanation in concepts up to {t_lbl}. If the lecturer expands on this later, briefly flag it in one sentence."
        )
        context_heading = "Transcript around this timestamp:"

    prompt = f"""You are an intuitive thinking partner inside Grasp. The learner parked a question ({t_lbl}) while studying and wants to discuss it now.

Lesson: {lesson['title']}
Location: {t_lbl}
Parked question: {question['text']}

{context_heading}
{context_block}

Conversation history:
{chr(10).join(history_lines) or '(First reply: address the parked question directly.)'}

RULES:
1. Build the INTUITIVE, visual/geometric/concrete picture FIRST, then layer formalism on top if needed. Never dump dry textbook definitions.
2. Use clean LaTeX ($...$ inline, $$...$$ display) for any mathematical notation.
3. {spoiler_rule}
4. LANGUAGE RULE: Respond in the same language as the learner's question and lesson content (Turkish if Turkish, English if English). Keep it direct, warm, high-signal, and do not use em dashes (—). You may end with one short counter-question to deepen understanding.

Return ONLY the response as Markdown + LaTeX (no JSON wrapper)."""

    return call_claude_cli(prompt, timeout=75)


def evaluate_room_answer(
    room: dict[str, Any],
    question: dict[str, Any],
    answer: str,
    pass_threshold: int = 8,
) -> dict[str, Any]:
    """Calibrated 10-point (4+4+2) roguelike room gate evaluator.

    Scoring is computed server-side from the 3 breakdown integers so arithmetic drift cannot occur.
    Enforces strict single-axis penalty (no triple-counting one slip), rewards mechanism over
    keyword parroting, and requires evidence from the learner's actual text before deducting.
    """
    rigor_label = (
        question.get("rigor_label")
        or room.get("rigor_label")
        or "Technical & Rigor"
    )
    rubric = question.get("rubric") or {}
    if isinstance(rubric, dict):
        rubric_txt = (
            f"- Intuition & Mechanism (0-4 pts): {rubric.get('intuition', '')}\n"
            f"- {rigor_label} (0-4 pts): {rubric.get('math', '')}\n"
            f"- Clarity & Consistency (0-2 pts): {rubric.get('clarity', '')}"
        )
    else:
        rubric_txt = str(rubric)

    prompt = f"""You are the Roguelike Room Gate evaluator in Grasp. The learner must score at least {pass_threshold}/10 to unlock the next room; below {pass_threshold}, this question is BURNED (disqualified), followed by a debrief and a brand-new angle.

Room: {room['title']}
Concept core: {room.get('concept_core', '')}
Gate question: {question['prompt_md']}

Hidden 10-point rubric (conceptual guide, NOT a literal keyword checklist):
{rubric_txt}

Learner's answer:
{answer}

CALIBRATION & EVALUATION RULES:
1. FULL-MARKS STANDARD: 4/4 and 2/2 mean "this learner genuinely understands the core mechanism", NOT "polished textbook prose". Award full marks when the learner nails the reasoning in casual everyday words, metaphors, or plain text without LaTeX.
2. NO RUBRIC KEYWORD PARROTING: If the learner clearly explains the right idea in their own words, NEVER deduct points solely because they omitted a specific rubric symbol, term, or sub-clause verbatim.
3. SINGLE-AXIS PENALTY (NO DOUBLE/TRIPLE COUNTING): Deduct a single mistake or omission from ONE axis only, never across multiple axes at once!
   - Skipped an explicitly requested calculation/derivation or made an arithmetic slip -> deduct from `math` ({rigor_label}) only (`intuition` and `clarity` stay intact).
   - One fast-typing terminology/symbol slip where the rest of the answer proves conceptual understanding -> deduct 1 pt from `clarity` only (`intuition` and `math` stay intact).
   - Genuine conceptual misconception (inverted mechanism) or missing the core point -> deduct heavily from `intuition`.
4. CLARITY (`clarity`, 0-2) RULE: Default is 2/2. Typos, informal spoken style, brevity, or skipping LaTeX syntax NEVER cost clarity points. Only give 1/2 or 0/2 for an actual contradiction, conflating two core concepts, or unreadable ambiguity.
5. EVIDENCE REQUIREMENT (NO HALLUCINATIONS): Never accuse the learner of missing or believing the opposite of something they explicitly got right. Ground every deduction in their actual text or a genuinely unanswered sub-question.
6. RIGOR BALANCE: Do not be lenient on real conceptual errors, hand-waving, or skipped core sub-questions — score < {pass_threshold} and burn it. Conversely, when the core mechanism is solid with just one minor slip, do NOT shave 3+3+1=7 to burn it; pass at 8-9/10 with a crisp one-sentence correction.
7. Score each axis as an integer:
   - intuition: 0..4 (Intuition & Mechanism)
   - math: 0..4 ({rigor_label})
   - clarity: 0..2 (Clarity & Consistency)
8. LANGUAGE RULE: Write `feedback_md` and `gap_summary` in the same language as the gate question and the learner's answer (Turkish if Turkish, English if English).
9. If total >= {pass_threshold}: in 2 short sentences confirm what they nailed; if there was a minor slip, fix it in one crisp sentence, otherwise leave one subtle deepening note. Set `gap_summary` to empty string.
10. If total < {pass_threshold}: since this question is now burned, clearly explain in 2-4 intuitive sentences EXACTLY where the answer broke and the intuition behind the right reasoning. Summarize the real gap in 1 short sentence in `gap_summary`.
11. Use clean LaTeX ($...$ or $$...$$) where math is needed. Do not use em dashes (—).

Return ONLY valid JSON:
{{"breakdown": {{"intuition": 0, "math": 0, "clarity": 0}}, "feedback_md": "...", "gap_summary": "..."}}"""

    raw = call_claude_cli(prompt, timeout=65)
    data = _extract_json_block(raw)
    bd = data.get("breakdown") or {}
    intuition = max(0, min(4, int(round(float(bd.get("intuition", 0))))))
    math_pt = max(0, min(4, int(round(float(bd.get("math", 0))))))
    clarity = max(0, min(2, int(round(float(bd.get("clarity", 0))))))
    score = intuition + math_pt + clarity
    passed = score >= pass_threshold
    return {
        "score": score,
        "pass_threshold": pass_threshold,
        "passed": passed,
        "breakdown": {"intuition": intuition, "math": math_pt, "clarity": clarity},
        "feedback_md": str(data.get("feedback_md") or ""),
        "gap_summary": "" if passed else str(data.get("gap_summary") or ""),
    }


def discuss_room_mistake(
    lesson: dict[str, Any],
    room: dict[str, Any],
    burned_rec: dict[str, Any],
    user_message: str,
) -> str:
    """Intuitive multi-turn debrief on a burned room question before rolling a fresh unseen one."""
    history_lines = []
    for msg in burned_rec.get("discussion", []):
        role_lbl = "Learner" if msg.get("role") == "user" else "Guide"
        history_lines.append(f"{role_lbl}: {msg.get('md', '')}")
    if user_message:
        history_lines.append(f"Learner: {user_message}")

    rigor_label = room.get("rigor_label") or lesson.get("rigor_label") or "Technical"
    bd = burned_rec.get("breakdown") or {}
    prompt = f"""You are an intuitive thinking partner in Grasp. The learner scored {burned_rec.get('score', 0)}/10 on a roguelike gate question (Intuition {bd.get('intuition', 0)}/4, {rigor_label} {bd.get('math', 0)}/4, Clarity {bd.get('clarity', 0)}/2); the question was burned and they are debriefing to close the gap.

Lesson: {lesson['title']}
Room: {room['title']}
Room lesson:
{room.get('lesson_md', '')[:4500]}

Burned question: {burned_rec.get('prompt_md', '')}
Learner's answer: {burned_rec.get('answer', '')}
Judge feedback: {burned_rec.get('feedback_md', '')}

Debrief history:
{chr(10).join(history_lines) or '(First turn: unpack where their mental model broke using a concrete example.)'}

RULES:
1. Build intuition first with a concrete/geometric/physical example; avoid dry definitions.
2. Use clean LaTeX ($...$ or $$...$$) where math notation helps.
3. The next fresh question has not been generated yet; never hint at or guess future questions. Focus purely on repairing the mental model.
4. LANGUAGE RULE: Respond in the same language as the room content and the learner's messages (Turkish if Turkish, English if English). Keep it warm, direct, high-signal, concise (2-3 short paragraphs max), and do not use em dashes (—).

Return ONLY the response as Markdown + LaTeX (no JSON wrapper)."""

    return call_claude_cli(prompt, timeout=70)


def generate_fresh_room_question(
    lesson: dict[str, Any],
    room: dict[str, Any],
    burned_questions: list[dict[str, Any]],
) -> dict[str, Any]:
    """Generate a brand-new unseen gatekeeper question for a room after previous ones were burned."""
    rigor_label = room.get("rigor_label") or lesson.get("rigor_label") or "Technical & Rigor"
    burned_summary = []
    for idx, b in enumerate(burned_questions, 1):
        burned_summary.append(
            f"{idx}. Angle: {b.get('angle', 'unknown')} | Score: {b.get('score', 0)}/10 | Gap: {b.get('gap_summary', '')}\n"
            f"   Question: {b.get('prompt_md', '')}"
        )
    burned_txt = "\n".join(burned_summary) or "(None yet.)"

    prompt = f"""You are a domain-expert educator and roguelike learning designer.
The learner did not clear the previous gate question in this room and it was BURNED. Generate a brand-new gate question testing the same core concept from a FRESH SURFACE AND ANGLE.

Lesson: {lesson['title']} ({lesson.get('source_ref', '')})
Room: {room['title']}
Second rubric axis: {rigor_label}
Concept core: {room.get('concept_core', '')}
Room text:
{room.get('lesson_md', '')[:4500]}

PREVIOUSLY BURNED QUESTIONS (NEVER REPEAT OR MERELY SWAP NUMBERS):
{burned_txt}

CRITICAL RULES:
1. Never reuse the same template, numbers, or scenario. Pick a fresh angle: reverse reasoning, boundary/edge case, refuting a plausible flawed claim, concrete scenario diagnosis, or contrasting two concepts.
2. Only use knowledge from this room (and prior rooms); never leak locked future rooms.
3. FOCUSED & CONCISE: Ask at most 2 focused sub-questions (never a 4-5 part exam sheet). Should be cleanly answerable in 3-5 sentences.
4. NO ARTIFICIAL MATH: If the room is primarily conceptual (little or no calculation), do NOT invent irrelevant arithmetic/square-root problems just to fill the second axis; instead test technical accuracy, boundary cases, or counterexamples under `{rigor_label}`.
5. NO MULTIPLE CHOICE.
6. LANGUAGE RULE: Write `angle`, `prompt_md`, `placeholder`, and `rubric` in the SAME language as the room text (`lesson_md`) above (Turkish if the room is in Turkish, English if in English). Use clean LaTeX ($...$ / $$...$$) when relevant and do not use em dashes (—).
7. Build a concise, mechanism-focused hidden rubric (4 + 4 + 2 = 10 pts), never a literal keyword checklist.

Return ONLY valid JSON:
{{
  "angle": "Short label for the fresh angle",
  "rigor_label": "{rigor_label}",
  "prompt_md": "New gate question (Markdown + LaTeX)...",
  "placeholder": "Explain your reasoning in your own words...",
  "rubric": {{
    "intuition": "4-point criteria (Intuition & Mechanism)...",
    "math": "4-point criteria ({rigor_label})...",
    "clarity": "2-point criteria (Clarity & Consistency)..."
  }}
}}"""

    raw = call_claude_cli(prompt, timeout=75)
    data = _extract_json_block(raw)
    rub = data.get("rubric") or {}
    return {
        "id": f"q-roll-{int(time.time() * 1000)}",
        "attempt_num": len(burned_questions) + 1,
        "angle": str(data.get("angle") or "Fresh angle"),
        "rigor_label": str(data.get("rigor_label") or rigor_label),
        "prompt_md": str(data.get("prompt_md") or ""),
        "placeholder": str(data.get("placeholder") or "Explain your reasoning in your own words..."),
        "rubric": {
            "intuition": str(rub.get("intuition") or ""),
            "math": str(rub.get("math") or ""),
            "clarity": str(rub.get("clarity") or ""),
        },
    }


def _slugify(text: str, fallback: str = "lesson") -> str:
    norm = unicodedata.normalize("NFKD", text or "")
    ascii_txt = norm.encode("ascii", "ignore").decode("ascii").lower()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_txt).strip("-")
    return (slug[:36].strip("-") or fallback)


def _safe_folder_name(text: str, fallback: str = "General") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9ÇçĞğİıÖöŞşÜü _-]+", " ", (text or "")).strip()
    cleaned = re.sub(r"\s+", "-", cleaned)
    return cleaned[:48].strip("-") or fallback


def compile_room_lesson(
    topic: str,
    source_text: str = "",
    source_name: str = "",
    source_pdf_bytes: bytes | None = None,
    num_rooms: int = 4,
    level: str = "",
    vault_folder: str = "",
) -> dict[str, Any]:
    """Compile any topic, pasted notes, or PDF into a topic-agnostic Roguelike Room Mode lesson."""
    topic = (topic or "").strip()
    source_text = (source_text or "").strip()
    source_name = (source_name or "").strip()
    if not topic and source_name:
        topic = Path(source_name).stem.replace("-", " ").replace("_", " ").strip()
    if not topic:
        raise ValueError("Lesson topic cannot be empty.")

    n_rooms = max(2, min(6, int(num_rooms or 4)))
    slug = _slugify(topic, fallback="room-lesson")
    lesson_id = f"rm-{slug}-{int(time.time()) % 10000:04d}"
    lesson_dir = DATA_DIR / lesson_id
    lesson_dir.mkdir(parents=True, exist_ok=True)

    add_dirs: list[Path] = []
    tools = ""
    source_block = ""
    if source_pdf_bytes:
        pdf_path = lesson_dir / "source.pdf"
        pdf_path.write_bytes(source_pdf_bytes)
        extracted = _extract_pdf_text(pdf_path)
        if extracted:
            source_block += f"SOURCE PDF EXCERPT ({source_name or 'source.pdf'}):\n{extracted[:45000]}\n"
        else:
            add_dirs.append(lesson_dir)
            tools = "Read"
            source_block += (
                f"SOURCE PDF: First read `{pdf_path}` using the Read tool and build the rooms faithfully from its content.\n"
            )
    if source_text:
        (lesson_dir / "source.txt").write_text(source_text, encoding="utf-8")
        source_block += f"SOURCE TEXT / NOTES:\n{source_text[:45000]}\n"
    if not source_block:
        source_block = "(No external source text provided; design a coherent, rigorous, intuition-first curriculum from the topic and target level.)"

    level_txt = level.strip() or "university / deep intuitive"
    folder = _safe_folder_name(vault_folder or topic, fallback="General")

    prompt = f"""You are a world-class educator and cognitive learning designer across all disciplines.
Compile a complete **Roguelike Room Mode** lesson package (JSON) for Grasp from the topic and optional source material below.

Topic: {topic}
Target level: {level_txt}
Number of rooms: EXACTLY {n_rooms} rooms
Source name: {source_name or '(Topic-based)'}

{source_block}

PEDAGOGY & DESIGN RULES:
1. TOPIC-AGNOSTIC & INTUITION FIRST: Regardless of field (math, CS, physics, medicine, biology, law, economics, history, philosophy, etc.), every room MUST establish the intuitive mental model and concrete example FIRST, then layer terminology and (only when relevant) formalism on top. Never dump dry textbook definitions or bullet walls.
2. PROGRESSIVE CHAIN: Each room unpacks one foundational threshold deeply (~350-650 words, clear `### ...` subheadings, concrete examples) and ends by naturally motivating the next room's question.
3. DOMAIN-FIT SECOND AXIS (`rigor_label`): Pick a short label suited to the domain (e.g., `"Math"` for math/physics/ML, `"Technical"` for CS/systems, `"Mechanism"` for biology/medicine, `"Evidence"` for history/law/social science). Never invent fake arithmetic for conceptual rooms!
4. GATE QUESTION (`seed_question`): NO multiple choice. At most 2 focused sub-questions cleanly answerable in 3-5 sentences. Test genuine comprehension and application, not recall. The 3-part hidden rubric (`intuition`: 4 pts, `math`: 4 pts, `clarity`: 2 pts) must judge mechanism, not verbatim keywords.
5. 3-PHASE BLOOM BOSS (zero multiple choice):
   - Phase 1 (`Phase 1 · Apply`): Real application, boundary case, derivation, or bug/failure diagnosis.
   - Phase 2 (`Phase 2 · Analyze · Transfer`): A transfer problem in a fresh, self-contained domain introduced in 2 sentences (independent of prior personal notes).
   - Phase 3 (`Phase 3 · Evaluate`): Present 2 subtle, plausible-sounding flawed claims and ask the learner to expose the technical/logical flaw in both.
6. LANGUAGE RULE: Match the language of the user's topic and source material (if English, write everything in crisp, natural English; if Turkish, write everything in crisp, natural Turkish; etc.). Use clean LaTeX ($...$ / $$...$$) where relevant. Do not use em dashes (—).

Return ONLY valid JSON matching this schema:
{{
  "title": "Lesson title",
  "short_name": "Short menu label (max 34 chars)",
  "subtitle": "One-line curiosity-driven summary",
  "source_ref": "Source label (book/paper name or level)",
  "rigor_label": "Second rubric axis label (e.g. Technical / Math / Mechanism / Evidence)",
  "rooms": [
    {{
      "id": "room-1",
      "index": 1,
      "short_title": "Short pill title (2-3 words)",
      "title": "Room title",
      "subtitle": "One-line room subtitle",
      "rigor_label": "Second axis label for this room",
      "concept_core": "Core concept summary for the judge and question generator",
      "lesson_md": "### ...\\n\\nIntuition-first room lesson...",
      "seed_question": {{
        "id": "q-r1-seed",
        "attempt_num": 1,
        "angle": "Angle tested by this question",
        "prompt_md": "Focused gate question (max 2 sub-questions)...",
        "placeholder": "Explain your reasoning in your own words...",
        "rubric": {{
          "intuition": "4-point criteria...",
          "math": "4-point criteria...",
          "clarity": "2-point criteria..."
        }}
      }}
    }}
  ],
  "boss": {{
    "title": "Boss title",
    "phases": [
      {{
        "id": "phase-1",
        "bloom_label": "Phase 1 · Apply",
        "title": "Short title",
        "prompt_md": "Prompt...",
        "placeholder": "Write your answer...",
        "rubric": "Hidden acceptance criteria..."
      }}
    ]
  }}
}}"""

    raw = call_claude_cli(prompt, tools=tools, add_dirs=add_dirs, timeout=240)
    plan = _extract_json_block(raw)
    raw_rooms = plan.get("rooms") or []
    if not raw_rooms:
        raise RuntimeError("Lesson compilation failed: no rooms were generated.")

    lesson_rigor = str(plan.get("rigor_label") or "Technical").strip()
    rooms_norm = []
    for i, rm in enumerate(raw_rooms, 1):
        rid = f"room-{i}"
        sq = rm.get("seed_question") or {}
        rub = sq.get("rubric") or {}
        rm_rigor = str(rm.get("rigor_label") or lesson_rigor).strip()
        rooms_norm.append({
            "id": rid,
            "index": i,
            "short_title": str(rm.get("short_title") or rm.get("title") or f"Room {i}")[:28],
            "title": str(rm.get("title") or f"Room {i}"),
            "subtitle": str(rm.get("subtitle") or ""),
            "visual": None,
            "rigor_label": rm_rigor,
            "concept_core": str(rm.get("concept_core") or rm.get("title") or ""),
            "lesson_md": str(rm.get("lesson_md") or ""),
            "seed_question": {
                "id": f"q-{lesson_id}-r{i}-seed",
                "attempt_num": 1,
                "angle": str(sq.get("angle") or "Core understanding"),
                "rigor_label": rm_rigor,
                "prompt_md": str(sq.get("prompt_md") or ""),
                "placeholder": str(sq.get("placeholder") or "Explain your reasoning in your own words..."),
                "rubric": {
                    "intuition": str(rub.get("intuition") or "Explains the core mechanism accurately."),
                    "math": str(rub.get("math") or "Applies technical details and edge cases accurately."),
                    "clarity": str(rub.get("clarity") or "Clear and internally consistent."),
                },
            },
        })

    boss = plan.get("boss") or {}
    phases = boss.get("phases") or []
    phases_norm = []
    for i, ph in enumerate(phases, 1):
        phases_norm.append({
            "id": str(ph.get("id") or f"phase-{i}"),
            "bloom_label": str(ph.get("bloom_label") or f"Phase {i}"),
            "title": str(ph.get("title") or f"Phase {i}"),
            "prompt_md": str(ph.get("prompt_md") or ""),
            "placeholder": str(ph.get("placeholder") or "Write your answer..."),
            "rubric": str(ph.get("rubric") or ""),
        })

    lesson = {
        "id": lesson_id,
        "mode": "rooms",
        "video_id": None,
        "title": str(plan.get("title") or topic),
        "short_name": str(plan.get("short_name") or topic)[:36],
        "subtitle": str(plan.get("subtitle") or ""),
        "source_ref": str(plan.get("source_ref") or source_name or level_txt),
        "vault_folder": folder,
        "rigor_label": lesson_rigor,
        "pass_threshold": 8,
        "duration_sec": 0,
        "content_end_sec": 0,
        "stops": [],
        "rooms": rooms_norm,
        "boss": {
            "title": str(boss.get("title") or f"{topic} · Bloom Boss"),
            "phases": phases_norm,
        },
        "state": {
            "max_watched_sec": 0,
            "video_completed": False,
            "rooms_completed": False,
            "passed_stops": {},
            "room_progress": {},
            "boss_phase_idx": 0,
            "boss_defeated": False,
            "boss_breaks": [],
            "questions": [],
            "frames": [],
            "notebook_pages": [],
            "vault_draft": None,
            "vault_committed": False,
        },
    }
    save_lesson(lesson)
    return lesson


def compile_youtube_lesson(video_url: str, vault_folder: str = "") -> dict[str, Any]:
    """Compile any YouTube lecture URL into a strict Grasp lesson JSON with spoiler-audited stops + hard Boss."""
    video_id = extract_video_id(video_url)
    meta, transcript = fetch_youtube_metadata_and_transcript(video_id)
    lesson_id = f"yt-{video_id}"
    lesson_dir = DATA_DIR / lesson_id
    lesson_dir.mkdir(parents=True, exist_ok=True)
    (lesson_dir / "transcript.txt").write_text(transcript, encoding="utf-8")

    prompt = f"""You are a world-class educator and cognitive learning designer across all disciplines.
Compile a rigorous, intuition-first Grasp lesson plan (JSON) from the timestamped YouTube lecture transcript below.

Video: {meta['title']} (Duration: {meta['duration_sec']} sec)
Transcript:
{transcript[:55000]}

CRITICAL RULES:
1. Choose EXACTLY 4 surgical Auto-Pause stops. Never write recall/definition questions! Each stop must pause 3-10 seconds BEFORE the lecturer reveals the key step or answer (pre-reveal expectation failure).
2. All prompts and explanations must be deeply INTUITIVE (mental/physical/geometric picture first, terms second).
3. LANGUAGE RULE: Write all stops, prompts, explanations, and Boss phases in the SAME language as the lecture transcript (English for English lectures, Turkish for Turkish lectures, etc.).
4. Use clean LaTeX ($...$ inline, $$...$$ display) where math is needed; do not use em dashes (—).
5. 3-Phase Bloom Boss (zero multiple choice; free-form analytical answers):
   - Phase 1 (Apply): Real application, derivation, boundary case, or failure diagnosis.
   - Phase 2 (Analyze / Transfer): Build a transfer problem in a completely fresh domain defined from scratch in 2 sentences.
   - Phase 3 (Evaluate): Present two subtle, plausible-sounding flawed claims and have the learner expose the flaw in both.
6. `content_end_sec`: Timestamp where actual lecture content ends (excluding Q&A/logistics at the tail).
7. `folder_name`: Short clean folder name for notes (e.g. `Operating-Systems`, `Linear-Algebra`, `Cell-Biology`).

Return ONLY valid JSON matching this schema:
{{
  "subtitle": "Short subtitle",
  "folder_name": "Short-Topic-Folder",
  "content_end_sec": 4900,
  "stops": [
    {{
      "id": "stop-1",
      "time_sec": 1200,
      "time_label": "20:00",
      "short_title": "Short title",
      "kind": "pre-reveal",
      "prompt_md": "Intuitive prediction prompt...",
      "rubric": "Hidden pedagogy guide...",
      "perde0_title": "Intuition-first title",
      "perde0_md": "Zero-prerequisite 2-3 sentence intuition + small concrete example..."
    }}
  ],
  "boss": {{
    "title": "Lesson Boss title",
    "phases": [
      {{
        "id": "phase-1",
        "bloom_label": "Phase 1 · Apply",
        "title": "Short title",
        "prompt_md": "Prompt...",
        "placeholder": "Write your answer without hints...",
        "rubric": "Hidden acceptance criteria..."
      }}
    ]
  }}
}}"""

    raw = call_claude_cli(prompt, timeout=180)
    plan = _extract_json_block(raw)
    folder = _safe_folder_name(vault_folder or str(plan.get("folder_name") or meta["title"]), fallback="General")

    # Pull verification frames for the selected stops to catch obvious visual spoilers
    frames_dir = lesson_dir / "audit_frames"
    frames_dir.mkdir(exist_ok=True)
    for st in plan.get("stops", []):
        try:
            capture_frame(video_id, max(0, int(st["time_sec"]) - 2), frames_dir / f"{st['id']}.jpg")
        except Exception:
            pass

    lesson = {
        "id": lesson_id,
        "mode": "video",
        "video_id": video_id,
        "title": meta["title"],
        "short_name": meta["title"][:48],
        "subtitle": plan.get("subtitle", ""),
        "duration_sec": meta["duration_sec"],
        "content_end_sec": min(meta["duration_sec"], int(plan.get("content_end_sec") or max(10, meta["duration_sec"] - 30))),
        "vault_folder": folder,
        "stops": plan["stops"],
        "boss": plan["boss"],
        "state": {
            "max_watched_sec": 0,
            "video_completed": False,
            "passed_stops": {},
            "boss_phase_idx": 0,
            "boss_defeated": False,
            "boss_breaks": [],
            "questions": [],
            "frames": [],
            "notebook_pages": [],
            "vault_draft": None,
            "vault_committed": False,
        },
    }
    save_lesson(lesson)
    return lesson


def synthesize_vault_note(lesson: dict[str, Any], selected_frame_files: list[str]) -> dict[str, Any]:
    """Synthesize an atomic Markdown study note from notebook photos + selected frames + Boss breaks."""
    lesson_dir = DATA_DIR / lesson["id"]
    nb_paths = [lesson_dir / "notebook" / p["filename"] for p in lesson["state"].get("notebook_pages", [])]
    nb_existing = [p for p in nb_paths if p.exists()]

    folder = _safe_folder_name(lesson.get("vault_folder") or lesson.get("short_name") or "General", fallback="General")
    target_dir = VAULT_KNOWLEDGE / folder
    existing_notes = sorted([p.name for p in target_dir.glob("*.md")]) if target_dir.exists() else []

    frames_meta = [
        f for f in lesson["state"].get("frames", [])
        if (not selected_frame_files or f["filename"] in selected_frame_files)
    ]

    pred_lines = []
    for sid, pdata in lesson["state"].get("passed_stops", {}).items():
        pred_lines.append(f"- {sid} (confidence {pdata.get('confidence', 50)}%): {pdata.get('prediction', '')}")
    room_lines = []
    if lesson.get("mode") == "rooms":
        rp_map = lesson["state"].get("room_progress", {})
        for rm in lesson.get("rooms", []):
            rp = rp_map.get(rm["id"], {})
            ca = rp.get("cleared_attempt") or {}
            burned = rp.get("burned") or []
            room_lines.append(f"- Room {rm.get('index', '')} ({rm['title']}): {ca.get('score', '?')}/10 (burned: {len(burned)})")
            for b in burned:
                if b.get("gap_summary"):
                    room_lines.append(f"  Broken assumption: {b['gap_summary']}")
    break_lines = [f"- {b}" for b in lesson["state"].get("boss_breaks", [])]
    q_lines = []
    for q in lesson["state"].get("questions", []):
        line = f"- [{q.get('time_label', '')}] {q.get('text', '')}"
        msgs = q.get("messages") or []
        if msgs:
            last_a = next((m.get("md", "") for m in reversed(msgs) if m.get("role") == "assistant"), "")
            if last_a:
                line += f"\n  Discussion summary: {last_a[:300]}"
        q_lines.append(line)

    today = _today_str()
    nb_instruction = (
        "First inspect these handwritten notebook photos using the Read tool:\n"
        + "\n".join(f"- {p}" for p in nb_existing)
        if nb_existing
        else "No handwritten notebook photos uploaded yet; draft the note from the learner's room/prediction traces, failure breakthroughs, and selected frames."
    )

    progress_section = (
        f"Roguelike room progress and broken assumptions:\n{chr(10).join(room_lines) or '- None'}"
        if lesson.get("mode") == "rooms"
        else f"Learner predictions:\n{chr(10).join(pred_lines) or '- None'}"
    )

    prompt = f"""You are Grasp's post-lesson atomic Markdown note synthesizer (Obsidian-compatible).

{nb_instruction}

Lesson: {lesson['title']} ({lesson.get('source_ref', '')})
Existing `{folder}/` notes (avoid duplicates; add wikilinks where helpful): {existing_notes}
Selected video frames (embed format ![[filename]]):
{json.dumps(frames_meta, ensure_ascii=False, indent=2)}

{progress_section}

Boss fight failure traces:
{chr(10).join(break_lines) or '- Cleared on first attempt'}

Parked questions and discussions during study:
{chr(10).join(q_lines) or '- None'}

NOTE FORMAT RULES:
- LANGUAGE RULE: Write the note in the SAME language as the lesson content and learner's notes (Turkish if Turkish, English if English).
- Do not use em dashes (—); use commas, colons, or regular hyphens.
- YAML frontmatter: title, created ({today}), modified ({today}), type: note, status: active, tags.
- Use clean LaTeX ($...$ inline, $$...$$ display) for math where needed.
- Lead with intuition first, then formalism/mechanism; place selected frames as `![[filename.jpg]]` directly under the most relevant paragraph.
- Preserve the learner's own highlights, room breakthroughs, and Boss failure lessons.
- Add a `Related: [[...]]` (or localized equivalent) wikilink line at the bottom when relevant.

Return ONLY valid JSON:
{{
  "filename": "Short-Title.md",
  "title": "Short Title",
  "moc_entry": "- [[Short-Title]] : one-line intuitive summary",
  "markdown": "---\\ntitle: ...\\n---\\n..."
}}"""

    add_dirs = [lesson_dir] if nb_existing else []
    tools = "Read" if nb_existing else ""
    raw = call_claude_cli(prompt, tools=tools, add_dirs=add_dirs, images=nb_existing or None, timeout=120)
    draft = _extract_json_block(raw)
    draft["folder"] = folder
    draft["selected_frames"] = [f["filename"] for f in frames_meta]
    return draft


def commit_vault_note(lesson: dict[str, Any], draft: dict[str, Any]) -> dict[str, Any]:
    """Write approved atomic note, copy selected frames to attachments/, and update MOC."""
    folder = _safe_folder_name(draft.get("folder") or lesson.get("vault_folder") or "General", fallback="General")
    target_dir = VAULT_KNOWLEDGE / folder
    attach_dir = target_dir / "attachments"
    attach_dir.mkdir(parents=True, exist_ok=True)

    lesson_dir = DATA_DIR / lesson["id"]
    copied = []
    for fname in draft.get("selected_frames", []):
        src = lesson_dir / "frames" / fname
        if src.exists():
            dst = attach_dir / fname
            dst.write_bytes(src.read_bytes())
            copied.append(str(dst))

    safe_name = re.sub(r"[^A-Za-z0-9ÇçĞğİıÖöŞşÜü ._-]", "", draft.get("filename", "Lesson-Note.md")).strip()
    if not safe_name.endswith(".md"):
        safe_name += ".md"
    note_path = target_dir / safe_name
    note_path.write_text(draft["markdown"], encoding="utf-8")

    # Update or create MOC - <folder>.md
    moc_path = target_dir / f"MOC - {folder}.md"
    moc_entry = (draft.get("moc_entry") or f"- [[{safe_name[:-3]}]]").strip()
    if not moc_path.exists():
        today = _today_str()
        moc_content = (
            f"---\ntitle: MOC - {folder}\ncreated: {today}\nmodified: {today}\n"
            f"type: moc\nstatus: active\ntags: [{folder.lower()}]\n---\n"
            f"{folder} map of content.\n\n## Foundations\n\n{moc_entry}\n"
        )
        moc_path.write_text(moc_content, encoding="utf-8")
    else:
        existing = moc_path.read_text(encoding="utf-8")
        if f"[[{safe_name[:-3]}]]" not in existing:
            moc_path.write_text(existing.rstrip() + "\n" + moc_entry + "\n", encoding="utf-8")

    return {
        "note_path": str(note_path),
        "moc_path": str(moc_path),
        "copied_frames": copied,
    }


def load_lesson(lesson_id: str) -> dict[str, Any]:
    p = DATA_DIR / lesson_id / "lesson.json"
    if not p.exists():
        raise FileNotFoundError(lesson_id)
    return json.loads(p.read_text(encoding="utf-8"))


def save_lesson(lesson: dict[str, Any]) -> None:
    d = DATA_DIR / lesson["id"]
    d.mkdir(parents=True, exist_ok=True)
    (d / "lesson.json").write_text(json.dumps(lesson, ensure_ascii=False, indent=2), encoding="utf-8")


def seed_sample_lessons() -> list[str]:
    """Copy bundled sample lesson(s) into DATA_DIR on first run when DATA_DIR has no lessons yet."""
    if os.environ.get("GRASP_SEED_SAMPLES", "1").strip() == "0":
        return []
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if any(DATA_DIR.glob("*/lesson.json")):
        return []
    seeded: list[str] = []
    if not SAMPLES_DIR.exists():
        return seeded
    for src in sorted(SAMPLES_DIR.glob("*/lesson.json")):
        lid = src.parent.name
        dst_dir = DATA_DIR / lid
        dst_dir.mkdir(parents=True, exist_ok=True)
        (dst_dir / "lesson.json").write_text(src.read_text(encoding="utf-8"), encoding="utf-8")
        seeded.append(lid)
    return seeded


def list_lessons() -> list[dict[str, Any]]:
    seed_sample_lessons()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for p in sorted(DATA_DIR.glob("*/lesson.json")):
        d = json.loads(p.read_text(encoding="utf-8"))
        st = d.get("state", {})
        mode = d.get("mode", "video")
        rooms = d.get("rooms") or []
        rp = st.get("room_progress") or {}
        rooms_cleared = sum(1 for r in rooms if rp.get(r["id"], {}).get("cleared", False))
        out.append({
            "id": d["id"],
            "mode": mode,
            "video_id": d.get("video_id"),
            "title": d["title"],
            "short_name": d.get("short_name", d["title"]),
            "subtitle": d.get("subtitle", ""),
            "source_ref": d.get("source_ref", ""),
            "duration_sec": d.get("duration_sec", 0),
            "stops_total": len(d.get("stops", [])),
            "stops_passed": len(st.get("passed_stops", {})),
            "rooms_total": len(rooms),
            "rooms_cleared": rooms_cleared,
            "video_completed": bool(st.get("video_completed", False)),
            "rooms_completed": bool(rooms) and rooms_cleared >= len(rooms),
            "boss_defeated": bool(st.get("boss_defeated", False)),
        })
    return out
