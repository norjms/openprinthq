"""The web pages' own calls under the phone API, for an app on a big screen that has a whole page of the hub
(docs/mobile-api.md, The web pages' own calls).

/api/mobile/v1/web/slicing/review is /api/slicing/review: the same handler, the same permission, the same answer. Only the
pages listed here are open this way. People, keys, connections and settings are not: some of their steps ask for the
password on the web, which a key can't give.
"""
import re

PREFIX = "/api/mobile/v1/web/"
OPEN = re.compile(r"(models|files|images|products|designers|categories|inventory|filaments|prints|slicing|slicer|slice-results|printer-profiles|evidence)(/|$)")


class WebPages:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["path"].startswith(PREFIX):
            rest = scope["path"][len(PREFIX):]
            if OPEN.match(rest) and ".." not in rest.split("/"):
                path = "/api/" + rest
                scope = {**scope, "path": path, "raw_path": path.encode()}
        await self.app(scope, receive, send)
