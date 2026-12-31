"""Shopify and Etsy beside WooCommerce (services/stores.py): pushing products, one shared stock pool, orders in,
shipping out, webhooks and the Etsy sign-in. The stores themselves are fakes."""
import base64
import hashlib
import hmac
import json
import secrets as _s
import time

import pytest
from sqlalchemy import create_engine, inspect, text


class FakeShopify:
    def __init__(self):
        self.sets, self.quantities, self.statuses, self.fulfilled, self.notes, self.hooks = [], [], [], [], [], []
        self.orders, self.published, self.may_publish = {}, [], True

    def online_store(self):
        from app.clients.base import ApiError
        if not self.may_publish:
            raise ApiError("shopify", 200, "Access denied for publications field. Required access: `read_publications` access scope.")
        return "gid://shopify/Publication/5"

    def publish(self, gid, publication):
        self.published.append((gid, publication))

    def product_set(self, data, gid=None):
        self.sets.append((data, gid))
        media = [{"id": f.get("id") or f"gid://shopify/MediaImage/{i + 1}"} for i, f in enumerate(data["files"])]
        nodes = [{"id": f"gid://shopify/ProductVariant/{i + 1}", "sku": v["sku"],
                  "inventoryItem": {"id": f"gid://shopify/InventoryItem/{v['sku']}"}} for i, v in enumerate(data["variants"])]
        return {"id": gid or "gid://shopify/Product/77", "handle": "vase", "status": data["status"],
                "onlineStoreUrl": "https://shop.example/products/vase", "media": {"nodes": media},
                "variants": {"nodes": nodes}}

    def find_product_by_sku(self, sku):
        return None

    def product_exists(self, gid):
        return True

    def primary_location(self):
        return "gid://shopify/Location/1"

    def stock_at(self, loc, items):
        pass

    def set_quantities(self, loc, qty, key):
        self.quantities.append(dict(qty))

    def set_status(self, gid, status):
        self.statuses.append(status)
        return {"id": gid, "status": status}

    def get_order(self, gid):
        return self.orders.get(gid)

    def orders_updated_since(self, since, after=None):
        return list(self.orders.values()), None

    def fulfill_order(self, gid, tracking=None, notify=True):
        self.fulfilled.append((gid, tracking))
        return 1

    def add_order_note(self, gid, text_):
        self.notes.append(text_)

    def webhooks(self):
        return self.hooks

    def add_webhook(self, topic, uri):
        self.hooks.append({"topic": topic, "uri": uri})


class FakeEtsy:
    def __init__(self):
        self.listings, self.inventory, self.images, self.updates, self.shipped = {}, {}, [], [], []
        self.receipts_ = {}

    next_id = 555

    def create_draft_listing(self, data):
        lid = FakeEtsy.next_id
        FakeEtsy.next_id += 1
        self.last = str(lid)
        self.listings[self.last] = {"listing_id": lid, "state": "draft", **data}
        return self.listings[self.last]

    def get_listing(self, lid):
        return self.listings.get(str(lid))

    def update_listing(self, lid, data):
        self.updates.append(data)
        self.listings[str(lid)].update(data)
        return self.listings[str(lid)]

    def upload_image(self, lid, path, filename, rank, alt=""):
        self.images.append(filename)
        return {"listing_image_id": 9000 + len(self.images)}

    def delete_image(self, lid, iid):
        pass

    def update_inventory(self, lid, data):
        if not any(o["quantity"] for p in data["products"] for o in p["offerings"]):
            from app.clients.base import ApiError
            raise ApiError("etsy", 400, '{"error": "One offering must have quantity greater than 0"}')
        self.inventory[str(lid)] = data
        return {"products": [{"sku": p["sku"], "product_id": 7000 + i} for i, p in enumerate(data["products"])]}

    def receipt(self, rid):
        return self.receipts_[str(rid)]

    def receipts(self, since, offset=0):
        return list(self.receipts_.values())

    def ship_receipt(self, rid, code=None, carrier=None):
        self.shipped.append((rid, code, carrier))
        return {}


