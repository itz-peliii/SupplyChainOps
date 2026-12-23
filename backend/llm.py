import os
import json
import logging
import time
from dotenv import load_dotenv
from google import genai
from google.genai import types, errors as genai_errors
from llm_errors import (
    LLMConfigurationError,
    PermanentLLMError,
    TransientLLMError,
)

load_dotenv()

API_KEY = os.getenv("GEMINI_API_KEY")
client = genai.Client(api_key=API_KEY) if API_KEY else None
MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

TRANSIENT_CODES = (429, 500, 503)   # error sementara: rate limit / server sibuk
RETRY_DELAYS = (1, 2, 4)
MAX_ATTEMPTS = len(RETRY_DELAYS) + 1
MAX_RETRY_WAIT_SECONDS = sum(RETRY_DELAYS)
logger = logging.getLogger(__name__)


def _generate(run_id: str | None = None, **kwargs):
    """Retry error sementara maksimal 3 kali dengan total tunggu maksimal 7 detik."""
    if not API_KEY or client is None:
        raise LLMConfigurationError("GEMINI_API_KEY belum diset di file .env")

    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            return client.models.generate_content(**kwargs)
        except genai_errors.APIError as e:
            code = getattr(e, "code", None)
            if code not in TRANSIENT_CODES:
                raise PermanentLLMError(
                    f"LLM gagal dengan error permanen (kode {code}).",
                    code=code,
                    attempts=attempt,
                    waited_seconds=sum(RETRY_DELAYS[:attempt - 1]),
                ) from e
            if attempt == MAX_ATTEMPTS:
                raise TransientLLMError(
                    f"LLM tetap gagal setelah {attempt} percobaan "
                    f"(kode {code}).",
                    code=code,
                    attempts=attempt,
                    waited_seconds=MAX_RETRY_WAIT_SECONDS,
                ) from e

            wait = RETRY_DELAYS[attempt - 1]
            logger.warning(
                "Transient LLM error; retrying",
                extra={
                    "error_code": code,
                    "attempt": attempt,
                    "max_attempts": MAX_ATTEMPTS,
                    "wait_seconds": wait,
                    "run_id": run_id,
                },
            )
            time.sleep(wait)


def ask(prompt: str) -> str:
    response = _generate(model=MODEL, contents=prompt)
    return response.text


def ask_json(prompt: str, run_id: str | None = None) -> dict:
    response = _generate(
        run_id=run_id,
        model=MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    text = response.text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        text = text[text.find("{"):]
    return json.loads(text)