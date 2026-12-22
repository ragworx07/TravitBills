from pydantic import BaseModel, Field

from src.schemas.chat import AIChatAction, AIChatGuide, AIChatResponse, ChatMessage, AIChatClarification


class ChatbotQueryRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    history: list[ChatMessage] = Field(default_factory=list)
    pending_clarification: AIChatClarification | None = None


class ChatbotQueryResponse(BaseModel):
    answer: str
    title: str | None = None
    type: str = "text"
    options: list[str] = Field(default_factory=list)
    actions: list[AIChatAction] = Field(default_factory=list)
    guide: AIChatGuide | None = None
    response: AIChatResponse | None = None