@pytest.fixture
def shops(env, monkeypatch):
    from app.db import session_scope
    from app.services import connections, stores
    fakes = {"shopify": FakeShopify(), "etsy": FakeEtsy()}
    with session_scope() as db:
        connections.save(db, "shopify", {"shop": "vase-shop"}, {"client_id": "cid", "client_secret": "shpss_test"})
        connections.save(db, "etsy", {"taxonomy_id": "1234", "shipping_profile_id": "55", "readiness_state_id": "66"},
                         {"keystring": "ks", "shared_secret": "ss", "webhook_secret": "whsec_" + base64.b64encode(b"etsy-key").decode()})
    monkeypatch.setattr(stores, "_etsy_tokens", lambda team_id=None: {"refresh_token": "r", "access_token": "1.a"})
    monkeypatch.setattr(stores, "client", lambda ch: fakes[ch])
    yield fakes
    from app.models import Connection
    with session_scope() as db:
        for row in db.query(Connection).filter(Connection.kind.in_(("shopify", "etsy"))):
            db.delete(row)
    connections.forget(1)


def _product(env, colors=("Red", "Blue"), live=False):
    from PIL import Image as PImage
    from app.db import session_scope
    from app.models import Image, Model, Product, Variant
    tag = _s.token_hex(3)
    rel = f"originals/st-{tag}.png"
    p = env / "data" / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    PImage.new("RGB", (40, 30), (10, 200, 10)).save(p)
    sha = hashlib.sha256(p.read_bytes()).hexdigest()
    with session_scope() as db:
        m = Model(code=f"ST-{tag}", name=f"Vase {tag}", slug=f"vase-{tag}", license_ok=True, tags=["vase", "home & decor"])
        db.add(m)
        db.flush()
        db.add(Image(model_id=m.id, sha256=sha, filename="a.png", role="hero", store_rel=rel))
        pr = Product(model_id=m.id, sku=f"ST-{tag}", title=f"Spiral vase: {tag} & more & more", price=20.0, live=live,
                     description="A vase.\n\nPrinted in PLA.", color_mode="options" if colors else "single", weight_g=120)
        db.add(pr)
        db.flush()
        for i, c in enumerate(colors):
            db.add(Variant(product_id=pr.id, sku=f"ST-{tag}-{c[:3].upper()}", color_name=c, sort=i))
        return pr.id


def test_push_to_shopify_and_etsy(env, shops):
    from app.db import session_scope
    from app.models import Product, StoreListing
    from app.services import stores
    pid = _product(env)
    with session_scope() as db:
        out = stores.push_product(db, pid, "shopify")
        assert out["ext_id"] == "gid://shopify/Product/77" and out["status"] == "draft"
        data, gid = shops["shopify"].sets[-1]
        assert data["status"] == "DRAFT" and [v["optionValues"][0]["name"] for v in data["variants"]] == ["Red", "Blue"]
        assert data["variants"][0]["inventoryItem"]["tracked"] is True
        assert data["files"][0]["originalSource"].startswith("http://test/public/img/")
        # no bill of materials yet: each color shows the stock cap, pushed to the location
        assert list(shops["shopify"].quantities[-1].values()) == [10, 10]

        out = stores.push_product(db, pid, "etsy")
        lst = shops["etsy"].listings[shops["etsy"].last]
        assert lst["taxonomy_id"] == 1234 and lst["who_made"] == "i_did" and lst["when_made"] == "made_to_order"
        assert lst["title"].count("&") == 1 and ":" in lst["title"]          # Etsy allows & and : once
        assert lst["description"].startswith("A vase.") and "<" not in lst["description"]
        inv = shops["etsy"].inventory[shops["etsy"].last]
        assert [p["property_values"][0]["values"] for p in inv["products"]] == [["Red"], ["Blue"]]
        assert inv["quantity_on_property"] == [stores.ETSY_COLOR] and inv["products"][0]["offerings"][0]["quantity"] == 10
        assert len(shops["etsy"].images) == 1 and out["status"] == "draft"
        p = db.get(Product, pid)
        rows = {r.channel: r for r in db.query(StoreListing).filter_by(product_id=pid)}
        assert rows["etsy"].refs["variants"] and rows["shopify"].refs["items"]
        # pushing again reuses the uploaded picture
        stores.push_product(db, pid, "etsy")
        assert len(shops["etsy"].images) == 1
        assert p.id == pid


