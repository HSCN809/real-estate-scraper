from typing import Literal

from pydantic import BaseModel, Field


class ScrapeRequest(BaseModel):
    category: str = "konut"
    listing_type: str = "satilik"
    subtype: str | None = None
    subtype_path: str | None = None
    cities: list[str] | None = None
    districts: dict[str, list[str]] | None = None
    max_pages: int | None = None
    max_listings: int | None = None
    resume: bool = True


class ScrapeStartResponse(BaseModel):
    task_id: str
    status: Literal["queued"]
    message: str


class CheckpointStatusRequest(BaseModel):
    platform: Literal["emlakjet", "hepsiemlak"]
    listing_type: str = "satilik"
    category: str = "konut"
    subtype_path: str | None = None
    cities: list[str] | None = None
    districts: dict[str, list[str]] | None = None


class CheckpointStatusResponse(BaseModel):
    has_checkpoint: bool
    completed_count: int
    completed_cities: int
    completed_districts: int
    total_cities: int
    total_districts: int


class TaskLogEntry(BaseModel):
    text: str
    level: str = "info"


class TaskStatusResponse(BaseModel):
    task_id: str
    status: Literal["queued", "running", "completed", "failed", "cancelled"]
    message: str
    progress: int
    total: int
    current: int
    details: str
    unit: str = ""
    error: str | None = None
    platform: str | None = None
    started_at: str | None = None
    updated_at: str | None = None
    finished_at: str | None = None
    logs: list[TaskLogEntry] = Field(default_factory=list)


class ActiveTasksResponse(BaseModel):
    active_tasks: list[TaskStatusResponse]
    count: int
