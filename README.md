# SupplyChainOps

## Autonomous Inventory & Restocking Orchestration Agent — proyek UAS AI Agent System.

SupplyChainOps adalah aplikasi web yang membantu manajer gudang mengotomatiskan pemantauan stok dan perencanaan pengadaan. Pengguna memberi satu perintah dalam bahasa biasa, lalu AI Agent memecahnya menjadi beberapa langkah, memanggil tool (query database, hitung logistik, kirim notifikasi), dan menghasilkan laporan + draf Purchase Order.

Status dokumen ini: panduan setup sampai Fase 2 (Database). Akan diperbarui tiap fase baru selesai (backend, agent, frontend, dst).

### Komponen (gambaran besar)
Komponen	Peran
LLM	Mengambil keputusan: tool mana yang dipanggil + argumennya
Harness	Mengatur loop eksekusi, batas iterasi, error handling, pencatatan jejak
Agent	Pelaksana multi-langkah (Reason -> Act -> Observe)
Tools	Database Query, Calculator (restock), Notification/Webhook
Prasyarat (install sekali di tiap laptop)
Python 3.11+ — cek: python --version
Git — cek: git --version
Node.js 20+ — baru dipakai untuk frontend (Fase 8), boleh dipasang nanti
(Opsional) DB Browser for SQLite — untuk melihat isi database secara visual: https://sqlitebrowser.org
Struktur folder (saat ini)
SupplyChainOps/
├── README.md
└── backend/
    ├── venv/                 <- virtual environment (TIDAK di-commit)
    ├── requirements.txt      <- daftar paket Python
    ├── database.py           <- koneksi & setup database
    ├── models.py             <- definisi 5 tabel
    ├── seed.py               <- isi data contoh
    ├── check.py              <- verifikasi data (opsional)
    └── supplychainops.db     <- file database (TIDAK di-commit, dibuat oleh seed.py)
Cara menjalankan (dari nol)
1. Clone repo
bash
git clone <URL_REPO_GITHUB>
cd SupplyChainOps/backend
2. Buat virtual environment
bash
python -m venv venv
3. Aktifkan virtual environment

Windows (PowerShell):

powershell
venv\Scripts\activate

Mac / Linux:

bash
source venv/bin/activate

Berhasil kalau ada tulisan (venv) di depan baris terminal.

Catatan Windows: jika nanti perintah python terasa "salah sasaran" (lihat Troubleshooting), gunakan .\venv\Scripts\python.exe sebagai ganti python.

4. Install paket
bash
pip install -r requirements.txt
5. Isi database dengan data contoh
bash
python seed.py

Output yang diharapkan:

Seed selesai: 2 supplier, 5 produk, 7 baris stok, data penjualan 40 hari.
6. Verifikasi (opsional)
bash
python check.py

Output yang diharapkan: daftar 4 barang di bawah stok minimum (3 di Surabaya, 1 di Jakarta).

Troubleshooting
ModuleNotFoundError: No module named 'sqlalchemy' padahal sudah di-install

Penyebab: perintah python menjalankan Python global, bukan Python di dalam venv. Paket ter-install di venv, tapi dibaca dari Python global.

Cek interpreter yang sedang dipakai:

powershell
python -c "import sys; print(sys.executable)"

Kalau path-nya bukan ...\backend\venv\..., berarti salah sasaran.

Solusi (Windows): panggil Python venv secara eksplisit.

powershell
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe seed.py
.\venv\Scripts\python.exe check.py
venv\Scripts\activate ditolak (execution policy) di PowerShell

Jalankan sekali (sebagai user biasa):

powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned

lalu coba aktifkan lagi.

Catatan penting untuk tim
Jangan commit folder venv/ dan file *.db. Pastikan ada file .gitignore di root dengan isi:
venv/
__pycache__/
*.db
.env
node_modules/

Setiap anggota membuat venv & database-nya sendiri (jalankan seed.py).

Kalau menambah paket baru, perbarui daftar paket lalu commit:
bash
pip freeze > requirements.txt
Jangan commit API key. Nanti (Fase 5) key disimpan di file .env yang sudah di-ignore.
Progress fase
[x] Fase 0 — Setup alat (Python, Git, Node)
[x] Fase 1 — Struktur proyek & repo
[x] Fase 2 — Database (models, seed, verifikasi)
[ ] Fase 3 — Backend FastAPI + endpoint /health
[ ] Fase 4 — Tools (DB query, calculator, notification)
[ ] Fase 5 — Integrasi LLM + tool calling
[ ] Fase 6 — Harness + Agent loop (ReAct)
[ ] Fase 7 — Endpoint /run-task + trace
[ ] Fase 8 — Frontend (Next.js dashboard)
[ ] Fase 9 — Pengujian + Docker
[ ] Fase 10 — Deploy + finalisasi laporan