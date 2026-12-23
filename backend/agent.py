import json
from json import JSONDecodeError

from pydantic import ValidationError

from llm import ask_json
from database import SessionLocal
import models
from schemas import AgentDecision, FinalActionInput
from tool_registry import TOOLS_BY_NAME, format_tools_doc

SYSTEM_PROMPT = """Kamu adalah SupplyChainOps Agent, asisten operasional gudang.
Selesaikan perintah pengguna dengan memanggil tools SATU PER SATU.

{tools_doc}

ATURAN WAJIB:
- Jawab HANYA dengan satu objek JSON, tanpa teks lain di luar JSON.
- Untuk memanggil tool:
  {{"thought": "alasan singkat", "action": "<nama_tool>", "action_input": {{...}}}}
- Jika tugas sudah selesai:
  {{"thought": "alasan singkat", "action": "final", "action_input": {{"answer": "ringkasan untuk pengguna", "purchase_order": <draf PO atau null>}}}}
- JANGAN mengarang angka; gunakan hasil perhitungan deterministik untuk menentukan jumlah pemesanan.
- Gunakan tool yang relevan sesuai kebutuhan dan hasil langkah sebelumnya.
- Nama argumen harus sama persis dengan dokumentasi tool.
"""


def run_agent(task: str, max_iter: int = 15):
    trace = []
    purchase_orders = []          # kumpulkan semua PO yang berhasil dibuat
    scratchpad = ""

    for step in range(1, max_iter + 1):
        prompt = (
            SYSTEM_PROMPT.format(tools_doc=format_tools_doc())
            + f"\n\nPERINTAH PENGGUNA:\n{task}\n"
            + f"\nLANGKAH SEBELUMNYA:\n{scratchpad or '(belum ada)'}\n"
            + "\nApa JSON tindakan berikutnya?"
        )

        decision_prompt = prompt
        decision = None
        action_input = None
        last_error = ""
        for attempt in range(2):
            raw_decision = None
            try:
                raw_decision = ask_json(decision_prompt)
                decision = AgentDecision.model_validate(raw_decision)
                if decision.action == "final":
                    input_model = FinalActionInput
                else:
                    tool_definition = TOOLS_BY_NAME.get(decision.action)
                    if tool_definition is None:
                        raise ValueError(
                            f"Aksi tool '{decision.action}' tidak dikenal."
                        )
                    input_model = tool_definition.input_model
                action_input = input_model.model_validate(
                    decision.action_input
                ).model_dump()
                break
            except ValidationError as exc:
                last_error = "; ".join(
                    f"{'.'.join(str(part) for part in error['loc'])}: "
                    f"{error['msg']}"
                    for error in exc.errors()
                )
            except JSONDecodeError as exc:
                last_error = f"Respons LLM bukan JSON valid: {exc.msg}"
            except ValueError as exc:
                last_error = str(exc)

            error_output = {"error": last_error}
            trace.append({
                "step": step,
                "action": "invalid_decision",
                "observation": error_output,
            })
            _log(task, step, "invalid_decision", raw_decision, error_output)

            if attempt == 0:
                decision_prompt = (
                    prompt
                    + "\n\nKoreksi keputusan sebelumnya. "
                    + "Kirim JSON yang valid sesuai format dan schema. "
                    + f"Kesalahan validasi: {last_error}"
                )
            else:
                return {
                    "status": "failed",
                    "error": (
                        "Keputusan agent tidak valid setelah 2 percobaan: "
                        f"{last_error}"
                    ),
                    "answer": "Tugas dihentikan karena keputusan agent tidak valid.",
                    "purchase_orders": purchase_orders,
                    "trace": trace,
                }

        thought = decision.thought
        action = decision.action

        # --- selesai ---
        if action == "final":
            trace.append({"step": step, "thought": thought, "action": "final",
                          "output": action_input})
            _log(task, step, "final", action_input, action_input)
            return {
                "answer": action_input.get("answer", ""),
                "purchase_orders": purchase_orders,
                "trace": trace,
            }

        # --- panggil tool ---
        tool_definition = TOOLS_BY_NAME[action]
        try:
            observation = tool_definition.handler(**action_input)
        except Exception as e:
            observation = {"error": str(e)}

        # kumpulkan PO yang berhasil
        if (action == "create_purchase_order"
                and isinstance(observation, dict) and "error" not in observation):
            purchase_orders.append(observation)

        trace.append({"step": step, "thought": thought, "action": action,
                      "action_input": action_input, "observation": observation})
        _log(task, step, action, action_input, observation)

        scratchpad += (f"\nLangkah {step}: action={action}, "
                       f"input={json.dumps(action_input, ensure_ascii=False)}, "
                       f"hasil={json.dumps(observation, ensure_ascii=False)}")

    # guardrail: tetap kembalikan PO yang sempat dibuat
    return {"answer": "Batas iterasi tercapai sebelum tugas selesai.",
            "purchase_orders": purchase_orders, "trace": trace}


def _log(task, step_no, tool_name, input_data, output_data):
    """Simpan tiap langkah ke tabel execution_logs."""
    db = SessionLocal()
    try:
        db.add(models.ExecutionLog(
            task=task, step_no=step_no, tool_name=tool_name,
            input_json=json.dumps(input_data, ensure_ascii=False),
            output_json=json.dumps(output_data, ensure_ascii=False),
        ))
        db.commit()
    finally:
        db.close()