def test_going_live_and_hiding_on_each_store(env, shops):
    from app.db import session_scope
    from app.models import Product
    from app.services import stores
    pid = _product(env, colors=())
    with session_scope() as db:
        stores.push_product(db, pid, "shopify")
        stores.push_product(db, pid, "etsy")
        assert stores.set_live(db, pid, "etsy", True)["status"] == "active"
        assert stores.set_live(db, pid, "shopify", True)["status"] == "active"
        assert db.get(Product, pid).live and shops["shopify"].statuses[-1] == "ACTIVE"
        # off Etsy only: inactive there, still live elsewhere
        stores.set_live(db, pid, "etsy", False, this_store_only=True)
        assert shops["etsy"].listings[shops["etsy"].last]["state"] == "inactive" and db.get(Product, pid).live


def test_etsy_needs_its_listing_defaults(env, shops):
    from app.db import session_scope
    from app.jobs import PermanentError
    from app.models import Product
    from app.services import connections, stores
    pid = _product(env)
    with session_scope() as db:
        connections.save(db, "etsy", {"shipping_profile_id": ""}, None)
    with session_scope() as db:
        with pytest.raises(PermanentError, match="shipping profile"):
            stores.push_product(db, pid, "etsy")
        # a per-product override fills the gap
        row = stores.listing(db, db.get(Product, pid), "etsy", create=True)
        row.options = {"shipping_profile_id": 77}
        stores.push_product(db, pid, "etsy")
        assert shops["etsy"].listings[shops["etsy"].last]["shipping_profile_id"] == 77


def test_one_store_can_be_left_out(env, shops):
    from fastapi.testclient import TestClient
    from app.db import session_scope
    from app.main import app
    from app.models import Product
    from app.services import stores
    pid = _product(env)
    c = TestClient(app)
    r = c.put(f"/api/products/{pid}/stores/etsy", json={"enabled": False})
    assert r.status_code == 200
    assert next(s for s in r.json()["stores"] if s["channel"] == "etsy")["enabled"] is False
    with session_scope() as db:
        t = stores.targets(db, db.get(Product, pid))
        assert "shopify" in t and "etsy" not in t
        assert stores.push_product(db, pid, "etsy") == {"skipped": "not sold on Etsy"}
    assert c.put(f"/api/products/{pid}/stores/ebay", json={"enabled": True}).status_code == 400


def test_shopify_and_etsy_orders_come_in_and_match_products(env, shops, monkeypatch):
    from app.db import session_scope
    from app.models import Order, Product
    from app.services import stores
    pid = _product(env)
    with session_scope() as db:
        p = db.get(Product, pid)
        red, blue = p.variants[0], p.variants[1]
        red_sku, blue_id = red.sku, blue.id
        stores.push_product(db, pid, "etsy")
    gid = "gid://shopify/Order/4001"
    shops["shopify"].orders[gid] = {
        "id": gid, "legacyResourceId": "4001", "name": "#1001", "createdAt": "2026-11-13T10:00:00Z", "cancelledAt": None,
        "test": False, "displayFinancialStatus": "PAID", "displayFulfillmentStatus": "UNFULFILLED",
        "totalPriceSet": {"shopMoney": {"amount": "40.00", "currencyCode": "USD"}}, "customer": {"displayName": "Ann Lee"},
        "lineItems": {"nodes": [{"id": "gid://shopify/LineItem/1", "sku": red_sku, "name": "Vase - Red", "quantity": 2,
                                 "variant": {"id": "x"}, "product": {"id": "y"}}]}}
    shops["etsy"].receipts_["3001"] = {
        "receipt_id": 3001, "status": "paid", "is_paid": True, "is_shipped": False, "name": "Bo Diaz",
        "grandtotal": {"amount": 2000, "divisor": 100, "currency_code": "USD"}, "create_timestamp": 1763000000,
        "transactions": [{"transaction_id": 81, "listing_id": int(shops["etsy"].last), "product_id": 7001, "sku": "", "quantity": 1,
                          "title": "Vase"}]}
    with session_scope() as db:
        assert stores.ingest_order(db, "shopify", gid)["status"] == "processing"
        assert stores.ingest_order(db, "etsy", "3001")["status"] == "processing"
        s = db.query(Order).filter_by(channel="shopify", ext_id=gid).one()
        assert s.number == "1001" and s.customer == "Ann Lee" and s.total == 40.0 and s.lines[0].qty == 2
        assert s.lines[0].product_id == pid and s.lines[0].variant_id is not None
        e = db.query(Order).filter_by(channel="etsy", ext_id="3001").one()
        # no SKU on the Etsy line: matched through the listing and its variation's product id
        assert e.lines[0].product_id == pid and e.lines[0].variant_id == blue_id and e.total == 20.0
        # the same order again updates it, never duplicates it
        shops["shopify"].orders[gid]["displayFulfillmentStatus"] = "FULFILLED"
        stores.ingest_order(db, "shopify", gid)
        assert db.query(Order).filter_by(channel="shopify", ext_id=gid).count() == 1
        assert db.query(Order).filter_by(channel="shopify", ext_id=gid).one().status == "completed"
        assert stores.poll_orders(db, "etsy") == {"orders": 1}


