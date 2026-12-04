"""HTTP API integration tests."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import make_stock, set_prices


@pytest.fixture
def client():
    return TestClient(app)


def register(client, email="u@test.dev", password="password123"):
    r = client.post("/api/auth/register", json={"email": email, "password": password, "display_name": "U"})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_auth_flow(client):
    register(client)
    assert client.post("/api/auth/register", json={"email": "u@test.dev", "password": "password123", "display_name": "U"}).status_code == 409
    assert client.post("/api/auth/login", json={"email": "u@test.dev", "password": "wrong-pass"}).status_code == 401
    r = client.post("/api/auth/login", json={"email": "U@test.dev", "password": "password123"})
    assert r.status_code == 200
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert client.get("/api/auth/me", headers=h).json()["email"] == "u@test.dev"
    assert client.get("/api/portfolio").status_code == 401
    assert client.post("/api/auth/register", json={"email": "bad", "password": "x", "display_name": ""}).status_code == 422


def test_trade_flow_and_pagination(client, db):
    h = register(client)
    s = make_stock(db, "INFY")
    set_prices(db, s, [(date(2026, 11, 26), "100"), (date(2026, 11, 27), "110")])

    r = client.get("/api/stocks", params={"q": "inf", "market": "IN"}, headers=h).json()
    assert r["total"] == 1 and r["items"][0]["quote"]["latest_close"] == "110.0000"

    r = client.post("/api/portfolio/orders/buy", json={"stock_id": s.id, "amount_points": "1100"}, headers=h)
    assert r.status_code == 201, r.text
    assert r.json()["transaction"]["quantity"] == "10.00000000"
    assert r.json()["transaction"]["data_date"] == "2026-11-27"

    assert client.post("/api/portfolio/orders/buy", json={"stock_id": s.id}, headers=h).status_code == 422
    assert client.post("/api/portfolio/orders/buy", json={"stock_id": s.id, "amount_points": "-5"}, headers=h).status_code == 422
    r = client.post("/api/portfolio/orders/sell", json={"stock_id": s.id, "quantity": "11"}, headers=h)
    assert r.status_code == 422 and "own" in r.json()["detail"]

    for _ in range(3):
        client.post("/api/portfolio/orders/sell", json={"stock_id": s.id, "quantity": "1"}, headers=h)
    page = client.get("/api/portfolio/transactions", params={"page_size": 2}, headers=h).json()
    assert page["total"] == 4 and page["pages"] == 2 and len(page["items"]) == 2

    p = client.get("/api/portfolio", headers=h).json()
    assert p["holdings"][0]["quantity"] == "7.00000000"
    dash = client.get("/api/dashboard", headers=h).json()
    assert dash["portfolio"]["total_value_points"] == "100000.0000"

    r = client.post("/api/portfolio/reset", json={"confirm": True}, headers=h)
    assert r.status_code == 200 and r.json()["available_points"] == "100000.0000"
    assert client.get("/api/portfolio/transactions", headers=h).json()["total"] == 0
    assert len(client.get("/api/portfolio/archived", headers=h).json()) == 1


def test_stock_detail_and_history(client, db):
    h = register(client)
    s = make_stock(db, "M&M")
    set_prices(db, s, [(date(2026, 11, 26), "100"), (date(2026, 11, 27), "110")])
    r = client.get("/api/stocks/NSE/M%26M", headers=h)
    assert r.status_code == 200 and r.json()["quote"]["change_percent"] == "10.0000"
    hist = client.get("/api/stocks/NSE/M%26M/history", params={"range": "1M"}, headers=h).json()
    assert [p["close"] for p in hist["points"]] == ["100.0000", "110.0000"]
    assert client.get("/api/stocks/NSE/NOPE", headers=h).status_code == 404


def test_admin_endpoints_require_admin(client, db):
    h = register(client)
    assert client.post("/api/admin/ingest", json={"market": "ALL"}, headers=h).status_code == 403
    admin = register(client, "admin@test.dev")
    make_stock(db, "TCS")
    r = client.post("/api/admin/ingest", json={"market": "IN", "backfill_days": 10}, headers=admin)
    assert r.status_code == 202
    runs = client.get("/api/admin/ingestion-runs", headers=admin).json()
    assert runs[0]["status"] == "success"  # TestClient runs background tasks before returning
    assert client.get("/api/market/status", headers=admin).json()["markets"][0]["stocks_with_data"] == 1
    r = client.post("/api/admin/stocks", json={"symbol": "IBM", "exchange": "NYSE", "company_name": "IBM"}, headers=admin)
    assert r.status_code == 201 and r.json()["currency"] == "USD"
    assert client.post("/api/admin/stocks", json={"symbol": "IBM", "exchange": "NYSE", "company_name": "IBM"}, headers=admin).status_code == 409
