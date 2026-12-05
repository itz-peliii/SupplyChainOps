# SupplyChainOps

**Autonomous Inventory & Restocking Orchestration Agent** — proyek UAS AI Agent System.

SupplyChainOps adalah aplikasi web yang membantu manajer gudang mengotomatiskan
pemantauan stok dan perencanaan pengadaan. Pengguna memberi satu perintah dalam
bahasa biasa, lalu AI Agent memecahnya menjadi beberapa langkah, memanggil tool
(query database, hitung logistik, buat Purchase Order), dan menghasilkan jawaban +
draf PO beserta jejak langkahnya.

---

## Komponen (gambaran besar)

| Komponen | Peran |
|----------|-------|
| **LLM**     | Mengambil keputusan: tool mana yang dipanggil + argumennya (Gemini) |
| **Harness** | Mengatur loop eksekusi, batas iterasi, retry, error handling, pencatatan jejak |
| **Agent**   | Pelaksana multi-langkah (Reason → Act → Observe) |
| **Tools**   | Database Query, Calculator (restock), Purchase Order |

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
│   ├── models.py             # definisi 5 tabel
│   ├── seed.py               # isi data contoh
│   ├── check.py              # verifikasi data
│   ├── main.py               # server FastAPI + endpoint
│   ├── tools.py              # 4 tools yang dipakai agent
│   ├── llm.py                # koneksi Gemini (ask, ask_json) + retry
│   ├── agent.py              # ReAct agent loop + harness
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
| `update_stock` | Ubah jumlah stok suatu barang di gudang |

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

Isi database lalu jalankan server:
````bash
python seed.py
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
| GET  | `/logs` | Jejak eksekusi agent terbaru |
| GET  | `/inventory` | Semua baris stok (untuk dashboard) |
| POST | `/inventory/update` | Ubah stok satu barang (`{sku, warehouse, current_stock}`) |

---

## Pengujian

Unit test (dari folder `backend/`, venv aktif):
````bash
python -m pytest -v
````
Menguji `calculate_restock` (deterministik). Harusnya **4 passed**.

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
  Tiap anggota buat venv, `.env`, dan database sendiri (jalankan `seed.py`).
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