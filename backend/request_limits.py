"""Bound request memory before multipart/JSON parsing, including chunked uploads."""
from fastapi.responses import JSONResponse


class RequestLimits:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in ("POST", "PUT", "DELETE"):
            return await self.app(scope, receive, send)
        limit = 11 * 1024 * 1024 if scope["path"] == "/api/v1/attachments" else 2 * 1024 * 1024
        data = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            data.extend(message.get("body", b""))
            if len(data) > limit:
                response = JSONResponse({"error": {"code": "REQUEST_TOO_LARGE", "message": "请求体超过允许大小"}}, status_code=413)
                return await response(scope, receive, send)
            if not message.get("more_body", False):
                break
        delivered = False

        async def bounded_receive():
            nonlocal delivered
            if delivered:
                return await receive()
            delivered = True
            return {"type": "http.request", "body": bytes(data), "more_body": False}

        return await self.app(scope, bounded_receive, send)
