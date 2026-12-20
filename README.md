# Grasp (Grasp of Knowledge)

Herhangi bir konuyu pasif okuma veya video tüketimiyle değil, **önce sezgi, kapalı defter kapı sınavı, aktif tahmin, 3 fazlı Bloom Boss ve ders sonu atomik not derleme** döngüsüyle kavramak için yerel AI4Learning web uygulaması.

Konu agnostiktir: matematik, bilgisayar bilimleri, fizik, biyoloji, tıp, tarih, iktisat veya kendi ders PDF/notlarınla çalışabilirsin.

## İki Çalışma Modu

1. **Roguelike Oda Modu (PDF / Not / Konu Tabanlı)**
   - Herhangi bir konu adı, yapıştırılmış ders notu veya yüklediğin `.pdf` / `.md` / `.txt` dosyası 2–6 kavramsal odaya bölünür.
   - Her oda önce sezgi ve somut örnekle anlatır; **"Kapıyı Dene"** dediğinde anlatım gizlenir (kapalı defter).
   - 10 puanlık rubrik (**Sezgi 4 + Teknik/Konu Ekseni 4 + Netlik 2**, geçiş eşiği `≥ 8/10`) ile değerlendirilir.
   - `< 8/10` kalırsan o soru **hemen yakılır (diskalifiye)**; altında çok turlu tartışma açılır ve **"Yeni Soru Çek (Farklı Açı)"** ile aynı kavramı başka açıdan ölçen taze soru gelir.
   - Tüm odalar temizlenince **3 Fazlı Bloom Boss** (`Apply` → sıfırdan alan `Transfer` → hatalı iddia `Evaluate`) açılır.

2. **YouTube Video Modu**
   - Herhangi bir YouTube ders linki 4 adet spoiler-denetimli **Auto-Pause** durağı + 3 Fazlı Bloom Boss olarak derlenir.
   - Hoca cevabı açıklamadan hemen önce video durur; tahminini + eminlik yüzdelerini kilitlersin.
   - Kısayollar: `Space` oynat/duraklat · `←`/`→` ±15 sn · `F` tam ekran · `S` kare yakala · `Q` soru park et.

3. **Soru Parkı (`Q`) ve Defter → Markdown Notları**
   - Hem oda hem video modunda `Q` ile aklına takılan soruları anında park edip bağlam farkında tartışabilirsin.
   - Boss düştükten sonra fiziksel defter sayfalarını sürükle-bırak ya da aynı ağdaki telefonundan QR kodla yükleyebilir, ders sonu atomik Markdown notunu önizleyip `./notes/` (veya ayarladığın Obsidian vault) klasörüne yazdırabilirsin.

## Gereksinimler

- **Python 3.10+** (yalnız standart kütüphane, `pip install` gerekmez)
- **Claude Code CLI** (`claude` komutunun oturum açık olması — ücretli API anahtarı yerine yerel abonelik CLI'ı kullanır)
- *(Yalnız YouTube video modu için)* `yt-dlp` ve `ffmpeg`

## Kurulum ve Çalıştırma

```bash
git clone https://github.com/uuu4/grasp.git
cd grasp
python3 server.py
```

Tarayıcıda aç: `http://127.0.0.1:8765`

İlk açılışta ekrandan **Oda Dersi Oluştur** (konu, metin veya PDF) ya da **YouTube Dersi Derle** diyerek ilk dersini oluşturabilirsin.

### İsteğe Bağlı Ayarlar (`.env`)

`.env.example` dosyasını `.env` olarak kopyalayıp değiştirebilirsin:

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `GRASP_PORT` | `8765` | Yerel sunucu portu |
| `GRASP_NOTES_DIR` | `./notes` | Ders sonu Markdown notlarının yazılacağı klasör (Obsidian vault yolu verilebilir) |
| `GRASP_DATA_DIR` | `./data/lessons` | Derlenen derslerin ve ilerlemenin saklandığı klasör |
| `GRASP_MODEL` | `sonnet` | Claude CLI model adı |
| `GRASP_CLAUDE_BIN` | `claude` | Claude CLI ikili yolu |

## Testler

Harici bağımlılık veya canlı LLM çağrısı olmadan çalışır:

```bash
python3 -m unittest discover -s tests -v
```
