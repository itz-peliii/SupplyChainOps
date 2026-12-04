from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base

# Lokasi file database (akan dibuat otomatis bernama supplychainops.db)
DATABASE_URL = "sqlite:///./supplychainops.db"

# "engine" = mesin yang menghubungkan Python ke file SQLite
engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})

# "session" = satu sesi percakapan dengan database (untuk baca/tulis)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# "Base" = kelas induk; semua tabel kita nanti mewarisi dari sini
Base = declarative_base()

# Dipakai FastAPI: beri satu session per request, lalu tutup otomatis
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()