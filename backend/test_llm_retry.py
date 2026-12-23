import importlib
import sys
from types import ModuleType, SimpleNamespace

import pytest

from llm_errors import PermanentLLMError, TransientLLMError


class FakeAPIError(Exception):
    def __init__(self, code):
        super().__init__(f"API error {code}")
        self.code = code


@pytest.fixture
def llm_module(monkeypatch):
    dotenv_module = ModuleType("dotenv")
    dotenv_module.load_dotenv = lambda: None

    google_module = ModuleType("google")
    google_module.__path__ = []
    genai_module = ModuleType("google.genai")
    genai_module.Client = lambda **kwargs: SimpleNamespace(models=None)
    genai_module.types = SimpleNamespace(GenerateContentConfig=lambda **kwargs: kwargs)
    genai_module.errors = SimpleNamespace(APIError=FakeAPIError)
    google_module.genai = genai_module

    monkeypatch.setitem(sys.modules, "dotenv", dotenv_module)
    monkeypatch.setitem(sys.modules, "google", google_module)
    monkeypatch.setitem(sys.modules, "google.genai", genai_module)
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")

    previous_llm = sys.modules.pop("llm", None)
    module = importlib.import_module("llm")
    yield module
    sys.modules.pop("llm", None)
    if previous_llm is not None:
        sys.modules["llm"] = previous_llm


def test_transient_llm_retry_attempts_and_wait_are_bounded(
    llm_module, monkeypatch, caplog
):
    calls = []
    waits = []

    def fail(**kwargs):
        calls.append(kwargs)
        raise FakeAPIError(503)

    llm_module.client.models = SimpleNamespace(generate_content=fail)
    monkeypatch.setattr(llm_module.time, "sleep", waits.append)

    with pytest.raises(TransientLLMError) as error:
        llm_module._generate(run_id="run-retry", model="test")

    assert len(calls) == llm_module.MAX_ATTEMPTS == 4
    assert waits == [1, 2, 4]
    assert sum(waits) == llm_module.MAX_RETRY_WAIT_SECONDS == 7
    assert error.value.attempts == 4
    assert error.value.waited_seconds == 7
    assert len(caplog.records) == 3
    assert all(record.run_id == "run-retry" for record in caplog.records)


def test_permanent_llm_error_is_not_retried(llm_module, monkeypatch):
    calls = []
    waits = []

    def fail(**kwargs):
        calls.append(kwargs)
        raise FakeAPIError(400)

    llm_module.client.models = SimpleNamespace(generate_content=fail)
    monkeypatch.setattr(llm_module.time, "sleep", waits.append)

    with pytest.raises(PermanentLLMError):
        llm_module._generate(model="test")

    assert len(calls) == 1
    assert waits == []
