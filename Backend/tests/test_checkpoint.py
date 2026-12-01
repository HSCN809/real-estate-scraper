"""Redis checkpoint / resume testleri."""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from core.scrape_checkpoint import (
    ScrapeCheckpointStore,
    build_checkpoint_key,
    normalize_checkpoint_location,
)
from tests.fake_task_redis import FakeRedis


class CheckpointFakeRedis(FakeRedis):
    def delete(self, *keys):
        removed = 0
        for key in keys:
            if key in self.data:
                del self.data[key]
                removed += 1
            if key in self.sets:
                del self.sets[key]
                removed += 1
        return removed


def test_checkpoint_store_mark_load_and_clear():
    redis_client = CheckpointFakeRedis()
    store = ScrapeCheckpointStore(
        platform="hepsiemlak",
        listing_type="satilik",
        category="konut",
        subtype_path="/satilik/daire",
        redis_client=redis_client,
    )
    assert (
        store.key
        == build_checkpoint_key("hepsiemlak", "satilik", "konut", "/satilik/daire")
    )

    ist_key = normalize_checkpoint_location("İstanbul")
    kadikoy_key = normalize_checkpoint_location("İstanbul", "Kadıköy")
    assert not store.is_completed(ist_key)

    store.mark_completed(ist_key)
    store.mark_completed(kadikoy_key)

    reloaded = ScrapeCheckpointStore(
        platform="hepsiemlak",
        listing_type="satilik",
        category="konut",
        subtype_path="/satilik/daire",
        redis_client=redis_client,
    )
    assert reloaded.is_completed(ist_key)
    assert reloaded.is_completed(kadikoy_key)

    reloaded.clear()
    assert not reloaded.is_completed(ist_key)
    assert redis_client.smembers(store.key) == set()


def test_checkpoint_scope_isolation_and_summary():
    redis_client = CheckpointFakeRedis()
    all_cities = ["Ankara", "İstanbul", "İzmir"]
    single_city = ["İstanbul"]
    district_scope = {"İstanbul": ["Kadıköy", "Beşiktaş"]}

    store_all = ScrapeCheckpointStore(
        platform="hepsiemlak",
        listing_type="kiralik",
        category="konut",
        subtype_path="/kiralik/daire",
        cities=all_cities,
        redis_client=redis_client,
    )
    store_single = ScrapeCheckpointStore(
        platform="hepsiemlak",
        listing_type="kiralik",
        category="konut",
        subtype_path="/kiralik/daire",
        cities=single_city,
        redis_client=redis_client,
    )
    store_district = ScrapeCheckpointStore(
        platform="hepsiemlak",
        listing_type="kiralik",
        category="konut",
        subtype_path="/kiralik/daire",
        cities=single_city,
        districts=district_scope,
        redis_client=redis_client,
    )
    store_district_reordered = ScrapeCheckpointStore(
        platform="hepsiemlak",
        listing_type="kiralik",
        category="konut",
        subtype_path="/kiralik/daire",
        cities=["İstanbul"],
        districts={"İstanbul": ["Beşiktaş", "Kadıköy"]},
        redis_client=redis_client,
    )

    assert len({store_all.key, store_single.key, store_district.key}) == 3
    assert store_district.key == store_district_reordered.key

    store_all.mark_completed(normalize_checkpoint_location("Ankara"))
    store_district.mark_completed(normalize_checkpoint_location("İstanbul", "Kadıköy"))

    assert store_all.get_summary() == {
        "has_checkpoint": True,
        "completed_count": 1,
        "completed_cities": 1,
        "completed_districts": 0,
    }
    assert store_single.get_summary()["has_checkpoint"] is False
    assert store_district.get_summary() == {
        "has_checkpoint": True,
        "completed_count": 1,
        "completed_cities": 0,
        "completed_districts": 1,
    }

    store_single.clear()
    assert store_all.is_completed(normalize_checkpoint_location("Ankara"))
    assert store_district.is_completed(
        normalize_checkpoint_location("İstanbul", "Kadıköy")
    )
