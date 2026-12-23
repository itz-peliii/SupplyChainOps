from sqlalchemy import (CheckConstraint, Column, Integer, String, Float, Date,
                        DateTime, Text, ForeignKey)
from sqlalchemy.orm import relationship
from datetime import datetime
from database import Base


class Supplier(Base):
    __tablename__ = "suppliers"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    lead_time_days = Column(Integer, nullable=False, default=7)  # lama kirim
    contact = Column(String)
    products = relationship("Product", back_populates="supplier")


class Product(Base):
    __tablename__ = "products"
    id = Column(Integer, primary_key=True, index=True)
    sku = Column(String, unique=True, nullable=False)   # kode unik barang
    name = Column(String, nullable=False)
    price = Column(Float, nullable=False, default=0)
    supplier_id = Column(Integer, ForeignKey("suppliers.id"))

    supplier = relationship("Supplier", back_populates="products")
    inventory = relationship("Inventory", back_populates="product")
    sales = relationship("Sale", back_populates="product")


class Inventory(Base):
    __tablename__ = "inventory"
    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    warehouse = Column(String, nullable=False)           # nama gudang
    current_stock = Column(Integer, nullable=False, default=0)
    min_stock = Column(Integer, nullable=False, default=0)  # batas minimum

    product = relationship("Product", back_populates="inventory")


class Sale(Base):
    __tablename__ = "sales"
    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    warehouse = Column(String, nullable=False)
    qty = Column(Integer, nullable=False)                # jumlah terjual
    sold_at = Column(Date, nullable=False)               # tanggal jual

    product = relationship("Product", back_populates="sales")


class ExecutionLog(Base):
    __tablename__ = "execution_logs"
    id = Column(Integer, primary_key=True, index=True)
    run_id = Column(String, index=True)
    task = Column(Text)              # perintah asli pengguna
    step_no = Column(Integer)        # langkah ke berapa
    tool_name = Column(String)       # tool apa yang dipanggil
    input_json = Column(Text)        # argumen tool (disimpan sbg teks JSON)
    output_json = Column(Text)       # hasil tool
    status = Column(String, nullable=False, default="ok")
    created_at = Column(DateTime, default=datetime.utcnow)


