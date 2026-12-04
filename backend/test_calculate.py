from tools import calculate_restock


def test_perhitungan_normal():
    # avg 11.3/hari, lead 5 hari, stok 40 -> hasil yang sudah kita verifikasi manual
    hasil = calculate_restock(11.3, 5, 40)
    assert hasil == {"safety_stock": 17, "reorder_point": 74, "qty_to_order": 34}


def test_stok_sudah_cukup():
    # stok jauh di atas kebutuhan -> tidak perlu pesan
    hasil = calculate_restock(10, 5, 1000)
    assert hasil["qty_to_order"] == 0


def test_tanpa_penjualan():
    # tidak ada penjualan & stok 0 -> tidak ada yang dipesan
    hasil = calculate_restock(0, 5, 0)
    assert hasil["qty_to_order"] == 0


def test_barang_beras():
    # avg 12.73, lead 10, stok 10 -> cocokkan dgn hasil agent (136)
    hasil = calculate_restock(12.73, 10, 10)
    assert hasil["qty_to_order"] == 136