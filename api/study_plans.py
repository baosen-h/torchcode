from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


PlanTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
PlanDescription = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
ProblemKey = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9._-]{0,99}$")]
TaskIdentifier = Annotated[str, StringConstraints(min_length=1, max_length=100)]
SectionTitle = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
PlanCategory = Literal["daily", "course", "personal"]


class StudyPlanItem(BaseModel):
    task_id: TaskIdentifier
    section: SectionTitle = ""
    section_en: SectionTitle = ""


class StudyPlanInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: PlanTitle
    title_en: SectionTitle = ""
    description: PlanDescription = ""
    description_en: PlanDescription = ""
    category: PlanCategory = "personal"
    items: list[StudyPlanItem] = Field(default_factory=list, max_length=500)

    @model_validator(mode="after")
    def unique_tasks(self):
        if len({item.task_id for item in self.items}) != len(self.items):
            raise ValueError("同一题集不能重复收录一道题")
        return self


class StudyPlanBackup(StudyPlanInput):
    id: str = Field(pattern=r"^plan_[a-f0-9]{32}$")


class PackSection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: PlanTitle
    title_en: SectionTitle = ""
    keys: list[ProblemKey] = Field(min_length=1, max_length=200)


class StudyPlanPack(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: ProblemKey
    title: PlanTitle
    title_en: SectionTitle = ""
    description: PlanDescription = ""
    description_en: PlanDescription = ""
    category: PlanCategory = "personal"
    sections: list[PackSection] = Field(default_factory=list, max_length=50)