class AgentRun(Base):
    __tablename__ = "agent_runs"
    run_id = Column(String, primary_key=True)
    task = Column(Text, nullable=False)
    status = Column(String, nullable=False, index=True)
    trace_json = Column(Text, nullable=False)
    pending_action_json = Column(Text)
    result_json = Column(Text)
    expires_at = Column(DateTime, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class CustomerOrder(Base):
    __tablename__ = "customer_orders"
    __table_args__ = (
        CheckConstraint(
            "status IN ('draft', 'confirmed', 'shipped', 'cancelled')",
            name="ck_customer_orders_status",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    customer_name = Column(String, nullable=False)
    status = Column(String, nullable=False, default="draft")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    items = relationship("CustomerOrderItem", back_populates="order")


class CustomerOrderItem(Base):
    __tablename__ = "customer_order_items"
    __table_args__ = (
        CheckConstraint("qty > 0", name="ck_customer_order_items_qty_positive"),
    )

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(
        Integer, ForeignKey("customer_orders.id"), nullable=False, index=True
    )
    product_id = Column(
        Integer, ForeignKey("products.id"), nullable=False, index=True
    )
    sku = Column(String, nullable=False)
    warehouse = Column(String, nullable=False)
    qty = Column(Integer, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    order = relationship("CustomerOrder", back_populates="items")
    product = relationship("Product")


class InventoryReservation(Base):
    __tablename__ = "inventory_reservations"
    __table_args__ = (
        CheckConstraint("qty > 0", name="ck_inventory_reservations_qty_positive"),
        CheckConstraint(
            "status IN ('active', 'released', 'consumed', 'cancelled')",
            name="ck_inventory_reservations_status",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    order_item_id = Column(
        Integer, ForeignKey("customer_order_items.id"), nullable=False, index=True
    )
    inventory_id = Column(
        Integer, ForeignKey("inventory.id"), nullable=False, index=True
    )
    qty = Column(Integer, nullable=False)
    status = Column(String, nullable=False, default="active", index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    order_item = relationship("CustomerOrderItem")
    inventory = relationship("Inventory")


class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"
    __table_args__ = (
        CheckConstraint(
            "status IN ('draft', 'approved', 'ordered', 'partially_received', "
            "'received', 'cancelled')",
            name="ck_purchase_orders_status",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    supplier_id = Column(
        Integer, ForeignKey("suppliers.id"), nullable=False, index=True
    )
    status = Column(String, nullable=False, default="draft", index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
    approved_at = Column(DateTime)
    ordered_at = Column(DateTime)

    supplier = relationship("Supplier")
    items = relationship("PurchaseOrderItem", back_populates="purchase_order")
    receipts = relationship("GoodsReceipt", back_populates="purchase_order")


class PurchaseOrderItem(Base):
    __tablename__ = "purchase_order_items"
    __table_args__ = (
        CheckConstraint(
            "ordered_qty > 0",
            name="ck_purchase_order_items_ordered_qty_positive",
        ),
        CheckConstraint(
            "received_qty >= 0 AND received_qty <= ordered_qty",
            name="ck_purchase_order_items_received_qty_range",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    purchase_order_id = Column(
        Integer, ForeignKey("purchase_orders.id"), nullable=False, index=True
    )
    product_id = Column(
        Integer, ForeignKey("products.id"), nullable=False, index=True
    )
    sku = Column(String, nullable=False)
    ordered_qty = Column(Integer, nullable=False)
    received_qty = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    purchase_order = relationship("PurchaseOrder", back_populates="items")
    product = relationship("Product")


class GoodsReceipt(Base):
    __tablename__ = "goods_receipts"
    __table_args__ = (
        CheckConstraint(
            "status IN ('draft', 'posted', 'cancelled')",
            name="ck_goods_receipts_status",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    purchase_order_id = Column(
        Integer, ForeignKey("purchase_orders.id"), nullable=False, index=True
    )
    status = Column(String, nullable=False, default="draft")
    received_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    purchase_order = relationship("PurchaseOrder", back_populates="receipts")
    items = relationship("GoodsReceiptItem", back_populates="goods_receipt")


class GoodsReceiptItem(Base):
    __tablename__ = "goods_receipt_items"
    __table_args__ = (
        CheckConstraint("qty > 0", name="ck_goods_receipt_items_qty_positive"),
    )

    id = Column(Integer, primary_key=True, index=True)
    goods_receipt_id = Column(
        Integer, ForeignKey("goods_receipts.id"), nullable=False, index=True
    )
    purchase_order_item_id = Column(
        Integer, ForeignKey("purchase_order_items.id"), nullable=False, index=True
    )
    qty = Column(Integer, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    goods_receipt = relationship("GoodsReceipt", back_populates="items")
    purchase_order_item = relationship("PurchaseOrderItem")


class StockMovement(Base):
    __tablename__ = "stock_movements"
    __table_args__ = (
        CheckConstraint("quantity <> 0", name="ck_stock_movements_quantity_nonzero"),
        CheckConstraint(
            "order_item_id IS NULL OR goods_receipt_item_id IS NULL",
            name="ck_stock_movements_single_source",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    inventory_id = Column(
        Integer, ForeignKey("inventory.id"), nullable=False, index=True
    )
    quantity = Column(Integer, nullable=False)
    movement_type = Column(String, nullable=False)
    reason = Column(Text, nullable=False)
    order_item_id = Column(
        Integer, ForeignKey("customer_order_items.id"), index=True
    )
    goods_receipt_item_id = Column(
        Integer, ForeignKey("goods_receipt_items.id"), index=True
    )
    moved_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    inventory = relationship("Inventory")
    order_item = relationship("CustomerOrderItem")
    goods_receipt_item = relationship("GoodsReceiptItem")