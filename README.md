# SupplyChainOps

**Autonomous Inventory & Restocking Orchestration Agent** — proyek UAS AI Agent System.

SupplyChainOps adalah aplikasi web yang membantu manajer gudang mengotomatiskan
pemantauan stok dan perencanaan pengadaan. Pengguna memberi satu perintah dalam
bahasa biasa, lalu harness meminta keputusan JSON dari LLM, menjalankan tool
yang tervalidasi, dan menghasilkan jawaban, trace, serta draf PO.

---

## Komponen (gambaran besar)

| Komponen | Peran |
|----------|-------|
| **LLM**     | Menghasilkan satu keputusan JSON untuk langkah berikutnya (Gemini) |
| **Harness** | Memvalidasi keputusan/input, menjalankan loop (maks. 15 langkah), mengelola status dan trace |
| **Agent**   | Menyusun prompt dan meminta keputusan berikutnya dari LLM; tidak menjalankan loop |
| **Tools**   | Database Query, Calculator (restock), Purchase Order, perubahan stok ber-approval |

Retry error sementara LLM berada di `llm.py`: maksimal 4 percobaan total dengan
waktu tunggu kumulatif maksimal 7 detik. Harness meminta koreksi sekali untuk
keputusan yang tidak valid dan dapat meminta agent memperbaiki error tool baca;
error tool tulis, kegagalan database, atau error yang berulang menghentikan run.
Tool tulis tidak otomatis diulang.

## Teknologi

- **Frontend:** Next.js (React, TypeScript) + Tailwind CSS
- **Backend:** Python + FastAPI + Uvicorn
- **AI/LLM:** Google Gemini (via `google-genai`), tool-calling berbasis JSON terstruktur
- **Database:** SQLite + SQLAlchemy ORM
- **Testing:** pytest

---

## Prasyarat (install sekali di tiap laptop)

- **Python 3.11+** — cek: `python --version`
- **Node.js 20+** — cek: `node -v`
- **Git** — cek: `git --version`
- **API key Gemini** (gratis) — https://aistudio.google.com/apikey
- (Opsional) **DB Browser for SQLite** — https://sqlitebrowser.org

---

## Struktur folder

````
SupplyChainOps/
├── README.md
├── .gitignore
├── backend/
│   ├── venv/                 # (TIDAK di-commit)
│   ├── .env                  # API key (TIDAK di-commit)
│   ├── .env.example          # template env (di-commit)
│   ├── requirements.txt
│   ├── database.py           # koneksi, session, get_db
│   ├── models.py             # model database termasuk run approval
│   ├── seed.py               # isi data contoh
│   ├── check.py              # verifikasi data
│   ├── main.py               # server FastAPI + endpoint
│   ├── tools.py              # fungsi bisnis tools
│   ├── tool_registry.py      # kontrak tool untuk prompt dan dispatch
│   ├── harness.py            # loop, validasi, status, dan trace
│   ├── approval_service.py   # persistensi dan keputusan approval stok
│   ├── llm.py                # koneksi Gemini (ask, ask_json) + retry
│   ├── agent.py              # prompt dan permintaan keputusan LLM
│   ├── demo_tools.py         # demo manual tools
│   ├── demo_llm.py           # demo koneksi LLM
│   ├── demo_agent.py         # demo agent end-to-end
│   ├── test_calculate.py     # unit test pytest (calculate_restock)
│   └── supplychainops.db     # database (TIDAK di-commit)
└── frontend/                 # aplikasi Next.js (multi-halaman)
    ├── .env.local            # NEXT_PUBLIC_API_URL (TIDAK di-commit)
    ├── app/
    │   ├── globals.css       # design token (warna, font, ukuran)
    │   ├── layout.tsx        # chrome: sidebar + topbar + provider
    │   ├── page.tsx          # Dashboard (data asli)
    │   ├── components/
    │   │   ├── AgentContext.tsx   # state agent lintas halaman
    │   │   ├── Sidebar.tsx
    │   │   └── Topbar.tsx
    │   ├── agent/page.tsx     # Agent Workspace
    │   ├── trace/page.tsx     # Trace Inspector
    │   ├── tools/page.tsx     # Tool Registry
    │   └── reports/page.tsx   # Reports
    └── package.json
