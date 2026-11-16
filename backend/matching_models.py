"""Strict, bounded contracts; matching fields are explicitly shared on opt-in."""
from typing import Literal
from pydantic import Field, field_validator, model_validator
from schemas import Input
from discovery import STANDARD_TAGS

TAGS = {**STANDARD_TAGS, 'machine-learning': '机器学习', 'robotics': '机器人',
        'stm32': 'STM32', 'esp32': 'ESP32', 'python': 'Python',
        'data-analysis': '数据分析', 'python-data-analysis': 'Python 数据分析'}
ALIASES = {**{k.lower(): k for k in TAGS}, **{v.lower(): k for k, v in TAGS.items()},
           '高数': 'calculus', '高等数学': 'calculus', '线代': 'linear-algebra',
           'ml': 'machine-learning', 'cv': 'computer-vision', '嵌入式': 'embedded',
           'three.js': 'threejs'}


def tag_id(value):
    key = value.strip().lower()
    if key not in ALIASES:
        raise ValueError('请使用匹配词表中的标签')
    return ALIASES[key]


class Skill(Input):
    tag_id: str
    level: int = Field(ge=1, le=3)
    willing_to_help: bool = False
    _tag = field_validator('tag_id')(tag_id)


class Requirement(Input):
    tag_id: str
    required_level: int = Field(default=2, ge=1, le=3)
    weight: int = Field(default=1, ge=1, le=3)
    mandatory: bool = False
    _tag = field_validator('tag_id')(tag_id)


def unique_tags(items):
    keys = [i.tag_id for i in items]
    if len(keys) != len(set(keys)):
        raise ValueError('同一列表不能重复选择标签')
    return items


class Need(Requirement):
    status: Literal['open', 'closed'] = 'open'
    expires_at: int = Field(ge=1)


class MatchingProfile(Input):
    revision: int = Field(ge=0)
    matching_enabled: bool = False
    allow_help_requests: bool = False
    open_to_projects: bool = False
    interests: list[str] = Field(default_factory=list, max_length=20)
    skills: list[Skill] = Field(default_factory=list, max_length=20)
    needs: list[Need] = Field(default_factory=list, max_length=10)

    @field_validator('interests')
    @classmethod
    def interests_valid(cls, values):
        values = [tag_id(v) for v in values]
        if len(set(values)) != len(values):
            raise ValueError('兴趣标签不能重复')
        return values

    _skills = field_validator('skills')(unique_tags)
    _needs = field_validator('needs')(unique_tags)


class QuestionMatching(Input):
    revision: int = Field(ge=0)
    enabled: bool = False
    status: Literal['open', 'resolved', 'closed'] = 'open'
    expires_at: int = Field(ge=1)
    requirements: list[Requirement] = Field(min_length=1, max_length=10)
    _requirements = field_validator('requirements')(unique_tags)


class Role(Input):
    role_id: str = Field(pattern=r'^[a-zA-Z0-9_-]{1,48}$')
    name: str = Field(min_length=1, max_length=120)
    slots: int = Field(default=1, ge=0, le=100)
    status: Literal['open', 'closed'] = 'open'
    requirements: list[Requirement] = Field(min_length=1, max_length=10)
    _requirements = field_validator('requirements')(unique_tags)

    @field_validator('name')
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError('角色名称不能为空白')
        return value.strip()


class Project(Input):
    revision: int = Field(default=0, ge=0)
    title: str = Field(min_length=1, max_length=200)
    public_summary: str = Field(default='', max_length=1000)
    status: Literal['open', 'closed'] = 'open'
    expires_at: int = Field(ge=1)
    roles: list[Role] = Field(min_length=1, max_length=10)

    @model_validator(mode='after')
    def unique_roles(self):
        if not self.title.strip():
            raise ValueError('项目标题不能为空白')
        ids = [r.role_id for r in self.roles]
        if len(ids) != len(set(ids)):
            raise ValueError('role_id 不能重复')
        return self


class FeedbackInput(Input):
    target_uid: int = Field(ge=1)
    action: Literal['useful', 'irrelevant']


class NotificationAck(Input):
    state: Literal['sent', 'received']
