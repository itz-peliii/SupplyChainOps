import json

from tool_registry import format_tools_doc


SYSTEM_PROMPT = """Kamu adalah SupplyChainOps Agent, asisten operasional gudang.
Selesaikan perintah pengguna dengan memanggil tools SATU PER SATU.

{tools_doc}

ATURAN WAJIB:
- Jawab HANYA dengan satu objek JSON, tanpa teks lain di luar JSON.
- Untuk memanggil tool:
  {{"action": "<nama_tool>", "action_input": {{...}}}}
- Jika tugas sudah selesai:
  {{"action": "final", "action_input": {{"answer": "ringkasan untuk pengguna", "purchase_order": <draf PO atau null>}}}}
- JANGAN mengarang angka; gunakan hasil perhitungan deterministik untuk menentukan jumlah pemesanan.
- Saat menghitung restock, gunakan `available_stock` dari hasil `query_inventory` sebagai stok saat ini.
- Gunakan tool yang relevan sesuai kebutuhan dan hasil langkah sebelumnya.
- Nama argumen harus sama persis dengan dokumentasi tool.
- Tool yang mengubah data akan berhenti untuk approval; jangan mengklaim draft tersimpan sebelum approval berhasil.
"""


def get_next_decision(
    task: str,
    history: list[dict],
    correction_error: str | None = None,
    run_id: str | None = None,
):
    """Susun prompt untuk langkah berikutnya lalu minta satu keputusan LLM."""
    history_text = (
        json.dumps(history, ensure_ascii=False) if history else "(belum ada)"
    )
    prompt = (
        SYSTEM_PROMPT.format(tools_doc=format_tools_doc())
        + f"\n\nPERINTAH PENGGUNA:\n{task}\n"
        + f"\nLANGKAH SEBELUMNYA:\n{history_text}\n"
    )
    if correction_error:
        prompt += (
            "\nKeputusan sebelumnya tidak valid. Koreksi sesuai schema berikut: "
            f"{correction_error}\n"
        )
    prompt += "\nApa JSON tindakan berikutnya?"

    from llm import ask_json

    return ask_json(prompt, run_id=run_id)
