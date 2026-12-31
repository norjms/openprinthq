"""Putting a product on sale: what each store is told, and what the hub says when a store refuses it. The stores are fakes."""
import json
import secrets as _s

import pytest
from test_stores import _product, shops, woo_store  # noqa: F401


class FakeWoo:
    """As much of WooCommerce as a push needs. Its answers to what is gone are the real ones."""

    def __init__(self, weight="kg", size="cm"):
        self.units = {"woocommerce_weight_unit": weight, "woocommerce_dimension_unit": size}
        self.products, self.media, self.refuse, self.stock = {}, set(), set(), {}

    def setting_values(self, group):
        return self.units

    def list_categories(self):
        return []

    def find_product_by_sku(self, sku):
        return next((p for p in self.products.values() if p["sku"] == sku), None)

    def _save(self, pid, data):
        from app.clients.base import ApiError
        images = []
        for i in data.pop("images", None) or []:
            if i.get("id") and i["id"] not in self.media:
                raise ApiError("woocommerce", 400, '{"code":"woocommerce_product_invalid_image_id","message":"#%s is an invalid image ID."}' % i["id"])
            images.append({"id": i.get("id") or 500 + len(self.media)})
            self.media.add(images[-1]["id"])
        p = self.products.setdefault(pid, {"id": pid})
        p.update(data, **({"images": images} if images else {}))
        return p

    def create_product(self, data):
        return self._save(100 + len(self.products) + _s.randbelow(10**6), data)

    def update_product(self, pid, data):
        from app.clients.base import ApiError
        if pid not in self.products:
            raise ApiError("woocommerce", 400, '{"code":"woocommerce_rest_product_invalid_id","message":"Invalid ID.","data":{"status":400}}')
        if pid in self.refuse:
            raise ApiError("woocommerce", 400, '{"code":"rest_invalid_param","message":"Invalid parameter(s): sku","data":{"params":{"sku":"no"}}}')
        if "stock_quantity" in data:
            self.stock[pid] = data["stock_quantity"]
        return self._save(pid, data)


@pytest.fixture
def woo(env, woo_store, monkeypatch):
    from app.services import shop
    fake = FakeWoo()
    woo_store.woo("https://selling.example")
    monkeypatch.setattr(shop, "woo", lambda: fake)
    monkeypatch.setattr(shop, "woo_category_id", lambda db, cat: None)
    fake.hub = woo_store
    return fake


def _run(kind, payload, ref):
    """What the worker does with one job, a failed one included."""
    from app import jobs, tasks  # noqa: F401
    from app.db import session_scope
    from app.models import Job
    with session_scope() as db:
        db.query(Job).filter(Job.state == "queued").delete()
        jid = jobs.enqueue(db, kind, ref=ref, payload=payload, dedupe=False).id
        db.get(Job, jid).max_attempts = 1
    assert jobs.run_one()
    with session_scope() as db:
        job = db.get(Job, jid)
        return job.state, job.error


def test_weight_and_size_are_in_the_units_of_the_store(env, woo):
    from app.db import session_scope
    from app.models import Product
    from app.services import shop
    pid = _product(env, colors=())
    want = {("kg", "cm"): ("0.12", "10"), ("g", "mm"): ("120", "100"), ("lbs", "in"): ("0.2646", "3.937"), ("oz", "m"): ("4.2329", "0.1")}
    with session_scope() as db:
        db.get(Product, pid).dims_cm = "10 x 12,5 x 8"
        for (w, d), (weight, length) in want.items():
            woo.units = {"woocommerce_weight_unit": w, "woocommerce_dimension_unit": d}
            sent = woo.products[shop.push_product(db, pid)["woo_product_id"]]
            assert (sent["weight"], sent["dimensions"]["length"]) == (weight, length)
        assert shop.in_unit(1000, "g", shop.GRAMS, "kg") == "1000" and shop.in_unit(0, "kg", shop.GRAMS, "kg") == "0"
        db.get(Product, pid).dims_cm = "small x flat x round"          # nonsense is left out, the product still goes
        shop.push_product(db, pid)


