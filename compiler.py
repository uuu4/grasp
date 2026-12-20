#!/usr/bin/env python3
"""Grasp (Grasp of Knowledge) — Topic-agnostic Room & YouTube lesson compiler and local CLI AI engine.

Zero paid API calls: uses local subscription CLI (`claude -p`) + optional `yt-dlp` + `ffmpeg`.
"""
from __future__ import annotations

import glob
import json
import os
import re
import socket
import subprocess
import tempfile
import time
import unicodedata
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
VAULT_KNOWLEDGE = Path(
    os.environ.get("GRASP_NOTES_DIR")
    or os.environ.get("GRASP_VAULT_DIR")
    or (BASE_DIR / "notes")
).expanduser()
CLAUDE_BIN = os.environ.get("GRASP_CLAUDE_BIN", "claude")
DEFAULT_MODEL = os.environ.get("GRASP_MODEL", "sonnet")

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
    raise ValueError("Geçerli bir YouTube linki veya video ID bulunamadı.")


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
        raise RuntimeError(f"Kare yakalanamadı ({ts_str}s): {last_err or r.stderr[:240]}")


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
            raise RuntimeError(f"Video bilgisi alınamadı: {r.stderr[:300]}")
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
            raise RuntimeError("Bu videoda Türkçe veya İngilizce altyazı bulunamadı.")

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


