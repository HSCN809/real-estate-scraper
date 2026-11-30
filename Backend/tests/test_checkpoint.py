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