def test_a_product_deleted_in_woocommerce_is_made_again(env, woo):
    from app.db import session_scope
    from app.models import Product
    from app.services import shop
    pid = _product(env, colors=())
    with session_scope() as db:
        first = shop.push_product(db, pid)["woo_product_id"]
        woo.products.clear()
        woo.media.clear()               # the add-on deletes its photos with it
        again = shop.push_product(db, pid)["woo_product_id"]
        assert again != first and list(woo.products) == [again] and db.get(Product, pid).model.images[0].woo_media_id in woo.media
        # A photo thrown out of WordPress by hand goes there again.
        woo.media.clear()
        assert shop.push_product(db, pid)["woo_product_id"] == again and woo.media
        # Going live on a deleted one makes it again too, and hiding one that is gone is done already.
        woo.products.clear()
        db.get(Product, pid).model.license_ok = True
        assert shop.set_live(db, pid, True)["status"] == "publish"
        woo.products.clear()
        assert shop.set_live(db, pid, False) == {"skipped": "not on the store"}


def test_one_refused_product_does_not_keep_the_others_on_old_stock(env, woo, monkeypatch):
    from app.clients.base import ApiError
    from app.db import session_scope
    from app.models import Product
    from app.services import availability, shop
    pids = [_product(env, colors=()) for _ in range(3)]
    with session_scope() as db:
        ids = [shop.push_product(db, p)["woo_product_id"] for p in pids]
        woo.refuse.add(ids[0])
        del woo.products[ids[1]]
        monkeypatch.setattr(availability, "stock_for_woo", lambda p, r: {"p": 4})
        out = shop.sync_stock(db)
        assert woo.stock[ids[2]] == 4 and len(out["errors"]) >= 2
        assert "Invalid parameter(s): sku (sku: no)" in db.get(Product, pids[0]).woo_error
        assert "no longer in WooCommerce" in db.get(Product, pids[1]).woo_error
        woo.refuse.clear()              # tried again at the next run, and the reason goes away with it
        shop.sync_stock(db)
        assert woo.stock[ids[0]] == 4 and db.get(Product, pids[0]).woo_error is None

        def down(pid, data):
            raise ApiError("woocommerce", 503, "down")
        monkeypatch.setattr(availability, "stock_for_woo", lambda p, r: {"p": 5})
        monkeypatch.setattr(woo, "update_product", down)
        with pytest.raises(ApiError):   # the store itself is away: not the products' fault
            shop.sync_stock(db)
        assert db.get(Product, pids[2]).woo_error is None


def test_why_a_store_refused_a_product_stands_on_its_page(env, woo, shops):
    from app.db import session_scope
    from app.models import Product
    from app.services import connections, shop
    pid = _product(env, colors=())
    with session_scope() as db:
        woo.refuse.add(shop.push_product(db, pid)["woo_product_id"])
        mid = db.get(Product, pid).model_id
        connections.save(db, "etsy", {"shipping_profile_id": ""}, None)
    assert _run("woo.push_product", {"product_id": pid}, f"product:{pid}")[0] == "failed"
    assert _run("stores.push_product", {"product_id": pid, "channel": "etsy"}, f"product:{pid}:etsy")[0] == "failed"
    m = woo.hub.get(f"/api/models/{mid}").json()
    said = {s["channel"]: s.get("error") for s in m["product"]["stores"]}
    assert "Invalid parameter(s): sku" in said["woo"] and "shipping profile" in said["etsy"] and not said["shopify"]
    assert {"woo.push_product", "stores.push_product"} <= {j["kind"] for j in m["jobs"]}         # every store's jobs are listed
    woo.refuse.clear()
    assert _run("woo.push_product", {"product_id": pid}, f"product:{pid}")[0] == "done"
    m = woo.hub.get(f"/api/models/{mid}").json()
    assert not next(s for s in m["product"]["stores"] if s["channel"] == "woo")["error"]


