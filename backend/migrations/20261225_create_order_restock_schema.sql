CREATE TABLE IF NOT EXISTS customer_orders (
    id INTEGER NOT NULL PRIMARY KEY,
    customer_name VARCHAR NOT NULL,
    status VARCHAR NOT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    CONSTRAINT ck_customer_orders_status
        CHECK (status IN ('draft', 'confirmed', 'shipped', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS customer_order_items (
    id INTEGER NOT NULL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES customer_orders(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    sku VARCHAR NOT NULL,
    warehouse VARCHAR NOT NULL,
    qty INTEGER NOT NULL,
    created_at DATETIME NOT NULL,
    CONSTRAINT ck_customer_order_items_qty_positive CHECK (qty > 0)
);

CREATE TABLE IF NOT EXISTS inventory_reservations (
    id INTEGER NOT NULL PRIMARY KEY,
    order_item_id INTEGER NOT NULL REFERENCES customer_order_items(id),
    inventory_id INTEGER NOT NULL REFERENCES inventory(id),
    qty INTEGER NOT NULL,
    status VARCHAR NOT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    CONSTRAINT ck_inventory_reservations_qty_positive CHECK (qty > 0),
    CONSTRAINT ck_inventory_reservations_status
        CHECK (status IN ('active', 'released', 'consumed', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS purchase_orders (
    id INTEGER NOT NULL PRIMARY KEY,
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
    status VARCHAR NOT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    approved_at DATETIME,
    ordered_at DATETIME,
    CONSTRAINT ck_purchase_orders_status
        CHECK (status IN ('draft', 'approved', 'ordered', 'partially_received',
                          'received', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
    id INTEGER NOT NULL PRIMARY KEY,
    purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    sku VARCHAR NOT NULL,
    ordered_qty INTEGER NOT NULL,
    received_qty INTEGER NOT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    CONSTRAINT ck_purchase_order_items_ordered_qty_positive
        CHECK (ordered_qty > 0),
    CONSTRAINT ck_purchase_order_items_received_qty_range
        CHECK (received_qty >= 0 AND received_qty <= ordered_qty)
);

CREATE TABLE IF NOT EXISTS goods_receipts (
    id INTEGER NOT NULL PRIMARY KEY,
    purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
    status VARCHAR NOT NULL,
    received_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL,
    CONSTRAINT ck_goods_receipts_status
        CHECK (status IN ('draft', 'posted', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS goods_receipt_items (
    id INTEGER NOT NULL PRIMARY KEY,
    goods_receipt_id INTEGER NOT NULL REFERENCES goods_receipts(id),
    purchase_order_item_id INTEGER NOT NULL REFERENCES purchase_order_items(id),
    qty INTEGER NOT NULL,
    created_at DATETIME NOT NULL,
    CONSTRAINT ck_goods_receipt_items_qty_positive CHECK (qty > 0)
);

CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER NOT NULL PRIMARY KEY,
    inventory_id INTEGER NOT NULL REFERENCES inventory(id),
    quantity INTEGER NOT NULL,
    movement_type VARCHAR NOT NULL,
    reason TEXT NOT NULL,
    order_item_id INTEGER REFERENCES customer_order_items(id),
    goods_receipt_item_id INTEGER REFERENCES goods_receipt_items(id),
    moved_at DATETIME NOT NULL,
    CONSTRAINT ck_stock_movements_quantity_nonzero CHECK (quantity <> 0),
    CONSTRAINT ck_stock_movements_single_source
        CHECK (order_item_id IS NULL OR goods_receipt_item_id IS NULL)
);

CREATE INDEX IF NOT EXISTS ix_customer_orders_id ON customer_orders (id);
CREATE INDEX IF NOT EXISTS ix_customer_order_items_id ON customer_order_items (id);
CREATE INDEX IF NOT EXISTS ix_customer_order_items_order_id
    ON customer_order_items (order_id);
CREATE INDEX IF NOT EXISTS ix_customer_order_items_product_id
    ON customer_order_items (product_id);
CREATE INDEX IF NOT EXISTS ix_inventory_reservations_id
    ON inventory_reservations (id);
CREATE INDEX IF NOT EXISTS ix_inventory_reservations_order_item_id
    ON inventory_reservations (order_item_id);
CREATE INDEX IF NOT EXISTS ix_inventory_reservations_inventory_id
    ON inventory_reservations (inventory_id);
CREATE INDEX IF NOT EXISTS ix_inventory_reservations_status
    ON inventory_reservations (status);
CREATE INDEX IF NOT EXISTS ix_purchase_orders_id ON purchase_orders (id);
CREATE INDEX IF NOT EXISTS ix_purchase_orders_supplier_id
    ON purchase_orders (supplier_id);
CREATE INDEX IF NOT EXISTS ix_purchase_orders_status ON purchase_orders (status);
CREATE INDEX IF NOT EXISTS ix_purchase_order_items_id
    ON purchase_order_items (id);
CREATE INDEX IF NOT EXISTS ix_purchase_order_items_purchase_order_id
    ON purchase_order_items (purchase_order_id);
CREATE INDEX IF NOT EXISTS ix_purchase_order_items_product_id
    ON purchase_order_items (product_id);
CREATE INDEX IF NOT EXISTS ix_goods_receipts_id ON goods_receipts (id);
CREATE INDEX IF NOT EXISTS ix_goods_receipts_purchase_order_id
    ON goods_receipts (purchase_order_id);
CREATE INDEX IF NOT EXISTS ix_goods_receipt_items_id ON goods_receipt_items (id);
CREATE INDEX IF NOT EXISTS ix_goods_receipt_items_goods_receipt_id
    ON goods_receipt_items (goods_receipt_id);
CREATE INDEX IF NOT EXISTS ix_goods_receipt_items_purchase_order_item_id
    ON goods_receipt_items (purchase_order_item_id);
CREATE INDEX IF NOT EXISTS ix_stock_movements_id ON stock_movements (id);
CREATE INDEX IF NOT EXISTS ix_stock_movements_inventory_id
    ON stock_movements (inventory_id);
CREATE INDEX IF NOT EXISTS ix_stock_movements_order_item_id
    ON stock_movements (order_item_id);
CREATE INDEX IF NOT EXISTS ix_stock_movements_goods_receipt_item_id
    ON stock_movements (goods_receipt_item_id);
