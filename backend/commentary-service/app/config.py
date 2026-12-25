import os
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load_secret_env() -> None:
    """Gizli anahtarlar (.env.secrets, git dışı): KEY=VALUE satırları; var olan ortam değişkenini ezmez."""
    path = Path(os.getenv("SECRET_ENV_PATH", ROOT / ".env.secrets"))
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


@dataclass(frozen=True)
class Settings:
    environment: str
    cors_origins: tuple[str, ...]
    database_path: Path
    data_dir: Path
    llm_config_path: Path
    calendar_path: Path
    auto_generate: bool
    check_interval_seconds: int
    trigger_move_pct: float
    min_interval_minutes: int
    pipeline_mode: str
    llm_pause_seconds: int
    keep_versions: int
    admin_token: str = ""
    auto_narrate: bool = True
    tts_model: str = "gemini-3.1-flash-tts-preview"
    tts_voice: str = "Kore"
    tts_bitrate_kbps: int = 48
    max_text_runs_per_day: int = 12
    max_narrations_per_day: int = 4
    narrate_min_interval_minutes: int = 90
    narrate_retry_minutes: int = 15
    narrate_cooldown_minutes: int = 60
    quota_reset_tz: str = "America/Los_Angeles"
    # Yorumcu gözcüsü: izleme listesi, tazeleme aralığı (dk) ve haber penceresi (saat). 0 aralık = kapalı.
    commentators_path: Path = ROOT / "yorumcular.toml"
    commentator_refresh_minutes: int = 360
    commentator_window_hours: int = 72
    # Bülten politikası (edition_policy): güncelleme eşiği = günlük olağan dalgalanma × kat (bilinmiyorsa trigger_move_pct);
    # sabah bülteni ve gün sonu özeti Türkiye saatiyle; günde en çok bu kadar güncelleme.
    trigger_range_multiple: float = 0.5
    morning_edition_hour: int = 9
    evening_edition_hour: int = 22
    max_updates_per_day: int = 4
    # Tekrar kapısı: yeni metin son `repeat_window` sürümle karşılaştırılır; oran sınırı aşarsa düzeltme turu (0 = kapalı).
    repeat_max_ratio: float = 0.12
    repeat_window: int = 3
    # Üretim hata verirse yeniden denemeden önce beklenen süre; her ardışık hatada ikiye katlanır (en çok 120 dk).
    failure_backoff_minutes: int = 15


def get_settings() -> Settings:
    load_secret_env()
    environment = os.getenv("APP_ENV", "localhost").lower()
    aliases = {"local": "localhost", "dev": "development", "prod": "production"}
    environment = aliases.get(environment, environment)
    if environment not in {"localhost", "development", "production"}:
        raise RuntimeError("APP_ENV localhost, development veya production olmalıdır")
    defaults = {
        "localhost": ("http://127.0.0.1:8000", "http://localhost:8000"),
        "development": ("https://api-dev.example.com",),
        "production": ("https://app.example.com",),
    }
    origins = tuple(x.strip() for x in os.getenv("CORS_ORIGINS", ",".join(defaults[environment])).split(",") if x.strip())
    database_default = ROOT.parent / "data" / f"gold_platform_{environment}.sqlite3"
    mode = os.getenv("PIPELINE_MODE", "full").lower()
    if mode not in {"full", "fast"}:
        raise RuntimeError("PIPELINE_MODE full veya fast olmalıdır")
    return Settings(
        environment, origins, Path(os.getenv("DATABASE_PATH", database_default)),
        Path(os.getenv("DATA_DIR", ROOT / "data")),
        Path(os.getenv("LLM_CONFIG_PATH", ROOT / "llm.toml")),
        Path(os.getenv("CALENDAR_PATH", ROOT / "calendar.toml")),
        os.getenv("AUTO_GENERATE", "true").lower() == "true",
        int(os.getenv("CHECK_INTERVAL_SECONDS", "300")),
        float(os.getenv("TRIGGER_MOVE_PCT", "0.5")),
        int(os.getenv("MIN_INTERVAL_MINUTES", "60")),
        mode,
        int(os.getenv("LLM_PAUSE_SECONDS", "1")),
        int(os.getenv("KEEP_VERSIONS", "20")),
        os.getenv("COMMENTARY_ADMIN_TOKEN", ""),
        os.getenv("AUTO_NARRATE", "true").lower() == "true",
        os.getenv("TTS_MODEL", "gemini-3.1-flash-tts-preview"),
        os.getenv("TTS_VOICE", "Kore"),
        int(os.getenv("TTS_BITRATE_KBPS", "48")),
        int(os.getenv("MAX_TEXT_RUNS_PER_DAY", "12")),
        int(os.getenv("MAX_NARRATIONS_PER_DAY", "4")),
        int(os.getenv("NARRATE_MIN_INTERVAL_MINUTES", "90")),
        int(os.getenv("NARRATE_RETRY_MINUTES", "15")),
        int(os.getenv("NARRATE_COOLDOWN_MINUTES", "60")),
        os.getenv("QUOTA_RESET_TZ", "America/Los_Angeles"),
        Path(os.getenv("COMMENTATORS_PATH", ROOT / "yorumcular.toml")),
        int(os.getenv("COMMENTATOR_REFRESH_MINUTES", "360")),
        int(os.getenv("COMMENTATOR_WINDOW_HOURS", "72")),
        float(os.getenv("TRIGGER_RANGE_MULTIPLE", "0.5")),
        int(os.getenv("MORNING_EDITION_HOUR", "9")),
        int(os.getenv("EVENING_EDITION_HOUR", "22")),
        int(os.getenv("MAX_UPDATES_PER_DAY", "4")),
        float(os.getenv("REPEAT_MAX_RATIO", "0.12")),
        int(os.getenv("REPEAT_WINDOW", "3")),
        int(os.getenv("FAILURE_BACKOFF_MINUTES", "15")),
    )


settings = get_settings()