def test_status_mapping():
    from app.services.stores import etsy_status, shopify_status
    assert shopify_status({"displayFinancialStatus": "PAID", "displayFulfillmentStatus": "UNFULFILLED"}) == "processing"
    assert shopify_status({"displayFinancialStatus": "AUTHORIZED"}) == "on-hold"
    assert shopify_status({"displayFinancialStatus": "PENDING"}) == "pending"
    assert shopify_status({"displayFinancialStatus": "PAID", "cancelledAt": "2026-11-01"}) == "cancelled"
    assert shopify_status({"displayFinancialStatus": "REFUNDED"}) == "refunded"
    assert shopify_status({"displayFinancialStatus": "PAID", "displayFulfillmentStatus": "FULFILLED"}) == "completed"
    assert etsy_status({"status": "paid", "is_paid": True}) == "processing"
    assert etsy_status({"status": "completed", "is_shipped": True}) == "completed"
    assert etsy_status({"status": "canceled"}) == "cancelled"
    assert etsy_status({"status": "payment processing"}) == "pending"
    assert etsy_status({"status": "fully refunded"}) == "refunded"


def test_stock_is_one_pool_pushed_where_it_changed(env, shops, monkeypatch):
    from app.db import session_scope
    from app.models import Product
    from app.services import availability, stores
    pid = _product(env, colors=())
    with session_scope() as db:
        stores.push_product(db, pid, "shopify")
        stores.push_product(db, pid, "etsy")
        n = len(shops["shopify"].quantities)
        assert stores.sync_stock(db, "shopify", pid)["changed"] == 0          # nothing changed: nothing sent
        assert len(shops["shopify"].quantities) == n
        monkeypatch.setattr(availability, "stock_for_woo", lambda p, r: {"p": 3})
        assert stores.sync_stock(db, None, pid)["changed"] == 2              # both stores get the same number
        assert shops["shopify"].quantities[-1] == {"gid://shopify/InventoryItem/" + db.get(Product, pid).sku: 3}
        assert shops["etsy"].inventory[shops["etsy"].last]["products"][0]["offerings"][0]["quantity"] == 3


def test_marking_shipped_fulfils_in_the_store(env, shops):
    from fastapi.testclient import TestClient
    from app.db import session_scope
    from app.main import app
    from app.models import Order
    with session_scope() as db:
        s = Order(channel="shopify", ext_id=f"gid://shopify/Order/{_s.randbelow(10**6)}", number="1002", status="processing")
        e = Order(channel="etsy", ext_id=str(_s.randbelow(10**6)), number="E1", status="processing")
        db.add_all([s, e])
        db.flush()
        sid, eid, sext, eext = s.id, e.id, s.ext_id, e.ext_id
    c = TestClient(app)
    r = c.post(f"/api/orders/{sid}/ship", json={"company": "USPS", "number": "9400"})
    assert r.status_code == 200 and r.json()["status"] == "completed"
    assert shops["shopify"].fulfilled[-1] == (sext, {"company": "USPS", "number": "9400"})
    assert c.post(f"/api/orders/{eid}/ship", json={}).status_code == 200
    assert shops["etsy"].shipped[-1] == (eext, None, None)
    with session_scope() as db:
        assert db.get(Order, eid).status == "completed"
    rows = {o["id"]: o for o in c.get("/api/orders").json()}
    assert rows[sid]["store"] == "Shopify" and "admin.shopify.com/store/vase-shop/orders/" in rows[sid]["store_url"]
    assert rows[eid]["store_url"].endswith(f"order_id={eext}")


