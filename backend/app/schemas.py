"""Request bodies for the API."""

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class DoctorIn(BaseModel):
    """An admin adding a doctor. The person then signs in with that Google account."""

    email: str = Field(max_length=200)
    name: str = Field(default="", max_length=120)
    role: Literal["doctor", "admin"] = "doctor"

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        v = v.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v):
            raise ValueError("enter a valid email address")
        return v

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        return v.strip()


class AssignIn(BaseModel):
    """The full set of doctors a patient should be assigned to (admin only)."""

    doctor_ids: list[int] = Field(max_length=50)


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


class MedicineIn(BaseModel):
    """A formulary entry. The safety checks read these fields, so none of the risky ones has a default."""

    name: str = Field(min_length=1, max_length=120)
    drug_class: str = Field(min_length=1, max_length=60)
    typical_dose: str = Field(min_length=1, max_length=200)
    allergy_class: str = Field(default="", max_length=60)
    interacts_with: list[str] = []
    pregnancy_safe: bool
    min_age: int = Field(ge=0, le=130)

    @field_validator("name", "drug_class", "typical_dose")
    @classmethod
    def _required(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("is required")
        return v

    @field_validator("allergy_class")
    @classmethod
    def _allergy(cls, v: str) -> str:
        return v.strip().lower()

    @field_validator("interacts_with")
    @classmethod
    def _interactions(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        for item in v:
            item = item.strip().lower()[:100]
            if item and item not in out:
                out.append(item)
        if len(out) > 50:
            raise ValueError("too many entries")
        return out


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
    # Where the draft came from. The doctor always decides: "manual" means they wrote it without the AI.
    source: Literal["ai", "manual"] = "ai"
