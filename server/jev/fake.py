"""Fixed answers in place of Jev, for tests and local work."""

from collections.abc import Mapping, Sequence

from server.jev.client import Answer, Question


class FakeJev:
    """Gives the same answer for the same food and question every time: the
    option at `len(name) % len(options)` gets 0.9 and the others share 0.1.
    `answers` sets the probabilities by food name instead.

    Safe to call from several threads; `calls` records what was asked."""

    def __init__(self, answers: Mapping[str, Sequence[float]] | None = None):
        self.answers = dict(answers or {})
        self.calls: list[tuple[dict[str, str], Question]] = []

    def ask(self, state: Mapping[str, str], question: Question) -> Answer:
        self.calls.append((dict(state), question))  # appending is thread-safe
        name = state["food"]
        if name in self.answers:
            probabilities = tuple(self.answers[name])
            if len(probabilities) != len(question.options):
                raise ValueError(f"{name}: not one probability per option of the question")
        else:
            count = len(question.options)
            favoured = len(name) % count
            probabilities = tuple(0.9 if i == favoured else 0.1 / (count - 1) for i in range(count))
        score = None
        if question.kind == "score":
            score = sum(level * p for level, p in enumerate(probabilities))
        return Answer(
            probabilities=probabilities,
            score=score,
            confidence=None if question.kind == "yes_no" else max(probabilities),
            model="fake-jev",
            input_tokens=100,
        )