````

## Tools

| Tool | Fungsi |
|------|--------|
| `query_inventory` | Ambil data stok per gudang (bisa filter low-stock) |
| `get_sales_average` | Rata-rata penjualan harian N hari terakhir |
| `calculate_restock` | Hitung safety stock, reorder point, qty pesan (deterministik) |
| `create_purchase_order` | Susun draf Purchase Order |
| `update_stock` | Mengajukan perubahan stok yang baru dijalankan setelah approval |

Perubahan stok dari agent disimpan sebagai aksi pending dan hanya dijalankan
setelah disetujui melalui UI. Endpoint manual `POST /inventory/update` tetap
tersedia.

### Approval perubahan stok

Jika agent meminta `update_stock`, `POST /run-task` mengembalikan
`status: "awaiting_approval"`, `run_id`, detail stok lama/baru, dan trace.
Run serta argumen aksi disimpan di database; browser hanya mengirim keputusan
`approve` atau `reject`, bukan argumen stok. Persetujuan mengeksekusi argumen
tersimpan satu kali. Persetujuan ulang ditolak, dan aksi yang belum diputuskan
kedaluwarsa setelah 15 menit. Jika stok berubah sebelum persetujuan dijalankan,
aksi gagal dengan error konflik dan stok baru tidak ditimpa.

Run agent menggunakan status `completed`, `failed`, `incomplete`, atau
`awaiting_approval`. Setelah approval, status terminal juga dapat berupa
`rejected` atau `expired`. Setiap item trace memakai struktur:

```json
{
  "run_id": "id-run",
  "step": 1,
  "action": "query_inventory",
  "input": {"warehouse": "Surabaya"},
  "observation": [],
  "status": "ok"
}
```

Trace berisi aksi, input, hasil/error, dan status; trace tidak menyimpan
penalaran internal panjang LLM.

---

## Cara menjalankan 

### A. Backend

````bash
git clone <URL_REPO_GITHUB>
cd SupplyChainOps/backend
python -m venv venv
````
Aktifkan venv — **Windows:** `venv\Scripts\activate` | **Mac/Linux:** `source venv/bin/activate`

> **Catatan Windows:** jika `python` terasa "salah sasaran" (lihat Troubleshooting),
> pakai `.\venv\Scripts\python.exe` sebagai ganti `python`.

````bash
pip install -r requirements.txt
````

Buat file `backend/.env` (lihat `.env.example`), isi key milikmu:
````
GEMINI_API_KEY=xxx_key_kamu_xxx
GEMINI_MODEL=gemini-3.5-flash-lite
````

Untuk database baru yang belum memiliki data:
````bash
python seed.py
````

Untuk database lama, buat tabel approval dengan migrasi aditif berikut. Perintah
ini hanya membuat tabel/index yang belum ada dan tidak menghapus data; jangan
jalankan `seed.py` untuk migrasi:
````powershell
python -c "import pathlib, sqlite3; db=sqlite3.connect('supplychainops.db'); db.executescript(pathlib.Path('migrations/20261224_create_agent_runs.sql').read_text(encoding='utf-8')); db.close()"
````

Lalu jalankan server:
````bash
python -m uvicorn main:app --reload
````
Cek: http://localhost:8000/docs (dokumentasi API interaktif). Hentikan dengan `Ctrl + C`.

### B. Frontend (terminal terpisah)

````bash
cd frontend
npm install
````
Buat file `frontend/.env.local`:
````
NEXT_PUBLIC_API_URL=http://localhost:8000
````
Jalankan:
````bash
npm run dev
````
Buka http://localhost:3000 (backend harus nyala di :8000).

---

## Daftar Endpoint

