"""Request bodies for the API."""

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class PatientIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    age: int = Field(ge=0, le=130)
    sex: Literal["male", "female", "other"]
    weight_kg: float = Field(gt=0, le=400)
    pregnant: bool = False
    allergies: list[str] = []
    conditions: list[str] = []
    current_meds: list[str] = []

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("name is required")
        return v

    @field_validator("allergies", "conditions", "current_meds")
    @classmethod
    def _clean_list(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        for item in v:
            item = item.strip()[:100]
            if item and item.lower() not in (o.lower() for o in out):
                out.append(item)
        if len(out) > 50:
            raise ValueError("too many entries")
        return out

    @model_validator(mode="after")
    def _pregnancy(self):
        if self.pregnant and self.sex == "male":
            raise ValueError("a male patient cannot be pregnant")
        return self


class AnalyzeIn(BaseModel):
    patient_id: int
    complaint: str
    qa: list[dict] = []  # [{"question": "...", "answer": "..."}]


class AskIn(BaseModel):
    patient_id: int
    question: str = Field(min_length=1, max_length=1000)
    history: list[dict] = []  # earlier turns: [{"role": "user" | "assistant", "content": "..."}]


class RxIn(BaseModel):
    patient_id: int
    complaint: str
    assessments: list[dict] = []
    items: list[dict]
