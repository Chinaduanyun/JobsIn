"""Additive local-workspace tables; legacy timestamps keep Shanghai wall time."""
from typing import Optional
from datetime import datetime
from sqlalchemy import DateTime
from sqlmodel import SQLModel, Field
from app.models import now_shanghai

class JobProgress(SQLModel, table=True):
    __tablename__ = 'job_progress'
    job_id: int = Field(primary_key=True, foreign_key='jobs.id')
    stage: str = 'new'
    note: str = ''
    updated_at: datetime = Field(default_factory=now_shanghai, sa_type=DateTime(timezone=False))

class DiscoveryRun(SQLModel, table=True):
    __tablename__ = 'discovery_runs'
    id: str = Field(primary_key=True)
    status: str = Field(default='pending', index=True)
    config_json: str = '{}'
    error: str = ''
    created_at: datetime = Field(default_factory=now_shanghai, sa_type=DateTime(timezone=False))
    current_task_id: Optional[int] = None
    counters: str = '{"collected":0,"queued":0,"completed":0,"failed":0,"excluded":0}'
    collection_ids: str = '[]'
    work_ids: str = '[]'
    owned_work_ids: str = '[]'
    excluded_ids: str = '[]'


class WorkTask(SQLModel, table=True):
    __tablename__ = 'work_tasks'
    id: str = Field(primary_key=True)
    kind: str
    job_id: int = Field(foreign_key='jobs.id')
    fingerprint: str = Field(index=True)
    status: str = Field(default='pending', index=True)
    progress: int = 0
    total: int = 1
    error: str = ''
    result_json: str = '{}'
    created_at: datetime = Field(default_factory=now_shanghai, sa_type=DateTime(timezone=False))
    updated_at: datetime = Field(default_factory=now_shanghai, sa_type=DateTime(timezone=False))
