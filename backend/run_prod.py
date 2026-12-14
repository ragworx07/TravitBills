from __future__ import annotations

import os

import uvicorn
from src.main import app


def main() -> None:
    default_host = "0.0.0.0" if (os.getenv("PORT") or os.getenv("RENDER")) else "127.0.0.1"
    host = os.getenv("APP_HOST", default_host).strip() or default_host
    port = int((os.getenv("APP_PORT") or os.getenv("PORT") or "8000").strip())
    log_level = os.getenv("APP_LOG_LEVEL", "info")

    uvicorn.run(
        app,
        host=host,
        port=port,
        reload=False,
        workers=1,
        log_level=log_level,
        proxy_headers=True,
    )


if __name__ == "__main__":
    main()
