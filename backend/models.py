from sqlalchemy import (Column, Integer, String, Float, Date,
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