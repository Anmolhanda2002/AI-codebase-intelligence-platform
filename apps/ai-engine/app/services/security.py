"""Service-to-service authentication: only the API service may call the AI engine."""
import hmac

from fastapi import Header, HTTPException

from ..config import get_settings


async def require_service_token(authorization: str = Header(default="")) -> None:
    expected = get_settings().service_token
    if not expected:
        if get_settings().env == "production":
            raise HTTPException(503, "AI engine service token not configured")
        return  # development without a token configured
    token = authorization.removeprefix("Bearer ").strip()
    if not hmac.compare_digest(token.encode(), expected.encode()):
        raise HTTPException(401, "Invalid service token")