| Method | Path | Fungsi |
|--------|------|--------|
| GET  | `/health` | Cek status server |
| GET  | `/products` | Daftar semua produk |
| GET  | `/inventory/low-stock` | Barang di bawah stok minimum |
| POST | `/run-task` | Jalankan agent (body: `{"command": "..."}`) |
| GET  | `/runs/{run_id}` | Ambil status run dan aksi approval |
| POST | `/runs/{run_id}/approval` | Setujui/tolak aksi (body: `{"decision": "approve"}` atau `{"decision": "reject"}`) |
| GET  | `/logs` | Jejak eksekusi agent terbaru |
| GET  | `/inventory` | Semua baris stok (untuk dashboard) |
| POST | `/inventory/update` | Ubah stok satu barang (`{sku, warehouse, current_stock}`) |

---

## Pengujian

Unit test (dari folder `backend/`, venv aktif):
````bash
python -m pytest -v
````
Test menggunakan provider/tool palsu dan database SQLite in-memory, sehingga
suite tidak memerlukan koneksi Gemini atau mengubah database aplikasi. Test
mencakup validasi JSON/argumen, pembatasan iterasi, status dan trace error,
tools baca/kalkulasi, response API, migrasi aditif, dan alur approval.

> Catatan: hanya file `test_*.py` yang dijalankan pytest. File `demo_*.py` adalah
> skrip coba-coba manual, jalankan dengan `python demo_agent.py`.

---

## Troubleshooting

### `ModuleNotFoundError` padahal sudah di-install
`python`/`pip` menunjuk ke Python global, bukan venv. Pakai Python venv eksplisit:
````powershell
.\venv\Scripts\python.exe -m pip install --ignore-installed -r requirements.txt
.\venv\Scripts\python.exe -m uvicorn main:app --reload
````
Cek interpreter: `python -c "import sys; print(sys.executable)"`

### `venv\Scripts\activate` ditolak (execution policy)
````powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
````

### Error `404 model ... no longer available`
Nama model Gemini sudah usang. Ganti `GEMINI_MODEL` di `.env` dengan model terbaru
(lihat daftar via skrip `list_models.py`).

### Error `503 UNAVAILABLE` saat agent jalan
Server Gemini sedang sibuk; sistem sudah otomatis retry. Jalankan ulang bila perlu.

### Frontend tidak ikut ter-commit
`create-next-app` kadang membuat repo Git terpisah di dalam `frontend/`. Hapus agar ikut repo utama:
````powershell
Remove-Item -Recurse -Force frontend\.git
````

---

## Catatan penting

- **Jangan commit** `venv/`, `*.db`, `.env`, `node_modules/` (sudah diatur di `.gitignore`).
  Tiap anggota buat venv, `.env`, dan database sendiri. Jalankan `seed.py` hanya
  untuk mengisi database baru yang kosong; jangan gunakan untuk migrasi atau
  database yang berisi data.
- **Kalau menambah paket Python**, perbarui daftar lalu commit:
  ````bash
  pip freeze > requirements.txt
  ````
- **Jangan commit API key.** Key ada di `.env` (sudah di-ignore); template-nya di `.env.example`.

---

## Progress fase

- [x] Fase 0 — Setup alat (Python, Git, Node)
- [x] Fase 1 — Struktur proyek & repo
- [x] Fase 2 — Database (models, seed, verifikasi)
- [x] Fase 3 — Backend FastAPI + endpoint `/health`
- [x] Fase 4 — Tools (DB query, calculator, purchase order)
- [x] Fase 5 — Integrasi LLM + konfigurasi model
- [x] Fase 6 — Harness + Agent loop (ReAct)
- [x] Fase 7 — Endpoint `/run-task` + trace
- [x] Fase 8 — Frontend Next.js (Dashboard, Agent, Trace)
- [x] Fase 9 — Pengujian (unit test pytest)
- [ ] Fase 10 — Docker + deploy + finalisasi laporan
````
````