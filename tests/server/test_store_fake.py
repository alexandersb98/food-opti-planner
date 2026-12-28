import pytest

from server.stores.base import MATHEM_COLUMNS, Store, StoreUnreadable
from server.stores.errors import ProductNotFound, StoreUnavailable
from server.stores.fake import PRODUCTS, FakeStore


def test_the_products_cover_every_kind():
    store: Store = FakeStore()
    hits = [page.hit for page in PRODUCTS]
    assert len(hits) >= 12
    assert len({hit.store_id for hit in hits}) == len({hit.url for hit in hits}) == len(hits)
    assert {hit.pack_unit for hit in hits} >= {"g", "ml", "st", None}
    assert "sold_out" in {hit.availability for hit in hits}
    assert any(not page.nutrition for page in PRODUCTS)
    assert all((page.nutrition_basis is None) == (not page.nutrition) for page in PRODUCTS)
    assert {key for page in PRODUCTS for key in page.nutrition} <= {column.key for column in MATHEM_COLUMNS}
    assert len(store.search("Lök")) == 2


def test_a_hit_leads_to_its_page():
    store = FakeStore()
    [hit, _] = store.search("lök")
    assert store.product(hit.url).hit == hit


def test_only_its_own_addresses_have_a_product_id():
    store = FakeStore()
    assert {store.product_id(page.hit.url) for page in PRODUCTS} == {page.hit.store_id for page in PRODUCTS}
    for url in ("https://www.mathem.se/se/products/1-x/", "http://store.invalid/products/1/", "https://store.invalid/products/01/", ""):
        assert store.product_id(url) is None


def test_a_phrase_matches_on_all_its_words():
    store = FakeStore()
    assert [hit.name for hit in store.search("lök röd")] == ["Fabel Röd Lök"]
    assert store.search("finns inte") == store.search(" ") == []


def test_errors_on_request():
    store = FakeStore()
    with pytest.raises(StoreUnavailable) as caught:
        store.search("lök [fake:down]")
    assert caught.value.reason == "unreachable"
    with pytest.raises(StoreUnreadable):
        store.search("[fake:unreadable]")
    with pytest.raises(ProductNotFound):
        store.product("https://store.invalid/products/0/")
