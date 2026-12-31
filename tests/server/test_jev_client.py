import json

import httpx
import pytest

from server.jev.client import (
    HttpJev,
    JevBadAnswer,
    JevError,
    JevKeyRefused,
    JevQuestionRefused,
    JevUnavailable,
    Option,
    Question,
    food_state,
)
from server.jev.fake import FakeJev

KEY = "sk-test-very-secret"

YES_NO = Question(
    "yes_no", "Is it vegan?", (Option("no", "Holds animal food"), Option("yes", "Plants only"))
)
CHOICE = Question(
    "choice", "Which meal?", (Option("breakfast", "Eaten early"), Option("dinner"), Option("snack"))
)
SCORE = Question("score", "How salty?", (Option("not"), Option("some"), Option("very")))

STATE = {"food": "Oats", "food_group": "Cereals"}


def jev(handler, **kwargs) -> HttpJev:
    return HttpJev(KEY, client=httpx.Client(transport=httpx.MockTransport(handler)), **kwargs)


def reply(answer, **extra) -> dict:
    return {
        "model": "jev-1",
        "answers": {"q": answer},
        "usage": {"input_tokens": 120, "output_tokens": 12},
        **extra,
    }


def answering(body):
    """A handler that replies 200 with `body`: a dict, or raw text."""
    text = body if isinstance(body, str) else json.dumps(body)
    return lambda request: httpx.Response(200, text=text)


def recording(body):
    requests = []

    def handler(request):
        requests.append(request)
        return httpx.Response(200, json=body)

    return requests, handler


NOUL = {"type": "noul", "noul": 0.98}
CHOSEN = {
    "type": "choice",
    "choice": "dinner",
    "confidence": 0.7,
    "probabilities": {"snack": 0.1, "dinner": 0.7, "breakfast": 0.2},
}
SCORED = {
    "type": "score",
    "score": 1.7,
    "confidence": 0.9,
    "probabilities": {"2": 0.8, "0": 0.1, "1": 0.1},
    "legend": {"0": "not", "1": "some", "2": "very"},
}


def test_yes_no_request_and_answer():
    requests, handler = recording(reply(NOUL))

    answer = jev(handler).ask(STATE, YES_NO)

    [request] = requests
    assert request.method == "POST"
    assert str(request.url) == "https://api.typesafe.ai/v1/systemone"
    assert request.headers["Authorization"] == f"Bearer {KEY}"
    assert request.extensions["timeout"]["read"] == 10.0
    assert json.loads(request.content) == {
        "model": "jev-latest",
        "state": STATE,
        "questions": {
            "q": {
                "type": "noul",
                "instructions": "Is it vegan?",
                "criteria": {"true": "Plants only", "false": "Holds animal food"},
            }
        },
    }
    assert answer.probabilities == (pytest.approx(0.02), 0.98)
    assert answer.score is None
    assert answer.confidence is None
    assert answer.model == "jev-1"
    assert answer.input_tokens == 120


@pytest.mark.parametrize(
    "options, criteria",
    [
        ((Option("no"), Option("yes", "Plants only")), {"true": "Plants only"}),
        ((Option("no", "Meat"), Option("yes")), {"false": "Meat"}),
        ((Option("no"), Option("yes")), None),
    ],
)
def test_yes_no_sends_only_described_outcomes(options, criteria):
    requests, handler = recording(reply(NOUL))

    jev(handler).ask(STATE, Question("yes_no", "Is it vegan?", options))

    sent = json.loads(requests[0].content)["questions"]["q"]
    assert sent.get("criteria") == criteria
    assert ("criteria" in sent) == (criteria is not None)


def test_choice_keeps_the_options_order():
    requests, handler = recording(reply(CHOSEN))

    answer = jev(handler, model="jev-1").ask(STATE, CHOICE)

    body = json.loads(requests[0].content)
    assert body["model"] == "jev-1"
    assert body["questions"]["q"] == {
        "type": "choice",
        "instructions": "Which meal?",
        "criteria": {"breakfast": "Eaten early", "dinner": None, "snack": None},
    }
    assert answer.probabilities == (0.2, 0.7, 0.1)
    assert answer.confidence == 0.7
    assert answer.score is None