def test_webhooks_are_signed(env, shops):
    from fastapi.testclient import TestClient
    from app.db import session_scope
    from app.main import app
    from app.models import Job
    c = TestClient(app)
    body = json.dumps({"id": 5005, "admin_graphql_api_id": "gid://shopify/Order/5005"}).encode()
    good = base64.b64encode(hmac.new(b"shpss_test", body, hashlib.sha256).digest()).decode()
    assert c.post("/hooks/shopify", content=body, headers={"x-shopify-hmac-sha256": "bad", "x-shopify-topic": "orders/create"}).status_code == 401
    assert c.post("/hooks/shopify", content=body, headers={"x-shopify-hmac-sha256": good, "x-shopify-topic": "orders/create"}).status_code == 200
    body = json.dumps({"event_type": "order.paid", "shop_id": 1,
                       "resource_url": "https://api.etsy.com/v3/application/shops/1/receipts/6006"}).encode()
    ts, wid = str(int(time.time())), "msg_1"
    sig = base64.b64encode(hmac.new(b"etsy-key", f"{wid}.{ts}.".encode() + body, hashlib.sha256).digest()).decode()
    h = {"webhook-id": wid, "webhook-timestamp": ts, "webhook-signature": f"v1,bogus v1,{sig}"}
    assert c.post("/hooks/etsy", content=body, headers={**h, "webhook-signature": "v1,bogus"}).status_code == 401
    assert c.post("/hooks/etsy", content=body, headers={**h, "webhook-timestamp": str(int(time.time()) - 3600)}).status_code == 401
    assert c.post("/hooks/etsy", content=body, headers=h).status_code == 200
    with session_scope() as db:
        payloads = [j.payload for j in db.query(Job).filter_by(kind="stores.ingest_order")]
    assert {"channel": "shopify", "ext_id": "gid://shopify/Order/5005"} in payloads
    assert {"channel": "etsy", "ext_id": "6006"} in payloads


def test_etsy_sign_in(env, shops, monkeypatch):
    from urllib.parse import parse_qs, urlparse
    from app.clients import etsy_api
    from app.db import session_scope
    from app.kv import setting
    from app.services import stores
    from app.services.connections import decrypt
    with session_scope() as db:
        url = stores.etsy_connect(db)
    q = parse_qs(urlparse(url).query)
    assert q["client_id"] == ["ks"] and q["code_challenge_method"] == ["S256"] and q["redirect_uri"] == ["http://test/oauth/etsy/callback"]
    state = q["state"][0]
    assert state.startswith("1.")
    monkeypatch.setattr(etsy_api, "exchange_code", lambda ks, ru, code, v: {"access_token": "12.tok", "refresh_token": "rr", "expires_at": 0})
    monkeypatch.setattr(etsy_api.EtsyClient, "shop", lambda self: {"shop_id": 42, "shop_name": "VaseCo"})
    with session_scope() as db:
        with pytest.raises(Exception, match="expired"):
            stores.etsy_finish(db, "1.wrong", "code")
    with session_scope() as db:
        assert stores.etsy_finish(db, state, "code")["shop_name"] == "VaseCo"
    with session_scope() as db:
        assert decrypt(setting(db, stores.ETSY_TOKENS))["refresh_token"] == "rr"
        assert setting(db, stores.ETSY_SHOP)["shop_id"] == 42
        stores.etsy_disconnect(db)


def test_etsy_text_rules():
    from app.services.stores import etsy_tags, etsy_title
    assert etsy_title("Vase: big & bold & tall: 100% + 5% + more") == "Vase: big & bold tall 100% + 5 more"
    assert len(etsy_title("x" * 300)) == 140
    tags = etsy_tags(["Home & Decor", "vase", "VASE", "a-very-long-tag-name-over-twenty"] + [f"t{i}" for i in range(20)])
    assert tags[0] == "Home Decor" and tags.count("vase") == 1 and len(tags[2]) <= 20 and len(tags) == 13


