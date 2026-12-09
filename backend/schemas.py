import re
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from discovery import canonical_tags


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


USERNAME_PATTERN = r"^[\u4e00-\u9fa5A-Za-z0-9_-]{3,20}$"


def username_value(value):
    if not re.fullmatch(USERNAME_PATTERN, value):
        raise ValueError("username 须为 3–20 位中文、字母、数字、下划线或连字符")
    if re.fullmatch(r"1[0-9]{10}", value):
        raise ValueError("username 不能使用手机号形状，请另选用户名")
    return value


class Identifiers(Input):
    email: str | None = Field(default=None, max_length=254)
    phone: str | None = Field(default=None, max_length=32)

    @field_validator("email", "phone")
    @classmethod
    def optional_identifier(cls, value, info):
        if value is None or not value.strip():
            return None
        value = value.strip()
        if info.field_name == "email":
            if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]{2,}", value):
                raise ValueError("email 格式不正确")
            return value.lower()
        if not re.fullmatch(r"1[3-9][0-9]{9}", value):
            raise ValueError("phone 须为中国大陆 11 位手机号")
        return value


class Register(Identifiers):
    username: str | None = None
    login: str | None = Field(default=None, min_length=1, max_length=48)
    password: str = Field(min_length=6, max_length=128)

    @field_validator("username")
    @classmethod
    def valid_username(cls, value):
        return username_value(value) if value is not None else value

    @model_validator(mode="after")
    def one_identifier(self):
        if (self.username is None) == (self.login is None) or (
            "username" in self.model_fields_set and "login" in self.model_fields_set
        ):
            raise ValueError("注册须且只能提供 username 或兼容字段 login")
        return self


class Login(Input):
    account: str | None = Field(default=None, min_length=1, max_length=254)
    login: str | None = Field(default=None, min_length=1, max_length=48)
    # Incorrect passwords, including short ones, follow the same 401 path.
    password: str = Field(max_length=128)

    @model_validator(mode="after")
    def one_identifier(self):
        if (self.account is None) == (self.login is None) or (
            "account" in self.model_fields_set and "login" in self.model_fields_set
        ):
            raise ValueError("登录须且只能提供 account 或兼容字段 login")
        return self


class Availability(Identifiers):
    username: str | None = None

    @field_validator("username")
    @classmethod
    def valid_username(cls, value):
        return username_value(value) if value is not None else value

    @model_validator(mode="after")
    def nonempty(self):
        if not any(value is not None for value in (self.username, self.email, self.phone)):
            raise ValueError("请至少提供一个非空 username、email 或 phone")
        return self


class Profile(Input):
    nickname: str | None = Field(default=None, min_length=1, max_length=48)
    tags: list[str] | None = Field(default=None, max_length=32)
    public: bool | None = None
    school: str | None = Field(default=None, max_length=120)
    department: str | None = Field(default=None, max_length=120)
    learning_intro: str | None = Field(default=None, max_length=1000)
    discussion_intro: str | None = Field(default=None, max_length=1000)

    @field_validator("nickname")
    @classmethod
    def nonblank_nickname(cls, value):
        if value is not None and not value.strip():
            raise ValueError("nickname 不能为空白")
        return value

    @field_validator("tags")
    @classmethod
    def standard_tags(cls, value):
        return canonical_tags(value, strict=True) if value is not None else value

    @model_validator(mode="after")
    def provided_values(self):
        required = self.model_fields_set & {"nickname", "tags", "public"}
        if not self.model_fields_set or any(getattr(self, name) is None for name in required):
            raise ValueError("请至少提供一个资料字段，字段不能为 null")
        return self


class Consent(Input):
    enabled: bool


class Device(Input):
    kind: Literal["host", "beacon"]


class Event(Input):
    event_id: str = Field(min_length=1, max_length=80)
    token: str = Field(pattern=r"^[0-9a-fA-F]{32}$")
    rssi: int = Field(ge=-127, le=0)


class Batch(Input):
    events: list[Event] = Field(max_length=32)


Generation = Annotated[int, Field(ge=1, le=4294967295)]


class PairedEvent(Event):
    generation: Generation


class PairedObservation(Input):
    events: list[PairedEvent] = Field(min_length=1, max_length=1)


class Revocation(Input):
    token: str = Field(pattern=r"^[0-9a-fA-F]{32}$")
    generation: Generation


class PairedClear(Input):
    events: list[Event] = Field(max_length=0)
    revocation: Revocation


DeviceEvents = Batch | PairedObservation | PairedClear


class ErrorDetail(BaseModel):
    code: str
    message: str


class ErrorResponse(BaseModel):
    error: ErrorDetail


class Node(BaseModel):
    user_id: int
    nickname: str
    score: float = Field(ge=0, le=1)
    reason: str
    method: Literal["jaccard-v1", "nearby-rules-v1"]
    last_seen: int = Field(description="UTC Unix timestamp，单位秒")
    signal: Literal["observed"]
    rssi: int = Field(ge=-127, le=0)
    demo: bool | None = None
    match_score: float | None = Field(default=None, ge=0, le=100)
    matched: bool | None = None
    pair_key: str | None = None
    primary_channel: str | None = None
    channels: list[dict] | None = None
    channel_scores: dict[str, float] | None = None
    mutual_help: bool | None = None
    channel_count: int | None = None
    expires_in_seconds: int | None = None


class Feedback(BaseModel):
    match_count: int
    led: Literal["on", "off"]
    notifications: list[dict] | None = None


class EventResponse(BaseModel):
    accepted: int
    algorithm_version: str | None = None
    tag_version: str | None = None
    nodes: list[Node]
    feedback: Feedback
    ttl_seconds: int = Field(ge=0, le=60, description="本次结果最早失效前的剩余秒数；空结果为 0")
    paired_match: bool | None = None
    revocation_generation: Generation | None = None
    revocation_outcome: Literal['applied', 'already_revoked', 'superseded'] | None = None


class RadarResponse(BaseModel):
    nodes: list[Node]
    ttl_seconds: int = Field(ge=0, le=60)
    demo: bool | None = None
    demo_notice: str | None = None
    algorithm_version: str | None = None
    tag_version: str | None = None


class LoginResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"]
    expires_in: int


class DeviceResponse(BaseModel):
    did: int
    kind: Literal["host", "beacon"]
    device_token: str | None = Field(default=None, description="仅创建主机时返回；信标不返回")


class SessionResponse(BaseModel):
    token: str
    expires_at: int
    ttl_seconds: int
