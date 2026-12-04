from sqlmodel import Field, SQLModel


class ChatBinding(SQLModel, table=True):
    conversation_id: str = Field(primary_key=True)
    job_id: int = Field(index=True)
    recruiter_id: str
    snapshot: str
    review_token: str
    synced_at: float


class InboxConversation(SQLModel, table=True):
    conversation_id: str = Field(primary_key=True)
    recruiter_id: str
    summary: str
    synced_at: float
    position: int = 0
    source: str = ''
    snapshot: str = ''
    review_token: str = ''


class ChatAttempt(SQLModel, table=True):
    id: str = Field(primary_key=True)
    conversation_id: str = Field(index=True)
    job_id: int = Field(index=True)
    snapshot: str
    text: str
    text_hash: str
    review_token: str
    expires_at: float
    status: str = 'preview'
    scope: str = 'job'
    slot: str | None = Field(default=None, unique=True)
    unresolved_conversation: str | None = Field(default=None, unique=True)
    detail: str = ''
    receipt_id: str = ''


class ChatDraft(SQLModel, table=True):
    id: str = Field(primary_key=True)
    inputs_hash: str
    status: str = 'generating'
    result: str = ''
