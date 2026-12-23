import json
from json import JSONDecodeError

from pydantic import ValidationError

from llm import ask_json
from database import SessionLocal
import models
import tools
from schemas import AgentDecision, FinalActionInput, TOOL_INPUT_MODELS

# --- TOOL REGISTRY: nama action -> fungsi Python ---
TOOL_REGISTRY = {
    "query_inventory": tools.query_inventory,
    "get_sales_average": tools.get_sales_average,
    "calculate_restock": tools.calculate_restock,
    "create_purchase_order": tools.create_purchase_order,
    "update_stock": tools.update_stock,
}

TOOLS_DOC = """Tools yang tersedia:
1. query_inventory(warehouse: str, low_stock_only: bool=true)
   -> daftar stok di gudang; jika low_stock_only true, hanya yang di bawah minimum.
2. get_sales_average(sku: str, warehouse: str, days: int=30)
   -> rata-rata penjualan harian suatu barang.
3. calculate_restock(avg_daily_sales: number, lead_time_days: int, current_stock: int, safety_factor: number=1.5)
   -> {safety_stock, reorder_point, qty_to_order}.
4. create_purchase_order(supplier_name: str, items: list of {sku, name, qty})
   -> draf Purchase Order.
5. update_stock(sku: str, warehouse: str, new_stock: int)
   -> ubah jumlah stok suatu barang di satu gudang.
"""

SYSTEM_PROMPT = """Kamu adalah SupplyChainOps Agent, asisten operasional gudang.
Selesaikan perintah pengguna dengan memanggil tools SATU PER SATU.

{tools_doc}

ATURAN WAJIB:
- Jawab HANYA dengan satu objek JSON, tanpa teks lain di luar JSON.
- Untuk memanggil tool:
  {{"thought": "alasan singkat", "action": "<nama_tool>", "action_input": {{...}}}}
- Jika tugas sudah selesai:
  {{"thought": "alasan singkat", "action": "final", "action_input": {{"answer": "ringkasan untuk pengguna", "purchase_order": <draf PO atau null>}}}}
- JANGAN mengarang angka. Selalu pakai calculate_restock untuk menghitung jumlah pesan.
- Urutan yang disarankan: query_inventory -> get_sales_average -> calculate_restock -> create_purchase_order.
- Nama argumen harus sama persis dengan dokumentasi tool.
"""


def run_agent(task: str, max_iter: int = 15):
    trace = []
    purchase_orders = []          # kumpulkan semua PO yang berhasil dibuat
    scratchpad = ""

    for step in range(1, max_iter + 1):
        prompt = (
            SYSTEM_PROMPT.format(tools_doc=TOOLS_DOC)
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
                input_model = (
                    FinalActionInput
                    if decision.action == "final"
                    else TOOL_INPUT_MODELS[decision.action]
                )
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
        if action not in TOOL_REGISTRY:
            observation = {"error": f"Tool '{action}' tidak dikenal."}
        else:
            try:
                observation = TOOL_REGISTRY[action](**action_input)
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