def test_live_on_shopify_is_in_the_online_shop(env, shops):
    from app.db import session_scope
    from app.jobs import PermanentError
    from app.models import Product, StoreListing
    from app.services import stores
    pid, late = _product(env, colors=()), _product(env, colors=())
    fake = shops["shopify"]
    with session_scope() as db:
        stores.push_product(db, pid, "shopify")
        assert not fake.published               # a draft is nowhere
        assert stores.set_live(db, pid, "shopify", True)["status"] == "active"
        assert fake.published == [("gid://shopify/Product/77", "gid://shopify/Publication/5")]
        db.get(Product, late).live = True       # one that is live before Shopify knows it
        assert stores.push_product(db, late, "shopify")["status"] == "active" and len(fake.published) == 2
    # An app without the permission: the product is there but in no shop, and that is not called live.
    fake.may_publish = False
    with session_scope() as db:
        row = db.query(StoreListing).filter_by(product_id=pid, channel="shopify").one()
        row.refs = {k: v for k, v in row.refs.items() if k != "publication"}
        db.commit()
        with pytest.raises(PermanentError, match="write_publications"):
            stores.set_live(db, pid, "shopify", True)
    with session_scope() as db:
        assert db.query(StoreListing).filter_by(product_id=pid, channel="shopify").one().status == "unpublished"


def test_the_shopify_test_names_the_missing_permissions():
    from app.clients.shopify_api import ShopifyClient
    c = ShopifyClient.__new__(ShopifyClient)
    c.gql = lambda q, v=None: {"currentAppInstallation": {"accessScopes": [{"handle": h} for h in have]}}
    have = ["write_products", "write_inventory", "read_locations", "write_orders", "write_merchant_managed_fulfillment_orders"]
    assert c.missing_scopes() == ["write_publications"]
    have = [*have, "write_publications"]
    assert c.missing_scopes() == []


def test_etsy_without_stock_is_out_of_the_shop_and_comes_back(env, shops, monkeypatch):
    from app.db import session_scope
    from app.models import Product, StoreListing
    from app.services import availability, stores
    pid = _product(env, colors=())
    etsy = shops["etsy"]
    state = lambda: etsy.listings[lid]["state"]
    with session_scope() as db:
        stores.push_product(db, pid, "etsy")
        lid = etsy.last
        assert etsy.listings[lid]["should_auto_renew"] is False          # each renewal is a fee
        stores.set_live(db, pid, "etsy", True)
        assert state() == "active"
        monkeypatch.setattr(availability, "stock_for_woo", lambda p, r: {"p": 0})
        stores.sync_stock(db, "etsy", pid)
        assert state() == "inactive" and db.query(StoreListing).filter_by(product_id=pid, channel="etsy").one().status == "inactive"
        stores.push_product(db, pid, "etsy")                             # a push does not fail or put it back
        assert state() == "inactive" and db.get(Product, pid).live
        monkeypatch.setattr(availability, "stock_for_woo", lambda p, r: {"p": 6})
        stores.sync_stock(db, "etsy", pid)
        assert state() == "active" and etsy.inventory[lid]["products"][0]["offerings"][0]["quantity"] == 6
        # The owner's choice about renewal at Etsy stays, and an expired listing is never renewed by the hub.
        etsy.listings[lid].update(should_auto_renew=True, state="expired")
        stores.push_product(db, pid, "etsy")
        assert etsy.listings[lid]["should_auto_renew"] is True and state() == "expired"


def test_removing_every_color_sells_one_again(env, woo):
    from app.db import session_scope
    from app.models import Product
    pid = _product(env)
    assert woo.hub.put(f"/api/products/{pid}/variants", json=[]).status_code == 200
    with session_scope() as db:
        assert db.get(Product, pid).color_mode == "single"


def test_prices_are_in_the_currency_of_the_shop(env, woo, monkeypatch):
    from app.db import session_scope
    from app.kv import setting, set_setting
    from app.services import quotes, shop, stores
    try:
        monkeypatch.setattr(stores, "store_currency", lambda channel: "EUR")
        from app.services import connections
        monkeypatch.setattr(connections, "test", lambda kind: (True, "connected"))
        assert woo.hub.post("/api/connections/woo/test").status_code == 200
        assert woo.hub.get("/api/me").json()["currency"] == "EUR"
        with session_scope() as db:
            assert quotes.config(db)["currency"] == "EUR"
            shop.learn_currency(db, "USD")          # one order in another currency changes nothing
            assert setting(db, "shop_currency") == "EUR"
    finally:
        with session_scope() as db:
            set_setting(db, "shop_currency", None)


def test_a_refusal_is_said_in_words():
    from app.clients.base import ApiError, said
    assert said(ApiError("x", 400, json.dumps({"message": "Bad", "data": {"params": {"a": "b"}}}))) == "Bad (a: b)"
    assert said(ApiError("x", 400, "plain")) == "plain" and said(ValueError("oh")) == "oh"
