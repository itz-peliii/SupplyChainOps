import os
import json
import time
from dotenv import load_dotenv
from google import genai
from google.genai import types, errors as genai_errors

load_dotenv()

API_KEY = os.getenv("GEMINI_API_KEY")
if not API_KEY:
    raise RuntimeError("GEMINI_API_KEY belum diset di file .env")

client = genai.Client(api_key=API_KEY)
MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

TRANSIENT_CODES = (429, 500, 503)   # error sementara: rate limit / server sibuk


def _generate(**kwargs):
    """Panggil Gemini dengan retry otomatis untuk error sementara."""
    delays = [2, 5, 10, 20]   # detik, makin lama (exponential backoff)
    attempt = 0
    while True:
        try:
            return client.models.generate_content(**kwargs)
        except genai_errors.APIError as e:
            code = getattr(e, "code", None)
            if code in TRANSIENT_CODES and attempt < len(delays):
                wait = delays[attempt]
                attempt += 1
                print(f"[LLM] Model sibuk/limit ({code}). Coba lagi dalam {wait}s "
                      f"(percobaan {attempt}/{len(delays)})...")
                time.sleep(wait)
                continue
            raise


def ask(prompt: str) -> str:
    response = _generate(model=MODEL, contents=prompt)
    return response.text


def ask_json(prompt: str) -> dict:
    response = _generate(
        model=MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    text = response.text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        text = text[text.find("{"):]
    return json.loads(text)