"""Strict request contracts for the private study workspace."""
from datetime import date
from typing import ClassVar
from typing import Literal
from urllib.parse import urlsplit
from pydantic import Field, field_validator, model_validator
from schemas import Input


class Revision(Input):
    revision: int = Field(ge=1)


class Patch(Revision):
    nullable: ClassVar[set[str]] = set()

    @model_validator(mode="after")
    def supplied(self):
        fields = self.model_fields_set - {"revision"}
        if not fields or any(getattr(self, key) is None and key not in self.nullable for key in fields):
            raise ValueError("请提供可修改字段，非空字段不能为 null")
        return self

    @field_validator("*")
    @classmethod
    def nonblank(cls, value, info):
        if info.field_name in {"name", "title"} and value is not None and not value.strip():
            raise ValueError("名称或标题不能全为空白")
        return value


class Named(Input):
    @field_validator("*")
    @classmethod
    def nonblank(cls, value, info):
        if info.field_name in {"name", "title"} and isinstance(value, str) and not value.strip():
            raise ValueError("名称或标题不能全为空白")
        return value


def date_string(value):
    if value is not None:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() != value:
            raise ValueError("日期须为 YYYY-MM-DD")
    return value


class GroupCreate(Named):
    name: str = Field(min_length=1, max_length=80)
    position: int = Field(default=0, ge=0, le=2147483647)


class GroupPatch(Patch):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    position: int | None = Field(default=None, ge=0, le=2147483647)


class Preferences(Revision):
    primary_group_id: int | None = Field(ge=1)


class TaskCreate(Named):
    title: str = Field(min_length=1, max_length=200)
    due_date: str | None = None
    done: bool = False
    _date = field_validator("due_date")(date_string)


class TaskPatch(Patch):
    nullable: ClassVar[set[str]] = {"due_date"}
    title: str | None = Field(default=None, min_length=1, max_length=200)
    due_date: str | None = None
    done: bool | None = None
    _date = field_validator("due_date")(date_string)


class TopicCreate(Named):
    title: str = Field(min_length=1, max_length=200)
    mastered: bool = False


class TopicPatch(Patch):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    mastered: bool | None = None


class NoteCreate(Named):
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=20000)
    attachment_ids: list[int] = Field(default_factory=list, max_length=10)


class NotePatch(Patch):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    body: str | None = Field(default=None, max_length=20000)
    attachment_ids: list[int] | None = Field(default=None, max_length=10)


def valid_url(value):
    if value is not None:
        parsed = urlsplit(value)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or any(c.isspace() for c in value):
            raise ValueError("资源链接须为完整的 http/https 地址，不含凭据")
    return value


class ResourceCreate(Named):
    title: str = Field(min_length=1, max_length=200)
    url: str = Field(max_length=2048)
    description: str = Field(default="", max_length=2000)
    position: int = Field(default=0, ge=0, le=2147483647)
    _url = field_validator("url")(valid_url)


class ResourcePatch(Patch):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    url: str | None = Field(default=None, max_length=2048)
    description: str | None = Field(default=None, max_length=2000)
    position: int | None = Field(default=None, ge=0, le=2147483647)
    _url = field_validator("url")(valid_url)


class MistakeCreate(NoteCreate):
    explanation: str = Field(default="", max_length=20000)
    status: Literal["pending", "discussion", "understood"] = "pending"


class MistakePatch(NotePatch):
    explanation: str | None = Field(default=None, max_length=20000)
    status: Literal["pending", "discussion", "understood"] | None = None


class ReviewPatch(Input):
    revision: int = Field(ge=0)
    learned: str | None = Field(default=None, max_length=4000)
    blocked: str | None = Field(default=None, max_length=4000)
    tomorrow_plan: str | None = Field(default=None, max_length=4000)

    @model_validator(mode="after")
    def supplied(self):
        keys = self.model_fields_set - {"revision"}
        if not keys or any(getattr(self, key) is None for key in keys):
            raise ValueError("复盘须提供非 null 内容字段")
        return self


class Visit(Input):
    object_type: Literal["note", "mistake", "resource"]
    object_id: int = Field(ge=1)