def call_claude_cli(
    prompt: str,
    model: str | None = None,
    tools: str = "",
    add_dirs: list[Path] | None = None,
    timeout: int = 120,
) -> str:
    """Invoke local subscription Claude CLI from a clean isolated /tmp cwd (zero API cost)."""
    use_model = model or DEFAULT_MODEL
    with tempfile.TemporaryDirectory(prefix="grasp-cli-") as td:
        cmd = [
            CLAUDE_BIN, "-p",
            "--model", use_model,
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
            raise RuntimeError(f"Claude CLI hatası: {(r.stderr or r.stdout)[:400]}")
        return r.stdout.strip()


def evaluate_stop_prediction(stop: dict[str, Any], prediction: str, confidence: int) -> dict[str, Any]:
    """Live intuitive PT response after user locks a pre-reveal prediction.

    IMPORTANT: Never spoil the upcoming lecture segment! Acknowledge their intuition,
    sharpen what to watch for in the next 60-90 seconds, and keep tone warm & intuitive.
    """
    prompt = f"""Sen Grasp adlı öğrenme uygulamasının sezgisel, yüksek sinyalli düşünme ortağısın.
Öğrenci bir üniversite ders videosunda otomatik durakta, hoca cevabı açıklamadan HEMEN ÖNCE kendi tahminini kilitledi.

Durak sorusu: {stop['prompt_md']}
Gizli pedagogi bağlamı (ÖĞRENCİYE SPOILER VERME): {stop.get('rubric', '')}
Öğrencinin tahmini (Eminlik %{confidence}): {prediction}

Görev:
1. Öğrenciye cevabı ÖNCEDEN SÖYLEME (hoca önümüzdeki 60-90 saniyede açıklayacak; keşfi elinden alma).
2. Tahminindeki sezgisel gücü ya da gerilimi 2 kısa, çok anlaşılır Türkçe cümleyle yansıt ve sonraki 60 saniyede hocada tam olarak neye dikkat kesilmesi gerektiğini söyle.
3. Matematiksel notasyon gerekiyorsa temiz LaTeX ($...$) kullan; kuru ders kitabı jargonu yerine önce sezgisel fikir ver.

Yalnızca şu JSON formatında döndür:
{{"feedback_md": "...", "watch_for_md": "...", "high_confidence_tension": true/false}}"""
    try:
        raw = call_claude_cli(prompt, timeout=45)
        data = _extract_json_block(raw)
        return {
            "feedback_md": str(data.get("feedback_md") or "Tahminin kilitlendi. Şimdi hocanın yaklaşımıyla kendi sezgin arasındaki farkı izle."),
            "watch_for_md": str(data.get("watch_for_md") or ""),
            "high_confidence_tension": bool(data.get("high_confidence_tension", False)),
        }
    except Exception:
        return {
            "feedback_md": "Tahminin kilitlendi. Şimdi videoyu devam ettirip hocanın gerekçesiyle kendi sezginin tam nerede örtüştüğüne veya kırıldığına bak.",
            "watch_for_md": "",
            "high_confidence_tension": False,
        }


def evaluate_boss_answer(phase: dict[str, Any], answer: str) -> dict[str, Any]:
    """Strict, intuitive Bloom Boss evaluator.

    If wrong or incomplete: NEVER hand over the final answer! Point intuitively
    to the exact fractured assumption in 1-2 crisp sentences so the learner hits again.
    """
    prompt = f"""Sen Grasp uygulamasının sert ama sezgisel Bloom Boss hakemisin (Stanford CS193T 'do not suggest fixes' + sezgisel anlatım ilkesi).

Faz: {phase['bloom_label']} — {phase['title']}
Soru: {phase['prompt_md']}
Gizli çözüm ve kabul kriteri: {phase['rubric']}
Öğrencinin cevabı: {answer}

Değerlendirme kuralları:
- Öğrenci temel mekanizmayı ve soruda açıkça istenen ana parçaları doğru yakaladıysa passed = true. Günlük dil, yazım hatası, LaTeX kullanmama veya rubrikteki kelimeleri birebir tekrar etmeme yüzünden puan kırma / bırakma.
- Gerçek bir kavramsal yanılgı varsa, temel mekanizma yanlış kurulmuşsa veya sorunun kritik bir parçası tamamen atlanmışsa passed = false.
- Öğrencinin açıkça doğru söylediği veya reddettiği bir noktayı "yapmadı / tersini sandı" diye uydurma; değerlendirmen yalnız cevaptaki gerçek metne dayansın.
- passed = false iken ÇÖZÜMÜ VEYA DOĞRU FORMÜLÜ ASLA SÖYLEME! Sadece hangi varsayımının ya da adımının kırıldığını çok sezgisel, görsel/fiziksel his veren 1-2 cümleyle işaret et ki tekrar denesin.
- passed = true iken 1-2 cümleyle sezgisel teyit ve derinleştirici tek bir dokunuş ver.
- Matematiksel ifade gerekiyorsa düzgün LaTeX ($...$ veya $$...$$) ile yaz; emdash (—) kullanma.
- passed = false ise break_summary alanına öğrencinin gerçekten düştüğü yanılgıyı 1 kısa cümleyle kaydet (ders sonu notu için).

Yalnızca geçerli JSON döndür:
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
    t_lbl = question.get("time_label") or (format_ts(t_sec) if not is_rooms else "Oda")

    history_lines = []
    for msg in question.get("messages", []):
        role_tr = "Öğrenci" if msg.get("role") == "user" else "Rehber"
        history_lines.append(f"{role_tr}: {msg.get('md', '')}")
    if user_followup:
        history_lines.append(f"Öğrenci: {user_followup}")

    if is_rooms:
        room_id = question.get("room_id")
        room = next((r for r in lesson.get("rooms", []) if r.get("id") == room_id), None)
        if not room and lesson.get("rooms"):
            room = lesson["rooms"][0]
        context_block = (
            f"Oda: {room['title']}\nİçerik:\n{room.get('lesson_md', '')[:5000]}"
            if room
            else "(Oda bağlamı bulunamadı.)"
        )
        spoiler_rule = (
            "Öğrenci bu odanın kavramını aktif olarak öğreniyor. Kapı sınavında sorulacak soru için hazır kopya cevap verme; kavramın sezgisini ve matematiğini berraklaştır. Henüz açılmamış ileri odaları gereksiz yere spoiler etme."
        )
        context_heading = "İlgili oda metni:"
    else:
        excerpt = get_transcript_window(lesson["id"], t_sec, window_sec=210)
        video_done = bool(lesson.get("state", {}).get("video_completed", False))
        context_block = excerpt or "(Transkript kesiti yok, dersin genel bağlamından yararlan.)"
        spoiler_rule = (
            "Ders tamamen bitti, tüm ders kapsamından özgürce bağ kurabilirsin."
            if video_done
            else f"Öğrenci henüz dersin tamamını bitirmedi (şu an {t_lbl} civarında). Henüz izlemediği ileriki otomatik durakların cevaplarını spoiler etme; yalnız {t_lbl} ve öncesindeki kavramlar üstünden derin, sezgisel bir açıklama yap. Hoca bunu ileride açacaksa tek kısa cümleyle işaret edebilirsin."
        )
        context_heading = "O dakikanın etrafındaki ders transkripti:"

    prompt = f"""Sen Grasp içindeki sezgisel düşünme ortağısın. Öğrenci çalışırken aklına gelen soruyu ({t_lbl}) park etti ve şimdi bunu tartışmak istiyor.

Ders: {lesson['title']}
Konum: {t_lbl}
Park edilen soru: {question['text']}

{context_heading}
{context_block}

Önceki tartışma geçmişi:
{chr(10).join(history_lines) or '(İlk yanıt: doğrudan park edilen soruyu tartış.)'}

KURALLAR:
1. Önce SEZGİSEL ve görsel/geometrik/fiziksel fikri kur, sonra gerekirse formülü üstüne oturt. Kuru tanım yığma.
2. Tüm matematiksel ifadeleri temiz LaTeX ($...$ satır içi, $$...$$ blok) ile yaz.
3. {spoiler_rule}
4. Doğrudan, sıcak, yüksek sinyalli Türkçe konuş; emdash (—) kullanma. Gerektiğinde sonunda tartışmayı derinleştiren tek kısa bir karşı soru bırakabilirsin.

Yalnızca yanıt metnini Markdown + LaTeX olarak döndür (JSON sarmalama yok)."""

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
    keyword parroting, and requires evidence from the student's actual text before deducting.
    """
    rigor_label = (
        question.get("rigor_label")
        or room.get("rigor_label")
        or "Teknik Doğruluk ve Uygulama"
    )
    rubric = question.get("rubric") or {}
    if isinstance(rubric, dict):
        rubric_txt = (
            f"- Sezgi ve Mekanizma (0-4 puan): {rubric.get('intuition', '')}\n"
            f"- {rigor_label} (0-4 puan): {rubric.get('math', '')}\n"
            f"- Netlik ve Çelişkisizlik (0-2 puan): {rubric.get('clarity', '')}"
        )
    else:
        rubric_txt = str(rubric)

    prompt = f"""Sen Grasp uygulamasının Roguelike Oda Kapısı hakemisin. Öğrenci bir sonraki odaya geçebilmek için en az {pass_threshold}/10 almak zorunda; {pass_threshold} altında kalırsa bu soru YAKILACAK (diskalifiye edilecek), hatayı birlikte tartışıp farklı bir soruyla tekrar deneyecek.

Oda: {room['title']}
Kavram özeti: {room.get('concept_core', '')}
Kapı sorusu: {question['prompt_md']}

Gizli 10 puanlık rubrik (birebir kelime listesi değil, kavramsal rehber):
{rubric_txt}

Öğrencinin cevabı:
{answer}

KALİBRASYON VE DEĞERLENDİRME KURALLARI:
1. TAM PUAN STANDARDI: 4/4 ve 2/2 "kusursuz ders kitabı paragrafı" değil, "öğrenci öz mekanizmayı gerçekten kavramış" demektir. Öğrenci mantığı kendi günlük sözleriyle, benzetmeyle veya LaTeX yazmadan doğru kurduysa TAM PUAN ver.
2. RUBRİK KELİME AVCILIĞI YASAK: Öğrenci temel fikri doğru anlattıysa, rubrikteki belirli bir sembolü, terimi veya yan cümleyi birebir yazmadı diye puan kırma.
3. TEK EKSEN CEZASI (ÇİFTE/ÜÇLÜ CEZA YASAK): Tek bir hata veya eksik YALNIZ ait olduğu tek eksenden düşülür, aynı sorun yüzünden birden fazla eksenden puan kesme!
   - Soruda açıkça istenen bir sayısal hesap/türetme atlandıysa veya işlem hatası varsa → yalnız `math` ({rigor_label}) ekseninden düş (`intuition` ve `clarity` kırılmaz).
   - Cevabın genelinden kavramı anladığı belliyken hızlı yazmaya bağlı tek bir terim/sembol sürçmesi varsa → yalnız `clarity`'den 1 puan düş (`intuition` ve `math` kırılmaz).
   - Gerçek bir kavramsal yanılgı (mekanizmayı ters kurma) veya ana fikri tamamen kaçırma varsa → `intuition` ekseninden ciddi düş.
4. NETLİK (`clarity`, 0-2) KURALI: Varsayılan 2/2'dir. Yazım hatası, günlük konuşma dili, kısa yazma veya LaTeX kullanmama ASLA puan kırmaz. Yalnızca açık bir iç çelişki, iki temel kavramı birbirine karıştırma veya ne dendiği anlaşılmayan muğlaklık varsa 1/2 veya 0/2 ver.
5. KANIT ZORUNLULUĞU (HALÜSİNASYON YASAĞI): Öğrencinin cevabında açıkça doğru söylediği veya reddettiği bir noktayı "söylemedi / tersini sandı" diye yazma. Kırdığın her puanı cevaptaki gerçek bir ifadeye veya açıkça eksik bırakılan bir alt soruya dayandır.
6. SERTLİK DENGESİ: Gerçek kavramsal hata, yüzeysel geçiştirme veya kritik bir alt soruyu tamamen yanlış/boş bırakma durumunda acıma ve < {pass_threshold} verip yak. Ama öz mekanizma sağlam, yalnız tek ufak pürüz varsa 3+3+1=7 yapıp yakma; 8-9/10 ile geçirip tek cümlelik ince düzeltme notu bırak.
7. Üç ekseni ayrı tam sayı puanla:
   - intuition: 0 ile 4 arası tam sayı (Sezgi ve Mekanizma)
   - math: 0 ile 4 arası tam sayı ({rigor_label})
   - clarity: 0 ile 2 arası tam sayı (Netlik ve Çelişkisizlik)
8. Toplam >= {pass_threshold} ise: 2 kısa cümleyle neyi tam isabet yakaladığını teyit et; ufak bir ifade sürçmesi varsa tek kısa cümleyle düzelt, yoksa tek ince bir derinleştirme notu bırak. gap_summary boş string olsun.
9. Toplam < {pass_threshold} ise: Bu soru artık yakıldığı için saklamana gerek yok; 2-4 kısa, son derece sezgisel Türkçe cümleyle cevabın TAM olarak nerede kırıldığını ve doğrusunun arkasındaki sezgisel fikri açıkla. gap_summary alanına gerçekten düştüğü temel yanılgıyı/eksiği 1 kısa cümleyle yaz.
10. Matematiksel ifade gerekiyorsa temiz LaTeX ($...$ veya $$...$$) kullan. Emdash (—) KULLANMA.

Yalnızca geçerli JSON döndür:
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
        role_tr = "Öğrenci" if msg.get("role") == "user" else "Rehber"
        history_lines.append(f"{role_tr}: {msg.get('md', '')}")
    if user_message:
        history_lines.append(f"Öğrenci: {user_message}")

    rigor_label = room.get("rigor_label") or lesson.get("rigor_label") or "Teknik"
    bd = burned_rec.get("breakdown") or {}
    prompt = f"""Sen Grasp içindeki sezgisel düşünme ortağısın. Öğrenci bir roguelike kapı sorusunda {burned_rec.get('score', 0)}/10 aldı (Sezgi {bd.get('intuition', 0)}/4, {rigor_label} {bd.get('math', 0)}/4, Netlik {bd.get('clarity', 0)}/2); soru yakıldı ve şimdi kör noktasını kapatmak için tartışıyor.

Ders: {lesson['title']}
Oda: {room['title']}
Oda anlatımı:
{room.get('lesson_md', '')[:4500]}

Yakılan soru: {burned_rec.get('prompt_md', '')}
Öğrencinin cevabı: {burned_rec.get('answer', '')}
İlk hakem geri bildirimi: {burned_rec.get('feedback_md', '')}

Tartışma geçmişi:
{chr(10).join(history_lines) or '(İlk tartışma turu: öğrencinin nerede takıldığını sade ve somut örnekle aç.)'}

KURALLAR:
1. Önce sezgiyi, geometrik/fiziksel veya somut bir örnekle mantığı kur; kuru tanım yığma.
2. Matematiksel ifade gerekiyorsa temiz LaTeX ($...$ veya $$...$$) ile yaz.
3. Yeni çekilecek soru henüz üretilmedi; yeni soru hakkında tahmin veya ipucu verme. Yalnızca öğrencinin zihinsel modelindeki kırığı kalıcı olarak onar.
4. Sıcak, doğrudan, yüksek sinyalli Türkçe konuş; emdash (—) KULLANMA. Kısa ve net kal (en fazla 2-3 kısa paragraf).

Yalnızca yanıt metnini Markdown + LaTeX olarak döndür (JSON sarmalama yok)."""

    return call_claude_cli(prompt, timeout=70)


def generate_fresh_room_question(
    lesson: dict[str, Any],
    room: dict[str, Any],
    burned_questions: list[dict[str, Any]],
) -> dict[str, Any]:
    """Generate a brand-new unseen gatekeeper question for a room after previous ones were burned."""
    rigor_label = room.get("rigor_label") or lesson.get("rigor_label") or "Teknik Doğruluk ve Uygulama"
    burned_summary = []
    for idx, b in enumerate(burned_questions, 1):
        burned_summary.append(
            f"{idx}. Açı: {b.get('angle', 'belirsiz')} | Puan: {b.get('score', 0)}/10 | Kırık: {b.get('gap_summary', '')}\n"
            f"   Soru: {b.get('prompt_md', '')}"
        )
    burned_txt = "\n".join(burned_summary) or "(Henüz yakılan soru yok.)"

    prompt = f"""Sen alanında uzman bir eğitmen ve Roguelike öğrenme tasarımcısısın.
Öğrenci aşağıdaki odada önceki kapı sorusunu geçemedi ve o soru YAKILDI. Şimdi aynı kavramı ölçen ama YÜZEYDE VE AÇIDA TAMAMEN YENİ bir kapı sorusu üretmelisin.

Ders: {lesson['title']} ({lesson.get('source_ref', '')})
Oda: {room['title']}
İkinci rubrik ekseni: {rigor_label}
Kavram özeti: {room.get('concept_core', '')}
Oda metni:
{room.get('lesson_md', '')[:4500]}

DAHA ÖNCE YAKILAN SORULAR (ASLA TEKRARLAMA VEYA SADECE SAYI DEĞİŞTİRİP KOPYALAMA):
{burned_txt}

KRİTİK KURALLAR:
1. Önceki sorularla aynı kalıbı, aynı sayıları veya aynı senaryoyu KULLANMA. Farklı bir açı seç: ters yönden sorma, sınır durumu testi, hatalı bir iddiayı çürütme, somut senaryo analizi veya iki kavramı çarpıştırma.
2. Yalnızca bu odanın (ve önceki odaların) bilgisini kullan; ileriki kilitli odalardan kavram sızdırma.
3. ODAKLI VE KISA TUT: En fazla 2 net alt soru sor (4-5 parçalı sınav kâğıdı yazma). Öğrenci 3-5 cümlede net biçimde cevaplayabilmeli.
4. YAPAY HESAP İCAT ETME: Bu oda metninde ağır sayısal/formül hesabı yoksa (ağırlıklı kavramsalsa), sırf ikinci ekseni doldurmak için ders metninde geçmeyen yapay aritmetik/karekök hesabı uydurma; bunun yerine ikinci eksende ({rigor_label}) teknik doğruluk, sınır durumu veya karşı-örnek ölç.
5. Çoktan seçmeli YASAK. Doğal ve net dil (dersin diliyle uyumlu), gerekiyorsa temiz LaTeX ($...$ veya $$...$$). Emdash (—) KULLANMA.
6. Gizli 3 parçalı rubrik (4 + 4 + 2 = 10 puan) oluştur; her eksen birebir kelime ezberi değil, gerçek anlayışı ölçecek biçimde özlü ve denetlenebilir olsun.

Yalnızca geçerli JSON döndür:
{{
  "angle": "Bu yeni sorunun test ettiği taze açı (kısa etiket)",
  "rigor_label": "{rigor_label}",
  "prompt_md": "Yeni kapı sorusu (Markdown + LaTeX)...",
  "placeholder": "Cevabını kendi sözlerinle net biçimde yaz...",
  "rubric": {{
    "intuition": "4 puan kriteri (Sezgi ve Mekanizma)...",
    "math": "4 puan kriteri ({rigor_label})...",
    "clarity": "2 puan kriteri (Netlik ve Çelişkisizlik)..."
  }}
}}"""

    raw = call_claude_cli(prompt, timeout=75)
    data = _extract_json_block(raw)
    rub = data.get("rubric") or {}
    return {
        "id": f"q-roll-{int(time.time() * 1000)}",
        "attempt_num": len(burned_questions) + 1,
        "angle": str(data.get("angle") or "Yeni açı"),
        "rigor_label": str(data.get("rigor_label") or rigor_label),
        "prompt_md": str(data.get("prompt_md") or ""),
        "placeholder": str(data.get("placeholder") or "Cevabını kendi sözlerinle net biçimde yaz..."),
        "rubric": {
            "intuition": str(rub.get("intuition") or ""),
            "math": str(rub.get("math") or ""),
            "clarity": str(rub.get("clarity") or ""),
        },
    }


def _slugify(text: str, fallback: str = "ders") -> str:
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
        raise ValueError("Ders konusu boş olamaz.")

    n_rooms = max(2, min(6, int(num_rooms or 4)))
    slug = _slugify(topic, fallback="oda-dersi")
    lesson_id = f"rm-{slug}-{int(time.time()) % 10000:04d}"
    lesson_dir = DATA_DIR / lesson_id
    lesson_dir.mkdir(parents=True, exist_ok=True)

    add_dirs: list[Path] = []
    tools = ""
    source_block = ""
    if source_pdf_bytes:
        pdf_path = lesson_dir / "source.pdf"
        pdf_path.write_bytes(source_pdf_bytes)
        add_dirs.append(lesson_dir)
        tools = "Read"
        source_block += (
            f"KAYNAK PDF: Önce Read aracıyla `{pdf_path}` dosyasını oku ve odaları doğrudan bu kaynağın içeriğine sadık kalarak kur.\n"
        )
    if source_text:
        (lesson_dir / "source.txt").write_text(source_text, encoding="utf-8")
        source_block += f"KAYNAK METİN / NOTLAR:\n{source_text[:45000]}\n"
    if not source_block:
        source_block = "(Harici kaynak metin verilmedi; konu başlığı ve seviye doğrultusunda kendi alan bilginle tutarlı, derin ve ilerlemeli bir müfredat kur.)"

    level_txt = level.strip() or "üniversite / ileri sezgisel"
    folder = _safe_folder_name(vault_folder or topic, fallback="General")

    prompt = f"""Sen alanında dünya standartlarında bir eğitmen ve bilişsel öğrenme tasarımcısısın.
Aşağıdaki konu ve (varsa) kaynak materyal için Grasp uygulamasının **Roguelike Oda Modu** formatında tam bir ders paketi (JSON) derle.

Konu: {topic}
Hedef seviye: {level_txt}
Oda sayısı: TAM {n_rooms} oda
Kaynak adı: {source_name or '(Konu tabanlı)'}

{source_block}

PEDAGOJİ VE TASARIM KURALLARI:
1. KONU AGNOSTİK & ÖNCE SEZGİ: Hangi alan olursa olsun (matematik, yazılım, tıp, biyoloji, tarih, iktisat, fizik, hukuk, felsefe vb.) her odada ÖNCE temel sezgisel fikri, somut örneği veya zihinsel resmi kur; teknik terimi ve (yalnız alan gerektiriyorsa) formülü onun üstüne oturt. Kuru tanım veya madde yığını YASAK.
2. İLERLEMELİ ZİNCİR: Her oda tek bir temel kavramsal eşiği derinlemesine açar ve sonunda bir sonraki odanın sorusunu doğal olarak doğurur. Her `lesson_md` akıcı, iyi yapılandırılmış, alt başlıklı (`### ...`), somut örnekli ve okunaklı olsun (oda başına ~350-650 kelime).
3. İKİNCİ EKSEN ETİKETİ (`rigor_label`): Konuya uygun kısa bir etiket seç (ör. matematik/fizik/ML için `"Matematik"`, yazılım/sistem için `"Teknik & Uygulama"`, biyoloji/tıp için `"Mekanizma"`, tarih/sosyal bilimler için `"Kanıt & Analiz"`). Odanın doğasında hesap yoksa yapay hesap uydurma!
4. ODA KAPI SORUSU (`seed_question`): Çoktan seçmeli YASAK. En fazla 2 odaklı alt görev sor (3-5 cümlede net cevaplanabilir). Ezber/tanım değil, kavrayış ve uygulama ölçsün. 3 parçalı gizli rubrik (`intuition`: 4p, `math`: 4p, `clarity`: 2p) kelime ezberi değil mekanizma odaklı olsun.
5. 3 FAZLI BLOOM BOSS (sıfır çoktan seçmeli):
   - Faz 1 (`Faz 1 · Apply`): Gerçek uygulama, sınır durumu veya hata teşhisi.
   - Faz 2 (`Faz 2 · Analyze · Transfer`): Öğrencinin önceki notlarına bağlı olmayan, 2 cümlede sıfırdan tanımlanan yepyeni bir alana/senaryoya transfer problemi.
   - Faz 3 (`Faz 3 · Evaluate`): İlk bakışta ikna edici duran 2 sinsi hatalı iddia ver ve ikisindeki açığı yakalat.
6. DİL VE BİÇİM: Konunun/kaynağın diline uy (Türkçe ise akıcı, yüksek sinyalli Türkçe; İngilizce ise akıcı İngilizce). Gerekiyorsa temiz LaTeX ($...$ / $$...$$) kullan. Emdash (—) KULLANMA.

Yalnızca şu şemada geçerli JSON döndür:
{{
  "title": "Ders başlığı",
  "short_name": "Kısa menü adı (max 34 karakter)",
  "subtitle": "Tek satırlık merak uyandıran özet",
  "source_ref": "Kaynak etiketi (ör. kitap/makale adı veya konu seviyesi)",
  "rigor_label": "İkinci eksen etiketi (ör. Teknik & Uygulama / Matematik / Kanıt & Analiz)",
  "rooms": [
    {{
      "id": "room-1",
      "index": 1,
      "short_title": "Kısa sekme adı (2-3 kelime)",
      "title": "Oda başlığı",
      "subtitle": "Tek satırlık oda alt başlığı",
      "rigor_label": "Bu oda için ikinci eksen etiketi",
      "concept_core": "Bu odanın çekirdek kavram özeti (hakem ve soru üretici için)",
      "lesson_md": "### ...\\n\\nSezgisel oda anlatımı...",
      "seed_question": {{
        "id": "q-r1-seed",
        "attempt_num": 1,
        "angle": "Sorunun test ettiği açı",
        "prompt_md": "En fazla 2 odaklı alt sorulu kapı sorusu...",
        "placeholder": "Cevabını kendi sözlerinle yaz...",
        "rubric": {{
          "intuition": "4 puan kriteri...",
          "math": "4 puan kriteri...",
          "clarity": "2 puan kriteri..."
        }}
      }}
    }}
  ],
  "boss": {{
    "title": "Boss başlığı",
    "phases": [
      {{
        "id": "phase-1",
        "bloom_label": "Faz 1 · Apply",
        "title": "Kısa başlık",
        "prompt_md": "Soru...",
        "placeholder": "Cevabını yaz...",
        "rubric": "Gizli kabul kriterleri..."
      }}
    ]
  }}
}}"""

    raw = call_claude_cli(prompt, tools=tools, add_dirs=add_dirs, timeout=240)
    plan = _extract_json_block(raw)
    raw_rooms = plan.get("rooms") or []
    if not raw_rooms:
        raise RuntimeError("Ders derlenemedi: odalar oluşturulamadı.")

    lesson_rigor = str(plan.get("rigor_label") or "Teknik & Uygulama").strip()
    rooms_norm = []
    for i, rm in enumerate(raw_rooms, 1):
        rid = f"room-{i}"
        sq = rm.get("seed_question") or {}
        rub = sq.get("rubric") or {}
        rm_rigor = str(rm.get("rigor_label") or lesson_rigor).strip()
        rooms_norm.append({
            "id": rid,
            "index": i,
            "short_title": str(rm.get("short_title") or rm.get("title") or f"Oda {i}")[:28],
            "title": str(rm.get("title") or f"Oda {i}"),
            "subtitle": str(rm.get("subtitle") or ""),
            "visual": None,
            "rigor_label": rm_rigor,
            "concept_core": str(rm.get("concept_core") or rm.get("title") or ""),
            "lesson_md": str(rm.get("lesson_md") or ""),
            "seed_question": {
                "id": f"q-{lesson_id}-r{i}-seed",
                "attempt_num": 1,
                "angle": str(sq.get("angle") or "Temel kavrayış"),
                "rigor_label": rm_rigor,
                "prompt_md": str(sq.get("prompt_md") or ""),
                "placeholder": str(sq.get("placeholder") or "Cevabını kendi sözlerinle yaz..."),
                "rubric": {
                    "intuition": str(rub.get("intuition") or "Temel mekanizmayı doğru kurar."),
                    "math": str(rub.get("math") or "Teknik ayrıntıyı/örneği doğru uygular."),
                    "clarity": str(rub.get("clarity") or "Çelişkisiz ve anlaşılır ifade eder."),
                },
            },
        })

    boss = plan.get("boss") or {}
    phases = boss.get("phases") or []
    phases_norm = []
    for i, ph in enumerate(phases, 1):
        phases_norm.append({
            "id": str(ph.get("id") or f"phase-{i}"),
            "bloom_label": str(ph.get("bloom_label") or f"Faz {i}"),
            "title": str(ph.get("title") or f"Faz {i}"),
            "prompt_md": str(ph.get("prompt_md") or ""),
            "placeholder": str(ph.get("placeholder") or "Cevabını yaz..."),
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

    prompt = f"""Sen alanında dünya standartlarında bir eğitmen ve bilişsel öğrenme tasarımcısısın.
Aşağıdaki YouTube dersinin zaman damgalı transkriptinden Grasp uygulaması için katı, derin ve sezgisel bir ders planı (JSON) derle.

Video: {meta['title']} (Süre: {meta['duration_sec']} sn)
Transkript:
{transcript[:55000]}

KRİTİK KURALLAR:
1. TAM 4 cerrahi Auto-Pause durağı seç. Asla tanım/ezber (Remember) sorusu koyma! Her durak, hocanın cevabı veya kilit adımı açıklamadan 3-10 saniye ÖNCE durduracak şekilde seçilmeli (pre-reveal expectation failure).
2. Tüm sorular ve açıklamalar son derece SEZGİSEL (önce fiziksel/geometrik/zihinsel fikir, terim sonra) ve doğal Türkçe olmalı.
3. Matematiksel ifade gerekiyorsa temiz LaTeX ($...$ satır içi, $$...$$ blok) ile yaz; emdash (—) kullanma.
4. 3 Fazlı Bloom Boss (sıfır çoktan seçmeli; serbest yazılı/analitik cevap):
   - Faz 1 (Apply): Basit yüzeysel soru YASAK! Gerçek uygulama, türetme, sınır durumu veya hata teşhisi.
   - Faz 2 (Analyze / Transfer): Kullanıcının eski notlarına bağlanma; tamamen SIFIRDAN, 2 cümlede tanımını verdiğin bambaşka bir alandan gerçek bir Transfer problemi kur.
   - Faz 3 (Evaluate): İki sinsi ama ilk bakışta ikna edici hatalı iddia ver ve ikisindeki teknik/mantıksal açığı yakalat.
5. `content_end_sec`: Dersin asıl anlatımının bittiği saniye (sondaki yoklama/ödev lojistiği hariç).
6. `folder_name`: Bu dersin notları için kısa, sade bir klasör adı öner (ör. `Operating-Systems`, `Linear-Algebra`, `Cell-Biology`).

Yalnızca şu şemada geçerli JSON döndür:
{{
  "subtitle": "Kısa alt başlık",
  "folder_name": "Kisa-Konu-Klasoru",
  "content_end_sec": 4900,
  "stops": [
    {{
      "id": "stop-1",
      "time_sec": 1200,
      "time_label": "20:00",
      "short_title": "Kısa başlık",
      "kind": "pre-reveal",
      "prompt_md": "Sezgisel soru ($LaTeX$ destekli)...",
      "rubric": "Gizli değerlendirme rehberi...",
      "perde0_title": "Perde 0 kısa başlık",
      "perde0_md": "Hiç ön bilgi gerektirmeyen sade, somut 2-3 cümle sezgi + küçük somut örnek..."
    }}
  ],
  "boss": {{
    "title": "Ders Boss başlığı",
    "phases": [
      {{
        "id": "phase-1",
        "bloom_label": "Faz 1 · Apply",
        "title": "Kısa başlık",
        "prompt_md": "Soru ($LaTeX$ destekli)...",
        "placeholder": "Kısa ipucu olmadan cevap yer tutucusu...",
        "rubric": "Gizli kabul kriterleri..."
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
        pred_lines.append(f"- {sid} (eminlik %{pdata.get('confidence', 50)}): {pdata.get('prediction', '')}")
    room_lines = []
    if lesson.get("mode") == "rooms":
        rp_map = lesson["state"].get("room_progress", {})
        for rm in lesson.get("rooms", []):
            rp = rp_map.get(rm["id"], {})
            ca = rp.get("cleared_attempt") or {}
            burned = rp.get("burned") or []
            room_lines.append(f"- Oda {rm.get('index', '')} ({rm['title']}): {ca.get('score', '?')}/10 (yakılan soru: {len(burned)})")
            for b in burned:
                if b.get("gap_summary"):
                    room_lines.append(f"  Kırılan varsayım: {b['gap_summary']}")
    break_lines = [f"- {b}" for b in lesson["state"].get("boss_breaks", [])]
    q_lines = []
    for q in lesson["state"].get("questions", []):
        line = f"- [{q.get('time_label', '')}] {q.get('text', '')}"
        msgs = q.get("messages") or []
        if msgs:
            last_a = next((m.get("md", "") for m in reversed(msgs) if m.get("role") == "assistant"), "")
            if last_a:
                line += f"\n  Tartışma özeti: {last_a[:300]}"
        q_lines.append(line)

    today = _today_str()
    nb_instruction = (
        "Önce Read aracıyla şu fiziksel defter fotoğraflarını bizzat açıp el yazısı notları dikkatle oku:\n"
        + "\n".join(f"- {p}" for p in nb_existing)
        if nb_existing
        else "Henüz fiziksel defter fotoğrafı yüklenmedi; öğrencinin oda/tahmin izleri, kırılma notları ve seçilen kareler üzerinden taslak oluştur."
    )

    progress_section = (
        f"Roguelike oda ilerlemesi ve kırılan varsayımlar:\n{chr(10).join(room_lines) or '- Yok'}"
        if lesson.get("mode") == "rooms"
        else f"Öğrencinin kendi tahminleri:\n{chr(10).join(pred_lines) or '- Yok'}"
    )

    prompt = f"""Sen Grasp uygulamasının ders sonu atomik Markdown bilgi notu derleyen asistanısın (Obsidian uyumlu).

{nb_instruction}

Ders: {lesson['title']} ({lesson.get('source_ref', '')})
Mevcut `{folder}/` notları (mükerrer açma, uygunsa wikilink ver): {existing_notes}
Seçilen video kareleri (embed biçimi ![[dosya]]):
{json.dumps(frames_meta, ensure_ascii=False, indent=2)}

{progress_section}

Boss savaşında yakalanan kırılma izleri:
{chr(10).join(break_lines) or '- İlk denemede geçildi'}

Ders sırasında öğrencinin park ettiği ve tartıştığı sorular:
{chr(10).join(q_lines) or '- Yok'}

NOT BİÇİM KURALLARI (KESİN UY):
- Notun dili sade, SEZGİSEL ve dersin diliyle uyumlu olsun (Türkçe derste teknik terimler İngilizce kalabilir).
- Emdash (—) KULLANMA. Virgül, iki nokta veya normal tire kullan.
- YAML frontmatter: title, created ({today}), modified ({today}), type: note, status: active, tags.
- Matematik formülleri gerekiyorsa temiz LaTeX ($...$ satır içi, $$...$$ blok).
- Önce sezgiyi anlat, sonra formülü veya teknik mekanizmayı kur; seçilen video kareleri varsa `![[dosya_adi.jpg]]` biçiminde en anlamlı paragrafın hemen altına yerleştir.
- Öğrencinin el yazısındaki kendi vurgularını, oda kırılmalarını ve Boss kırılma izlerini koru.
- Altına varsa `İlgili: [[...]]` wikilink satırı ekle.

Yalnızca şu JSON formatında döndür:
{{
  "filename": "Kisa-Baslik.md",
  "title": "Kısa Başlık",
  "moc_entry": "- [[Kisa-Baslik]] : tek satırlık sezgisel özet",
  "markdown": "---\\ntitle: ...\\n---\\n..."
}}"""

    add_dirs = [lesson_dir] if nb_existing else []
    tools = "Read" if nb_existing else ""
    raw = call_claude_cli(prompt, tools=tools, add_dirs=add_dirs, timeout=120)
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

    safe_name = re.sub(r"[^A-Za-z0-9ÇçĞğİıÖöŞşÜü ._-]", "", draft.get("filename", "Ders-Notu.md")).strip()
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
            f"{folder} not haritası.\n\n## Temeller\n\n{moc_entry}\n"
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


def list_lessons() -> list[dict[str, Any]]:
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
