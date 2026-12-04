# SupplyChainOps

**Autonomous Inventory & Restocking Orchestration Agent** — proyek UAS AI Agent System.

SupplyChainOps adalah aplikasi web yang membantu manajer gudang mengotomatiskan
pemantauan stok dan perencanaan pengadaan. Pengguna memberi satu perintah dalam
bahasa biasa, lalu AI Agent memecahnya menjadi beberapa langkah, memanggil tool
(query database, hitung logistik, kirim notifikasi), dan menghasilkan laporan +
draf Purchase Order.

> **Status dokumen ini:** panduan setup sampai **Fase 3 (Backend API)**.
> Diperbarui tiap fase baru selesai.

---

## Komponen (gambaran besar)

| Komponen | Peran |
|----------|-------|
| **LLM**     | Mengambil keputusan: tool mana yang dipanggil + argumennya |
| **Harness** | Mengatur loop eksekusi, batas iterasi, error handling, pencatatan jejak |
| **Agent**   | Pelaksana multi-langkah (Reason -> Act -> Observe) |
| **Tools**   | Database Query, Calculator (restock), Notification/Webhook |

---

## Prasyarat (install sekali di tiap laptop)

- **Python 3.11+** — cek: `python --version`
- **Git** — cek: `git --version`
- **Node.js 20+** — untuk frontend (Fase 8), boleh dipasang nanti
- (Opsional) **DB Browser for SQLite** — https://sqlitebrowser.org

---

## Struktur folder (saat ini)

```
SupplyChainOps/
├── README.md
├── .gitignore
└── backend/
    ├── venv/                 <- (TIDAK di-commit)
    ├── .env                  <- API key (TIDAK di-commit)
    ├── .env.example          <- template env (di-commit)
    ├── requirements.txt
    ├── database.py           <- koneksi, session, get_db
    ├── models.py             <- definisi 5 tabel
    ├── seed.py / check.py    <- isi & verifikasi data
    ├── main.py               <- server FastAPI + endpoint
    ├── tools.py              <- 4 tools yang dipakai agent
    ├── test_tools.py         <- uji manual tools
    ├── llm.py                <- koneksi Gemini (ask, ask_json)
    ├── test_llm.py           <- uji koneksi LLM
    ├── agent.py              <- ReAct agent loop + harness
    ├── test_agent.py         <- uji agent end-to-end
    └── supplychainops.db     <- database (TIDAK di-commit)
└── frontend/                 <- aplikasi Next.js
    ├── app/page.tsx          <- halaman utama (dashboard + playground + trace)
    ├── package.json
    └── ...
```

## Tools (Fase 4)

| Tool | Fungsi |
|------|--------|
| `query_inventory` | Ambil data stok per gudang (bisa filter low-stock) |
| `get_sales_average` | Rata-rata penjualan harian N hari terakhir |
| `calculate_restock` | Hitung safety stock, reorder point, qty pesan (deterministik) |
| `create_purchase_order` | Susun draf Purchase Order |

---

## Cara menjalankan 

### 1. Clone repo
```bash
git clone <URL_REPO_GITHUB>
cd SupplyChainOps/backend
```

### 2. Buat & aktifkan virtual environment
```bash
python -m venv venv
```
**Windows:** `venv\Scripts\activate`  |  **Mac/Linux:** `source venv/bin/activate`

> **Catatan Windows:** jika `python` terasa "salah sasaran" (lihat Troubleshooting),
> gunakan `.\venv\Scripts\python.exe` sebagai ganti `python`.

### 3. Install paket
```bash
pip install -r requirements.txt
```

### 4. Isi database
```bash
python seed.py
```
Output: `Seed selesai: 2 supplier, 5 produk, 7 baris stok, data penjualan 40 hari.`

### 5. Verifikasi data (opsional)
```bash
python check.py
```

### 6. Jalankan server API
```bash
python -m uvicorn main:app --reload
```
Lalu buka di browser:
- http://localhost:8000/health — cek server hidup
- http://localhost:8000/inventory/low-stock — daftar barang di bawah minimum
- http://localhost:8000/docs — dokumentasi API interaktif (Swagger)

Hentikan server dengan `Ctrl + C`.

---

## Daftar Endpoint

| Method | Path | Fungsi |
|--------|------|--------|
| GET  | `/health` | Cek status server |
| GET  | `/products` | Daftar semua produk |
| GET  | `/inventory/low-stock` | Barang di bawah stok minimum |
| POST | `/run-task` | Jalankan agent (body: `{"command": "..."}`) |
| GET  | `/logs` | Jejak eksekusi agent terbaru |

---

## Troubleshooting

### `ModuleNotFoundError` padahal sudah di-install
`python`/`pip` menunjuk ke Python global, bukan venv. Gunakan Python venv eksplisit:
```powershell
.\venv\Scripts\python.exe -m pip install --ignore-installed -r requirements.txt
.\venv\Scripts\python.exe -m uvicorn main:app --reload
```
Cek interpreter: `python -c "import sys; print(sys.executable)"`

### `venv\Scripts\activate` ditolak (execution policy)
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

---

## Catatan penting untuk tim

- **Jangan commit** `venv/` dan `*.db` (sudah diatur di `.gitignore`).
  Tiap anggota buat venv & database sendiri (jalankan `seed.py`).
- **Kalau menambah paket baru**, perbarui daftar lalu commit:
  ```bash
  pip freeze > requirements.txt
  ```
- **Jangan commit API key.** Nanti (Fase 5) disimpan di `.env` yang sudah di-ignore.

---

## Progress fase

- [x] Fase 0 — Setup alat (Python, Git, Node)
- [x] Fase 1 — Struktur proyek & repo
- [x] Fase 2 — Database (models, seed, verifikasi)
- [x] Fase 3 — Backend FastAPI + endpoint `/health`
- [x] Fase 4 — Tools (DB query, calculator, notification)
- [x] Fase 5 — Integrasi LLM + tool calling
- [x] Fase 6 — Harness + Agent loop (ReAct)
- [x] Fase 7 — Endpoint `/run-task` + trace
- [ ] Fase 8 — Frontend (Next.js dashboard)
- [ ] Fase 9 — Pengujian + Docker
- [ ] Fase 10 — Deploy + finalisasi laporan