def test_existing_orders_become_woo_orders(tmp_path):
    from app.db import migrate_stores
    eng = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with eng.begin() as c:
        c.execute(text("CREATE TABLE shop_order (id INTEGER PRIMARY KEY, team_id INTEGER, woo_order_id INTEGER NOT NULL)"))
        c.execute(text("CREATE TABLE shop_order_line (id INTEGER PRIMARY KEY, woo_line_id INTEGER)"))
        c.execute(text("INSERT INTO shop_order VALUES (1, 1, 501), (2, 1, 502)"))
    with eng.begin() as c:
        migrate_stores(c)
        migrate_stores(c)
    with eng.connect() as c:
        assert c.execute(text("SELECT channel, ext_id FROM shop_order ORDER BY id")).all() == [("woo", "501"), ("woo", "502")]
    assert "ext_line_id" in {x["name"] for x in inspect(eng).get_columns("shop_order_line")}


# ---------- another store, a paused one, and one that is gone ----------

WOO_KEYS = {"key": "ck_test", "secret": "cs_test"}


@pytest.fixture
def woo_store(env):
    """Connects WooCommerce at an address, and leaves nothing behind."""
    from app.auth import new_api_key
    from app.db import session_scope
    from app.main import app
    from app.models import Connection
    from app.services import connections
    from fastapi.testclient import TestClient
    with session_scope() as db:
        key = new_api_key(db, "stores", ["read", "write", "admin"], team_id=1)
    c = TestClient(app, headers={"Authorization": f"Bearer {key}"})

    def put(url=None, **more):
        r = c.put("/api/connections/woo", json={"config": {"url": url} if url else None, "secrets": WOO_KEYS if url else None, **more})
        assert r.status_code == 200, r.text
        return r.json()
    c.woo = put
    yield c
    with session_scope() as db:
        for row in db.query(Connection).filter(Connection.kind == "woo"):
            db.delete(row)
    connections.forget(1)


def _woo_order(oid, sku, status="processing", placed="2026-12-01T10:00:00"):
    return {"id": oid, "number": str(oid), "status": status, "total": "20.00", "currency": "USD", "date_created_gmt": placed,
            "billing": {"first_name": "Ann", "last_name": "Buyer"}, "line_items": [{"id": oid * 10, "sku": sku, "name": "Vase", "quantity": 1}]}


def test_another_store_starts_without_the_numbers_of_the_old_one(env, woo_store):
    from app.db import session_scope
    from app.kv import set_setting, setting
    from app.models import Order, Product
    from app.services import connections, shop
    pid = _product(env)
    oid = 900000 + pid
    woo_store.woo("https://test-store.example")
    with session_scope() as db:
        p = db.get(Product, pid)
        p.woo_product_id, p.woo_status, p.woo_stock_pushed = 41, "publish", {"p": 3}
        p.variants[0].woo_variation_id = 42
        p.model.images[0].woo_media_id = 43
        set_setting(db, "woo_color_attribute_id", 7)
        set_setting(db, "woo_orders_last_poll", "2026-12-30T10:00:00")
        connections.save(db, "woo", None, {"webhook_secret": "old-store-signs-with-this"})
        shop.upsert_order(db, _woo_order(oid, p.sku))
    # The same store under https with www is the same store: nothing is lost by saving it again.
    woo_store.woo("https://www.test-store.example/")
    with session_scope() as db:
        assert db.get(Product, pid).woo_product_id == 41
    # Disconnected and connected again: still the same one.
    assert woo_store.delete("/api/connections/woo").status_code == 200
    woo_store.woo("https://test-store.example")
    with session_scope() as db:
        assert db.get(Product, pid).woo_product_id == 41
        connections.save(db, "woo", None, {"webhook_secret": "old-store-signs-with-this"})
    # Another one: every number is forgotten, and the old store can't sign for the new one.
    woo_store.woo("https://real-store.example")
    with session_scope() as db:
        p = db.get(Product, pid)
        assert (p.woo_product_id, p.woo_status, p.woo_stock_pushed) == (None, None, {})
        assert p.variants[0].woo_variation_id is None and p.model.images[0].woo_media_id is None
        assert setting(db, "woo_color_attribute_id") is None and setting(db, "woo_orders_last_poll") is None
        assert not connections.get("woo", 1).get("webhook_secret")
        # The new store's own order with the same number is another order.
        shop.upsert_order(db, _woo_order(oid, p.sku))
        both = db.query(Order).filter(Order.number == str(oid)).order_by(Order.id).all()
        assert [o.woo_order_id for o in both] == [None, oid]
        assert both[0].raw["old_id"] == str(oid)
        old = both[0].id
    # The old store's order is finished in the hub.
    row = next(o for o in woo_store.get("/api/orders").json() if o["id"] == old)
    assert row["store_gone"] is True and row["store_url"] is None and row["woo_url"] is None
    r = woo_store.post(f"/api/orders/{old}/ship", json={})
    assert r.status_code == 200 and r.json()["status"] == "completed"


