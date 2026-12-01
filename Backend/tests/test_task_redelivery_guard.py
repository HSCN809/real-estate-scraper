"""Broker yeniden teslimi: sonlanmış görev baştan çalışmamalı."""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from core.task_status import TaskStatusStore
from tasks import scraping_tasks

from tests.fake_task_redis import FakeRedis


@pytest.mark.parametrize("task", ["scrape_hepsiemlak_task", "scrape_emlakjet_task"])
def test_final_task_is_skipped_on_redelivery(monkeypatch, task):
    store = TaskStatusStore(redis_client=FakeRedis())
    store.create_queued_task("t1", message="queued")
    store.mark_completed("t1", message="done")
    monkeypatch.setattr(scraping_tasks, "TaskStatusStore", lambda: store)

    import database.connection as connection

    def fail_session():
        raise AssertionError("DB session must not be created")

    monkeypatch.setattr(connection, "get_db_session", fail_session)

    result = getattr(scraping_tasks, task).apply(
        args=("satilik", "konut", None, ["istanbul"], None), task_id="t1"
    ).get()

    assert result["status"] == "skipped"
    assert store.get_task("t1")["status"] == "completed"
