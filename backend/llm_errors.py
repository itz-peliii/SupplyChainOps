class LLMError(RuntimeError):
    error_type = "llm_error"

    def __init__(
        self,
        message: str,
        *,
        code: int | str | None = None,
        attempts: int = 1,
        waited_seconds: int = 0,
    ):
        super().__init__(message)
        self.code = code
        self.attempts = attempts
        self.waited_seconds = waited_seconds


class TransientLLMError(LLMError):
    error_type = "transient_llm_error"


class PermanentLLMError(LLMError):
    error_type = "llm_error"


class LLMConfigurationError(PermanentLLMError):
    error_type = "llm_configuration_error"
