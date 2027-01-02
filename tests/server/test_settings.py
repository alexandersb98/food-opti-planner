from pathlib import Path

import pytest

from server.app import create_app
from server.settings import Settings
from server.stores.fake import FakeStore
from server.stores.mathem import MathemStore


def test_the_app_needs_a_password_hash(make_settings):
    with pytest.raises(ValueError, match="PASSWORD_HASH"):
        create_app(make_settings(password_hash=""))


def test_the_app_rejects_a_password_hash_that_is_not_argon2(make_settings):
    with pytest.raises(ValueError, match="PASSWORD_HASH"):
        create_app(make_settings(password_hash="hunter2"))


def test_the_app_needs_a_session_key(make_settings):
    with pytest.raises(ValueError, match="SESSION_KEY"):
        create_app(make_settings(session_key=""))


def test_the_data_sources_directory_defaults_to_the_one_beside_the_code(monkeypatch):
    monkeypatch.delenv("DATA_SOURCES_DIR", raising=False)
    assert Settings.from_env().data_sources_dir.parts[-2:] == ("server", "data_sources")


def test_the_data_sources_directory_is_read_from_the_environment(monkeypatch):
    monkeypatch.setenv("DATA_SOURCES_DIR", "/somewhere/else")
    assert Settings.from_env().data_sources_dir == Path("/somewhere/else")


def test_the_ai_settings_default(monkeypatch):
    for name in ("AI_PROVIDER", "AI_MODEL", "AI_API_KEY", "AI_DAILY_LIMIT"):
        monkeypatch.delenv(name, raising=False)
    settings = Settings.from_env()
    assert (settings.ai_provider, settings.ai_model, settings.ai_api_key, settings.ai_daily_limit) == (
        "anthropic",
        "claude-sonnet-5-5",
        "",
        50,
    )


def test_the_ai_settings_are_read_from_the_environment(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("AI_MODEL", "some-model")
    monkeypatch.setenv("AI_API_KEY", "sekrit")
    monkeypatch.setenv("AI_DAILY_LIMIT", "7")
    settings = Settings.from_env()
    assert (settings.ai_provider, settings.ai_model, settings.ai_api_key, settings.ai_daily_limit) == (
        "openai",
        "some-model",
        "sekrit",
        7,
    )


@pytest.mark.parametrize("value", ["abc", "-1", "1.5"])
def test_a_bad_daily_limit_stops_the_app(monkeypatch, value):
    monkeypatch.setenv("AI_DAILY_LIMIT", value)
    with pytest.raises(ValueError, match="AI_DAILY_LIMIT must be a whole number, 0 or more"):
        Settings.from_env()


def test_the_key_is_not_in_the_repr():
    assert "sekrit" not in repr(Settings(ai_api_key="sekrit"))


def test_the_jev_settings_default(monkeypatch):
    for name in ("JEV_API_KEY", "JEV_MODEL", "JEV_DAILY_LIMIT", "JEV_FAKE"):
        monkeypatch.delenv(name, raising=False)
    settings = Settings.from_env()
    assert (settings.jev_api_key, settings.jev_model, settings.jev_daily_limit, settings.jev_fake) == (
        "",
        "jev-latest",
        20_000,
        False,
    )


def test_the_jev_settings_are_read_from_the_environment(monkeypatch):
    monkeypatch.setenv("JEV_API_KEY", " sekrit\n")
    monkeypatch.setenv("JEV_MODEL", "jev-1.14.0")
    monkeypatch.setenv("JEV_DAILY_LIMIT", "0")
    monkeypatch.setenv("JEV_FAKE", "true")
    settings = Settings.from_env()
    assert (settings.jev_api_key, settings.jev_model, settings.jev_daily_limit, settings.jev_fake) == (
        "sekrit",
        "jev-1.14.0",
        0,
        True,
    )
    monkeypatch.setenv("JEV_FAKE", "1")
    assert Settings.from_env().jev_fake is False


@pytest.mark.parametrize("value", ["abc", "-1", "1.5"])
def test_a_bad_jev_daily_limit_stops_the_app(monkeypatch, value):
    monkeypatch.setenv("JEV_DAILY_LIMIT", value)
    with pytest.raises(ValueError, match="JEV_DAILY_LIMIT must be a whole number, 0 or more"):
        Settings.from_env()


def test_the_jev_key_is_not_in_the_repr():
    assert "sekrit" not in repr(Settings(jev_api_key="sekrit"))


def test_an_unknown_provider_stops_the_app(make_settings):
    with pytest.raises(ValueError, match="anthropic.*fake"):
        create_app(make_settings(ai_provider="nonsense"))


def test_no_provider_is_an_app_without_ai(make_settings):
    app = create_app(make_settings(ai_provider=""))
    assert app.state.ai.configured is False


def test_the_fake_provider_alone_stops_the_app(make_settings):
    with pytest.raises(ValueError, match="AI_ALLOW_FAKE"):
        create_app(make_settings(ai_provider="fake", ai_allow_fake=False))
    assert create_app(make_settings(ai_provider="fake", ai_allow_fake=True)).state.ai.configured


def test_the_fake_opt_in_is_read_from_the_environment(monkeypatch):
    monkeypatch.delenv("AI_ALLOW_FAKE", raising=False)
    assert Settings.from_env().ai_allow_fake is False
    monkeypatch.setenv("AI_ALLOW_FAKE", "true")
    assert Settings.from_env().ai_allow_fake is True
    monkeypatch.setenv("AI_ALLOW_FAKE", "1")
    assert Settings.from_env().ai_allow_fake is False


def test_the_store_is_off_without_a_contact_or_the_fake(monkeypatch):
    monkeypatch.delenv("MATHEM_CONTACT", raising=False)
    monkeypatch.delenv("STORE_FAKE", raising=False)
    settings = Settings.from_env()
    assert (settings.mathem_contact, settings.store_fake, settings.store_on) == ("", False, False)
    monkeypatch.setenv("MATHEM_CONTACT", "  ")
    monkeypatch.setenv("STORE_FAKE", "1")
    assert Settings.from_env().store_on is False


def test_a_contact_that_cannot_be_sent_stops_the_app_without_repeating_it(make_settings):
    with pytest.raises(ValueError, match="MATHEM_CONTACT must be plain text") as caught:
        create_app(make_settings(mathem_contact="någon@example.com"))
    assert "example.com" not in str(caught.value)


def test_the_store_is_made_from_the_settings(make_settings):
    assert create_app(make_settings()).state.store is None
    assert isinstance(create_app(make_settings(store_fake=True)).state.store, FakeStore)
    # The fake wins: nothing is contacted.
    assert isinstance(create_app(make_settings(store_fake=True, mathem_contact="a@example.com")).state.store, FakeStore)
    assert isinstance(create_app(make_settings(mathem_contact="a@example.com")).state.store, MathemStore)


def test_the_store_settings_are_read_from_the_environment(monkeypatch):
    monkeypatch.delenv("STORE_FAKE", raising=False)
    monkeypatch.setenv("MATHEM_CONTACT", " someone@example.com ")
    settings = Settings.from_env()
    assert (settings.mathem_contact, settings.store_fake, settings.store_on) == ("someone@example.com", False, True)
    assert "someone" not in repr(settings)
    monkeypatch.delenv("MATHEM_CONTACT")
    monkeypatch.setenv("STORE_FAKE", "true")
    assert (Settings.from_env().store_fake, Settings.from_env().store_on) == (True, True)
