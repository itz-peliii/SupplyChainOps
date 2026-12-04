import os
from dotenv import load_dotenv
from google import genai

load_dotenv()  # baca file .env

# Ambil key dari .env (tidak ditulis langsung di kode)
API_KEY = os.getenv("GEMINI_API_KEY")
if not API_KEY:
    raise RuntimeError("GEMINI_API_KEY belum diset di file .env")

client = genai.Client(api_key=API_KEY)
MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

def ask(prompt: str) -> str:
    """Kirim satu prompt ke Gemini, kembalikan teks jawabannya."""
    response = client.models.generate_content(model=MODEL, contents=prompt)
    return response.text