def test_shipping_while_a_store_is_paused_or_gone(env, woo_store):
    from app.db import session_scope
    from app.models import Order, Product
    from app.services import shop
    pid = _product(env)
    woo_store.woo("https://pause.example")
    with session_scope() as db:
        sku = db.get(Product, pid).sku
        ids = [shop.upsert_order(db, _woo_order(910000 + pid * 10 + i, sku)).id for i in range(3)]
    woo_store.woo(enabled=False)
    r = woo_store.post(f"/api/orders/{ids[0]}/ship", json={})
    assert r.status_code == 409 and "paused" in r.json()["detail"]
    r = woo_store.post(f"/api/mobile/v1/orders/{ids[0]}/status", json={"status": "completed"})
    assert r.status_code == 409
    r = woo_store.post(f"/api/orders/{ids[0]}/status", json={"status": "cancelled"})
    assert r.status_code == 400
    assert woo_store.delete("/api/connections/woo").status_code == 200
    assert woo_store.post(f"/api/orders/{ids[0]}/ship", json={}).json()["status"] == "completed"
    assert woo_store.post(f"/api/orders/{ids[1]}/status", json={"status": "cancelled"}).json()["status"] == "cancelled"
    assert woo_store.post(f"/api/mobile/v1/orders/{ids[2]}/status", json={"status": "completed"}).json()["status"] == "completed"
    with session_scope() as db:
        assert [db.get(Order, i).status for i in ids] == ["completed", "cancelled", "completed"]


def test_the_first_check_of_woocommerce_leaves_old_sales_alone(env, woo_store, monkeypatch):
    from app.db import session_scope
    from app.models import Job, Order, Product
    from app.services import shop
    pid = _product(env)
    woo_store.woo("https://busy-store.example")
    with session_scope() as db:
        sku = db.get(Product, pid).sku
    base, asked = 920000 + pid * 10, []

    class Woo:
        def list_orders(self, after=None, page=1, status="any"):
            asked.append((after, status))
            if status != "any":
                return [_woo_order(base + 1, sku)]
            return [_woo_order(base + 1, sku), _woo_order(base + 2, sku, "completed")]
    monkeypatch.setattr(shop, "woo", Woo)
    with session_scope() as db:
        assert shop.poll_orders(db) == {"orders": 2}
        rows = {o.woo_order_id: o for o in db.query(Order).filter(Order.woo_order_id.in_([base + 1, base + 2]))}
        assert (rows[base + 1].consumed, rows[base + 2].consumed) == (False, True)
        done = rows[base + 2].id
    assert asked[0] == (None, "pending,processing,on-hold") and asked[1][0] and asked[1][1] == "any"
    asked.clear()
    with session_scope() as db:
        shop.poll_orders(db)                # from now on only what changed
        # An old sale that is edited years later is news to the hub, but its parts left long ago. One placed since does take them.
        old = shop.upsert_order(db, _woo_order(base + 3, sku, "completed", "2024-05-01T10:00:00"))
        new = shop.upsert_order(db, _woo_order(base + 4, sku, "completed", "2099-01-01T10:00:00"))
        assert (old.consumed, new.consumed) == (True, False)
        jobs = {j.payload["order_id"] for j in db.query(Job).filter(Job.kind == "order.consume")}
        assert new.id in jobs and old.id not in jobs and done not in jobs
    assert len(asked) == 1 and asked[0][0]


def test_woocommerce_is_told_that_the_time_is_utc(monkeypatch):
    from app.clients.woo_api import WooClient
    got = {}
    c = WooClient("https://shop.example", "k", "s")
    monkeypatch.setattr(c, "get", lambda path, params=None: got.update(params) or [])
    c.list_orders(after="2026-12-30T10:00:00")
    assert got["dates_are_gmt"] == "true" and got["modified_after"] == "2026-12-30T10:00:00"


