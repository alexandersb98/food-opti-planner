"""Server settings, read from environment variables."""

import os
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_DATABASE_URL = "sqlite:///./planner.db"
# Provisional: see "Model comparison" in the import spec; the only model id in the code.
DEFAULT_AI_MODEL = "claude-sonnet-5-5"
DEFAULT_AI_DAILY_LIMIT = 50
DEFAULT_JEV_MODEL = "jev-latest"
DEFAULT_JEV_DAILY_LIMIT = 20_000
DEFAULT_DATA_SOURCES_DIR = Path(__file__).resolve().parent / "data_sources"
DEFAULT_WEB_DIST = Path(__file__).resolve().parent.parent / "web" / "dist"


@dataclass(frozen=True)
class Settings:
    database_url: str = DEFAULT_DATABASE_URL
    web_dist: Path = DEFAULT_WEB_DIST
    # Where the data files (*.json.gz) are read from at startup.
    data_sources_dir: Path = DEFAULT_DATA_SOURCES_DIR
    migrate_on_startup: bool = True
    password_hash: str = ""  # Argon2, from python -m server.hash_password
    session_key: str = ""  # signs the session cookie
    # Recipe import. The provider is one of server.ai.providers.ADAPTERS ("fake"
    # for tests); empty means no AI. The key is of whichever provider is named,
    # and is kept out of repr so it cannot land in a log or traceback.
    ai_provider: str = "anthropic"
    ai_model: str = DEFAULT_AI_MODEL
    ai_api_key: str = field(default="", repr=False)
    ai_daily_limit: int = DEFAULT_AI_DAILY_LIMIT  # model calls a day, UTC; 0 refuses all
    # "fake" answers canned drafts and is only accepted with this second,
    # explicit opt-in (AI_ALLOW_FAKE=true), set by tests and the e2e container
    # only, so a stray AI_PROVIDER=fake can't reach production.
    ai_allow_fake: bool = False
    # Products and prices from Mathem. The contact (an email address or a name)
    # is sent to the store with every request; empty means the store is off. It
    # is personal, so it is kept out of repr like the key.
    mathem_contact: str = field(default="", repr=False)
    store_fake: bool = False  # invented products in place of Mathem's, for tests

    # Food labels. Jev has its own key and daily limit, apart from the other
    # AI; without a key it is off. The key is kept out of repr like the others.
    jev_api_key: str = field(default="", repr=False)
    jev_model: str = DEFAULT_JEV_MODEL
    jev_daily_limit: int = DEFAULT_JEV_DAILY_LIMIT  # requests a day, UTC; 0 refuses all
    jev_fake: bool = False  # fixed answers in place of Jev's, for tests and local work

    @property
    def store_on(self) -> bool:
        return bool(self.mathem_contact) or self.store_fake

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            database_url=os.environ.get("DATABASE_URL", DEFAULT_DATABASE_URL),
            web_dist=Path(os.environ.get("WEB_DIST", DEFAULT_WEB_DIST)),
            data_sources_dir=Path(os.environ.get("DATA_SOURCES_DIR", DEFAULT_DATA_SOURCES_DIR)),
            password_hash=os.environ.get("PASSWORD_HASH", ""),
            session_key=os.environ.get("SESSION_KEY", ""),
            ai_provider=os.environ.get("AI_PROVIDER", "anthropic").strip(),
            ai_model=os.environ.get("AI_MODEL", DEFAULT_AI_MODEL).strip() or DEFAULT_AI_MODEL,
            ai_api_key=os.environ.get("AI_API_KEY", ""),
            ai_daily_limit=_daily_limit("AI_DAILY_LIMIT", DEFAULT_AI_DAILY_LIMIT),
            ai_allow_fake=os.environ.get("AI_ALLOW_FAKE", "").strip().lower() == "true",
            mathem_contact=os.environ.get("MATHEM_CONTACT", "").strip(),
            store_fake=os.environ.get("STORE_FAKE", "").strip().lower() == "true",
            jev_api_key=os.environ.get("JEV_API_KEY", "").strip(),
            jev_model=os.environ.get("JEV_MODEL", DEFAULT_JEV_MODEL).strip() or DEFAULT_JEV_MODEL,
            jev_daily_limit=_daily_limit("JEV_DAILY_LIMIT", DEFAULT_JEV_DAILY_LIMIT),
            jev_fake=os.environ.get("JEV_FAKE", "").strip().lower() == "true",
        )


def _daily_limit(name: str, default: int) -> int:
    value = os.environ.get(name, "")
    if not value.strip():
        return default
    try:
        limit = int(value)
    except ValueError:
        limit = -1
    if limit < 0:
        raise ValueError(f"{name} must be a whole number, 0 or more")
    return limit
