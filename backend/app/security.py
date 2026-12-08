import time
from collections import defaultdict
from fastapi import Request, HTTPException


rate_limits: dict[str, list[float]] = defaultdict(list)
RATE_LIMIT = 10
RATE_WINDOW = 60


async def rate_limit_middleware(request: Request, call_next):
    if request.url.path.startswith("/api") and request.method != "GET":
        client_ip = request.client.host if request.client else "unknown"
        
        now = time.time()
        requests = rate_limits[client_ip]
        requests[:] = [t for t in requests if now - t < RATE_WINDOW]
        
        if len(requests) >= RATE_LIMIT:
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit exceeded. Try again in {int(RATE_WINDOW - (now - requests[0]))}s"
            )
        
        requests.append(now)
    
    return await call_next(request)


from fastapi.middleware.cors import CORSMiddleware


def setup_security(app):
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    
    app.middleware("http")(rate_limit_middleware)
