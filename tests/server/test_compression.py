"""Large answers are compressed: a saved week with many marks is some 290 kB."""


def test_a_large_answer_is_compressed_for_a_browser_that_takes_it(client):
    answer = client.get("/api/units", headers={"Accept-Encoding": "gzip"})
    assert answer.status_code == 200
    assert answer.headers["content-encoding"] == "gzip"
    assert "Accept-Encoding" in answer.headers["vary"]
    plain = client.get("/api/units", headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in plain.headers
    assert plain.json() == answer.json()


def test_a_small_answer_is_not(client):
    assert "content-encoding" not in client.get("/api/health", headers={"Accept-Encoding": "gzip"}).headers