def test_score_levels_go_in_order():
    requests, handler = recording(reply(SCORED))

    answer = jev(handler).ask(STATE, SCORE)

    assert json.loads(requests[0].content)["questions"]["q"] == {
        "type": "score",
        "instructions": "How salty?",
        "criteria": ["not", "some", "very"],
    }
    assert answer.probabilities == (0.1, 0.1, 0.8)
    assert answer.score == 1.7
    assert answer.confidence == 0.9


def without(data, key):
    return {k: v for k, v in data.items() if k != key}


def probabilities(answer, **changes):
    return {**answer, "probabilities": {**answer["probabilities"], **changes}}


@pytest.mark.parametrize(
    "question, body",
    [
        pytest.param(
            CHOICE,
            reply({**CHOSEN, "probabilities": without(CHOSEN["probabilities"], "snack")}),
            id="option-missing",
        ),
        pytest.param(CHOICE, reply(probabilities(CHOSEN, lunch=0.1)), id="option-too-many"),
        pytest.param(
            SCORE,
            reply({**SCORED, "probabilities": without(SCORED["probabilities"], "1")}),
            id="level-missing",
        ),
        pytest.param(SCORE, reply(probabilities(SCORED, **{"3": 0.0})), id="level-too-many"),
        pytest.param(CHOICE, reply(probabilities(CHOSEN, snack=float("nan"))), id="nan"),
        pytest.param(CHOICE, reply(probabilities(CHOSEN, snack=1.2)), id="above-one"),
        pytest.param(CHOICE, reply(probabilities(CHOSEN, snack=-0.1)), id="below-zero"),
        pytest.param(CHOICE, reply(probabilities(CHOSEN, snack="0.1")), id="text"),
        pytest.param(CHOICE, reply(probabilities(CHOSEN, snack=None)), id="null"),
        pytest.param(YES_NO, reply({"type": "noul", "noul": True}), id="bool"),
        pytest.param(YES_NO, reply({"type": "noul", "noul": 1.2}), id="noul-above-one"),
        pytest.param(YES_NO, reply({"type": "noul"}), id="noul-missing"),
        pytest.param(CHOICE, reply(without(CHOSEN, "confidence")), id="no-confidence"),
        pytest.param(SCORE, reply({**SCORED, "confidence": 2}), id="confidence-above-one"),
        pytest.param(SCORE, reply(without(SCORED, "score")), id="no-score"),
        pytest.param(SCORE, reply({**SCORED, "score": 2.1}), id="score-above-levels"),
        pytest.param(SCORE, reply({**SCORED, "score": float("inf")}), id="score-infinite"),
        pytest.param(YES_NO, reply({**NOUL, "type": "choice"}), id="wrong-type"),
        pytest.param(CHOICE, reply({**CHOSEN, "probabilities": [0.2, 0.7, 0.1]}), id="list"),
        pytest.param(YES_NO, reply([NOUL]), id="answer-not-an-object"),
        pytest.param(YES_NO, {"model": "jev-1", "answers": {}}, id="no-q"),
        pytest.param(YES_NO, {"model": "jev-1"}, id="no-answers"),
        pytest.param(YES_NO, "[1]", id="not-an-object"),
        pytest.param(YES_NO, "<html>", id="not-json"),
    ],
)
def test_answers_that_do_not_fit(question, body):
    with pytest.raises(JevBadAnswer):
        jev(answering(body)).ask(STATE, question)


@pytest.mark.parametrize("usage", [None, {}, {"input_tokens": "12"}, {"input_tokens": -1}, []])
def test_missing_usage_and_model_are_filled_in(usage):
    body = {"answers": {"q": NOUL}}
    if usage is not None:
        body["usage"] = usage

    answer = jev(answering(body), model="jev-asked").ask(STATE, YES_NO)

    assert answer.input_tokens == 0
    assert answer.model == "jev-asked"


def raising(error):
    def handler(request):
        raise error("boom", request=request)

    return handler


def status(code, headers=None, text=""):
    return lambda request: httpx.Response(code, headers=headers, text=text)


@pytest.mark.parametrize(
    "handler, error",
    [
        pytest.param(status(401), JevKeyRefused, id="401"),
        pytest.param(status(403), JevKeyRefused, id="403"),
        pytest.param(status(400), JevQuestionRefused, id="400"),
        pytest.param(status(422), JevQuestionRefused, id="422"),
        pytest.param(status(408), JevUnavailable, id="408"),
        pytest.param(status(429), JevUnavailable, id="429"),
        pytest.param(status(500), JevUnavailable, id="500"),
        pytest.param(raising(httpx.ReadTimeout), JevUnavailable, id="timeout"),
        pytest.param(raising(httpx.ConnectError), JevUnavailable, id="connect"),
    ],
)
def test_statuses(handler, error):
    with pytest.raises(error):
        jev(handler).ask(STATE, YES_NO)


