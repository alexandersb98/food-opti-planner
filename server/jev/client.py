"""The only code that knows TypeSafe's API: the question and answer types, the
errors, and the HTTP call with its checks.

The wire shape was read from `typesafe-sdk` 0.7.6, and all three question types
have been tried against the live service (2027-01-01, jev-1.14.0)."""

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal, Protocol

import httpx

URL = "https://api.typesafe.ai/v1/systemone"
TIMEOUT = 10.0

Kind = Literal["yes_no", "choice", "score"]


@dataclass(frozen=True)
class Option:
    name: str  # a score's level text
    description: str | None = None


@dataclass(frozen=True)
class Question:
    kind: Kind
    text: str
    options: tuple[Option, ...]  # yes_no: always (no, yes); score: from the lowest level


@dataclass(frozen=True)
class Answer:
    probabilities: tuple[float, ...]  # in the options' order; yes_no: (1 - p, p)
    score: float | None  # score only
    confidence: float | None  # choice and score only
    model: str
    input_tokens: int


class JevError(Exception):
    """Base class of what asking Jev raises. The text is our own words and the
    HTTP status, never the reply's body, which could echo the key."""


class JevUnavailable(JevError):
    """Network trouble, a timeout, or a status worth trying again later."""

    def __init__(self, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.retry_after = retry_after  # seconds


class JevKeyRefused(JevError):
    """The key was not accepted (401, 403) or cannot be sent."""


class JevQuestionRefused(JevError):
    """Jev rejected the request (any other 4xx)."""


class JevBadAnswer(JevError):
    """A reply that doesn't fit the question."""


class Jev(Protocol):
    def ask(self, state: Mapping[str, str], question: Question) -> Answer:
        """One question about `state`. Raises JevError."""
        ...


def food_state(name: str, groups: Sequence[str]) -> dict[str, str]:
    """What Jev is told about a food: its name and food groups, nothing else."""
    state = {"food": name}
    if groups:
        state["food_group"] = ", ".join(sorted(groups))
    return state


class HttpJev:
    """The real Jev, over httpx. Safe to share between threads."""

    def __init__(self, key: str, model: str = "jev-latest", client: httpx.Client | None = None):
        self._key = key.strip()  # a pasted key may end in a line break
        self.model = model
        self.client = client or httpx.Client()

    def close(self) -> None:
        self.client.close()

    def ask(self, state: Mapping[str, str], question: Question) -> Answer:
        body = {
            "model": self.model,
            "state": dict(state),
            "questions": {"q": _wire_question(question)},
        }
        return _read_answer(self._post(body), question, self.model)

    def _post(self, body: Mapping[str, Any]) -> Any:
        try:
            # A followed redirect would take the key along.
            response = self.client.post(
                URL,
                headers={"Authorization": f"Bearer {self._key}"},
                json=body,
                timeout=TIMEOUT,
                follow_redirects=False,
            )
        except httpx.TimeoutException:
            raise JevUnavailable("Jev did not answer in time") from None
        except httpx.HTTPError as exc:
            raise JevUnavailable(f"network error ({type(exc).__name__})") from None
        except UnicodeEncodeError:
            raise JevKeyRefused("the Jev key holds characters that cannot be sent") from None
        if not response.is_success:
            raise _status_error(response)
        try:
            return response.json()
        except ValueError:
            raise JevBadAnswer("Jev's reply is not JSON") from None


def _status_error(response: httpx.Response) -> JevError:
    status = response.status_code
    message = f"Jev answered with status {status}"
    if status in (401, 403):
        return JevKeyRefused(message)
    if 400 <= status < 500 and status not in (408, 429):
        return JevQuestionRefused(message)
    return JevUnavailable(message, _seconds(response.headers.get("Retry-After")))


def _seconds(header: str | None) -> float | None:
    """A Retry-After in seconds. The date form is not read."""
    try:
        seconds = float(header or "")
    except ValueError:
        return None
    return seconds if math.isfinite(seconds) and seconds >= 0 else None


def _wire_question(question: Question) -> dict[str, Any]:
    if question.kind == "yes_no":
        no, yes = question.options
        wire = {"type": "noul", "instructions": question.text}
        criteria = {
            outcome: option.description
            for outcome, option in (("true", yes), ("false", no))
            if option.description
        }
        if criteria:
            wire["criteria"] = criteria
        return wire
    if question.kind == "choice":
        criteria = {option.name: option.description for option in question.options}
    else:
        criteria = [option.name for option in question.options]
    return {"type": question.kind, "instructions": question.text, "criteria": criteria}


def _read_answer(reply: Any, question: Question, asked_model: str) -> Answer:
    reply = _object(reply, "the reply")
    answer = _object(_object(reply.get("answers"), "answers").get("q"), "the answer")
    wire_type = "noul" if question.kind == "yes_no" else question.kind
    if answer.get("type") != wire_type:
        raise JevBadAnswer(f"Jev's answer is not of type {wire_type}")

    score = confidence = None
    if question.kind == "yes_no":
        yes = _number(answer.get("noul"), 1, "noul")
        probabilities = (1 - yes, yes)
    else:
        if question.kind == "choice":
            keys = [option.name for option in question.options]
        else:
            keys = [str(level) for level in range(len(question.options))]
            score = _number(answer.get("score"), len(keys) - 1, "score")
        by_key = _object(answer.get("probabilities"), "probabilities")
        if by_key.keys() != set(keys):
            raise JevBadAnswer("Jev's probabilities are not for the question's options")
        probabilities = tuple(_number(by_key[key], 1, "probability") for key in keys)
        confidence = _number(answer.get("confidence"), 1, "confidence")

    usage = reply.get("usage")
    tokens = usage.get("input_tokens") if isinstance(usage, dict) else None
    model = reply.get("model")
    return Answer(
        probabilities=probabilities,
        score=score,
        confidence=confidence,
        model=model if isinstance(model, str) and model else asked_model,
        input_tokens=tokens if type(tokens) is int and tokens >= 0 else 0,
    )


def _object(value: Any, what: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise JevBadAnswer(f"Jev's reply: {what} is not an object")
    return value


def _number(value: Any, highest: int, what: str) -> float:
    # The range check also turns away NaN and the infinities.
    if type(value) not in (int, float) or not 0 <= value <= highest:
        raise JevBadAnswer(f"Jev's reply: {what} is not a number from 0 to {highest}")
    return float(value)