def test_a_key_that_may_only_read_fails_the_test(env, woo_store, monkeypatch):
    from app import clients
    from app.clients.base import ApiError

    class Woo:
        def system_status(self):
            return {}

        def check_write(self):
            raise ApiError("woocommerce", 401, "The API key provided does not have write permissions.")
    woo_store.woo("https://read-only.example")
    monkeypatch.setattr(clients, "woo", Woo)
    r = woo_store.post("/api/connections/woo/test").json()
    assert r["last_test_ok"] is False and "Read/Write" in r["last_test_msg"]


def test_order_notices_that_a_store_refuses_are_said(env, woo_store, shops, monkeypatch):
    from app.clients.base import ApiError
    from app.db import session_scope
    from app.jobs import PermanentError
    from app.services import connections, setup, stores
    woo_store.woo("https://notices.example")
    hooks = [{"id": 1, "topic": t, "delivery_url": "http://test/hooks/woo", "status": "active"} for t in setup.WOO_TOPICS]
    told = []

    class Woo:
        def list_webhooks(self):
            return hooks

        def update_webhook(self, wid, data):
            told.append(data["secret"])
    monkeypatch.setattr(setup, "woo", Woo)
    monkeypatch.setattr(setup, "_farm", lambda db: {})
    monkeypatch.setattr(setup, "_inventree", lambda: {})
    monkeypatch.setattr(setup.damsvc, "ensure_fields", lambda db: {})

    def no(db):
        raise ApiError("shopify", 403, "write_webhooks is missing")
    monkeypatch.setattr(stores, "shopify_webhooks", no)
    with session_scope() as db:
        with pytest.raises(PermanentError, match="Shopify: write_webhooks is missing"):
            setup.run(db)
    # What WooCommerce took stays: webhooks from an earlier connection now sign with the secret that is kept.
    assert len(told) == len(setup.WOO_TOPICS) and set(told) == {connections.get("woo", 1)["webhook_secret"]}
    assert woo_store.get("/api/stores").json()["notices"] == {"woo": True, "shopify": False, "etsy": True}


def test_the_wordpress_add_on_comes_ready_to_use(env, woo_store):
    from app.main import app
    from fastapi.testclient import TestClient
    r = woo_store.post("/api/stores/woo/connector").json()
    assert "define('ARTISAN_HUB_HOST', 'test');" in r["content"]
    key = r["content"].split("define('OPENPRINTHQ_KEY', '", 1)[1].split("'", 1)[0]
    c = TestClient(app, headers={"Authorization": f"Bearer {key}"})
    assert c.get("/api/v1/availability", params={"sku": "NONE"}).status_code == 200
    assert c.get("/api/connections").status_code == 403


def test_the_second_teams_etsy_notices_have_their_own_address(env, shops, monkeypatch):
    from app.auth import new_api_key
    from app.db import session_scope
    from app.main import app
    from app.models import Team
    from fastapi.testclient import TestClient
    with session_scope() as db:
        t = Team(slug=f"second-{_s.token_hex(3)}", name="Second shop")
        db.add(t)
        db.flush()
        slug, key = t.slug, new_api_key(db, "second", ["read", "write", "admin"], team_id=t.id)
        first = new_api_key(db, "first", ["read", "write", "admin"], team_id=1)
    get = lambda k: TestClient(app, headers={"Authorization": f"Bearer {k}"}).get("/api/stores/etsy").json()["webhook_url"]
    assert get(key) == f"http://test/hooks/etsy/{slug}" and get(first) == "http://test/hooks/etsy"
    with session_scope() as db:         # other tests count on one team
        db.delete(db.query(Team).filter(Team.slug == slug).one())


def test_a_job_uses_the_store_that_was_just_saved(env, woo_store):
    """The worker is another process than the one that saves: its kept answer is not used for a new job."""
    from app import jobs
    from app.db import session_scope
    from app.services import connections
    kind, got = f"try.{_s.token_hex(3)}", []
    jobs.HANDLERS[kind] = lambda db, job: got.append((connections.get("woo", required=False) or {}).get("url"))
    woo_store.woo("https://before.example")
    assert connections.get("woo", 1)["url"] == "https://before.example"
    kept = {k: v for k, v in connections._cache.items() if k[1] == "woo"}
    woo_store.woo("https://after.example")
    connections._cache.update(kept)         # what another process still has
    with session_scope() as db:
        jobs.enqueue(db, kind, priority=0)
    while not got:
        assert jobs.run_one()
    assert got == ["https://after.example"]
