from llm import ask

print("Mengirim pertanyaan ke Gemini...")
jawaban = ask("Jawab singkat dalam 1 kalimat: apa itu safety stock dalam manajemen inventaris?")
print("\nJawaban LLM:")
print(jawaban)