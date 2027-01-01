"""Field types that request and response models share."""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, Field, PlainSerializer, StringConstraints, WithJsonSchema

from meal_planner.scaling import MULTIPLIER_PRECISION

from . import models

# Trimmed, 1 to 100 characters. Names are compared exactly, as in the library.
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=models.NAME_LENGTH)
]

# The pattern of a text without the character NUL, which Postgres refuses.
NO_NUL = r"^[^\x00]*$"


def _to_utc(time: datetime) -> datetime:
    try:
        return time.astimezone(UTC)
    except OverflowError:
        raise ValueError("The time is out of range") from None


# A moment with a time zone, turned into UTC.
UtcTime = Annotated[AwareDatetime, AfterValidator(_to_utc)]

# Where a goal's bounds apply: each day, the plan's total or its daily average.
AppliesTo = Literal["day", "plan_total", "daily_average"]


def plain(number: Decimal) -> str:
    """As typed, without the zeros the database pads it with: "100", "0.5"."""
    return format(number.normalize() + 0, "f")  # + 0 turns -0 into 0


# A number as typed on a form, stored in a models.EXACT_NUMBER column. Sent
# as a JSON number or string; answered as a string, so it reads back exactly
# as it was entered. The request's schema is spelled out, as Pydantic
# versions describe decimals differently.
Number = Annotated[
    Decimal,
    Field(max_digits=models.VALUE_DIGITS, decimal_places=models.VALUE_DECIMALS),
    PlainSerializer(plain, return_type=str),
    WithJsonSchema({"anyOf": [{"type": "number"}, {"type": "string"}]}, mode="validation"),
]

# A serving multiplier: above 0, in whole thousandths as the library holds
# them, with the same 9 digits before the point as any other Number.
Multiplier = Annotated[
    Number,
    Field(gt=0, max_digits=models.VALUE_DIGITS - models.VALUE_DECIMALS + MULTIPLIER_PRECISION,
          decimal_places=MULTIPLIER_PRECISION),
]