@pytest.mark.parametrize(
    "header, seconds",
    [
        ("7", 7),
        ("0", 0),
        ("Wed, 21 Oct 2026 07:28:00 GMT", None),
        ("soon", None),
        ("-3", None),
        ("inf", None),
        ("nan", None),
        (None, None),
    ],
)
def test_retry_after(header, seconds):
    headers = {} if header is None else {"Retry-After": header}

    with pytest.raises(JevUnavailable) as caught:
        jev(status(429, headers)).ask(STATE, YES_NO)

    assert caught.value.retry_after == seconds


def test_a_redirect_is_not_followed():
    urls = []

    def handler(request):
        urls.append(str(request.url))
        return httpx.Response(307, headers={"Location": "https://elsewhere.example/"})

    client = httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True)

    with pytest.raises(JevUnavailable):
        HttpJev(KEY, client=client).ask(STATE, YES_NO)

    assert urls == ["https://api.typesafe.ai/v1/systemone"]


@pytest.mark.parametrize("code", [200, 401, 422, 500])
def test_the_key_is_in_no_error(code):
    handler = status(code, text=f"bad key {KEY}")

    with pytest.raises(JevError) as caught:
        jev(handler).ask(STATE, YES_NO)

    assert KEY not in str(caught.value)
    assert KEY not in repr(caught.value)
    assert caught.value.__cause__ is None


def test_a_key_that_cannot_be_sent_is_refused():
    key = "sk-nyckel-å"
    client = httpx.Client(transport=httpx.MockTransport(answering(reply(NOUL))))

    with pytest.raises(JevKeyRefused) as caught:
        HttpJev(key, client=client).ask(STATE, YES_NO)

    assert "å" not in str(caught.value) + repr(caught.value)


def test_close_closes_the_client():
    client = httpx.Client(transport=httpx.MockTransport(answering(reply(NOUL))))

    HttpJev(KEY, client=client).close()

    assert client.is_closed


def test_food_state():
    assert food_state("Oats", ["Cereals", "Baking"]) == {
        "food": "Oats",
        "food_group": "Baking, Cereals",
    }
    assert food_state("Oats", []) == {"food": "Oats"}


def test_fake_favours_one_option_by_the_names_length():
    fake = FakeJev()

    answer = fake.ask({"food": "Oats"}, CHOICE)  # 4 % 3 == 1

    assert answer.probabilities == (pytest.approx(0.05), 0.9, pytest.approx(0.05))
    assert answer.confidence == 0.9
    assert answer.score is None
    assert fake.ask({"food": "Oats"}, CHOICE) == answer
    assert fake.calls == [({"food": "Oats"}, CHOICE)] * 2


def test_fake_gives_the_probabilities_set_for_a_food():
    fake = FakeJev({"Oats": [0.1, 0.1, 0.8]})

    scored = fake.ask({"food": "Oats"}, SCORE)
    unset = fake.ask({"food": "Rye"}, YES_NO)  # 3 % 2 == 1

    assert scored.probabilities == (0.1, 0.1, 0.8)
    assert scored.score == pytest.approx(1.7)
    assert scored.confidence == 0.8
    assert unset.probabilities == (pytest.approx(0.1), 0.9)
    assert unset.confidence is None


@pytest.mark.parametrize("key", [f"{KEY}\n", f"  {KEY}\r\n", f"\t{KEY} "])
def test_a_pasted_key_may_end_in_a_line_break(key):
    requests, handler = recording(reply(NOUL))
    client = httpx.Client(transport=httpx.MockTransport(handler))

    HttpJev(key, client=client).ask(STATE, YES_NO)

    assert requests[0].headers["Authorization"] == f"Bearer {KEY}"


@pytest.mark.parametrize("probabilities", [[0.5, 0.5], [0.25, 0.25, 0.25, 0.25]])
def test_fake_refuses_answers_that_do_not_fit_the_question(probabilities):
    fake = FakeJev({"Oats": probabilities})

    with pytest.raises(ValueError, match="Oats"):
        fake.ask({"food": "Oats"}, CHOICE)
