from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "sqlite+aiosqlite:///./rescuebite_dev.db"
    gemini_api_key: str = "PLACEHOLDER"
    environment: str = "production"  # fail-closed default unless ENVIRONMENT=development
    allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    jwt_secret: str = "dev-insecure-change-me-32-bytes-minimum"
    jwt_expire_hours: int = 24

    jnnce_lat: float = 13.9299
    jnnce_lng: float = 75.5681
    campus_radius_km: float = 5.0
    surplus_score_threshold: float = 0.65
    min_discount_pct: int = 25
    max_discount_pct: int = 65
    reservation_hold_minutes: int = 15
    payment_lease_minutes: int = 5

    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""

    email_provider: str = "console"
    resend_api_key: str = ""
    email_from: str = "RescueBite <noreply@rescuebite.app>"

    swiggy_mcp_food_url: str = "https://mcp.swiggy.com/food"
    swiggy_mcp_dineout_url: str = "https://mcp.swiggy.com/dineout"
    swiggy_mcp_access_token: str = ""
    swiggy_mcp_timeout_seconds: float = 5.0


settings = Settings()
