"""The web pages' own calls under the phone API, for an app on a big screen that has a whole page of the hub
(docs/mobile-api.md, The web pages' own calls).

/api/mobile/v1/web/slicing/review is /api/slicing/review: the same handler, the same permission, the same answer. Only the
pages listed here are open this way. People, keys, connections and settings (ADMIN) are closed to every key, until the
person behind the key types their password for it (services/phone_admin.py). What signs in at another site with a password
of that site stays on the web.
"""
import re

PREFIX = "/api/mobile/v1/web/"
OPEN = re.compile(r"(models|files|images|products|designers|categories|inventory|filaments|prints|slicing|slicer|slice-results|printer-profiles|evidence)(/|$)")

ADMIN = re.compile(r"(team(?!/leave)|platform|connections|stores|ai|import-language|import-blocklist|keys|settings|apps/v1|brand/v1|crafts/v1"
                   r"|clip/v1/(keys|sites)|oauth/connections|actions|jobs|account/password-link"
                   r"|mobile/v1/(keys|devices|pairings|desktop/codes|desktop/computers|tv/approve))(/|$)")


class WebPages:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["path"].startswith(PREFIX):
            rest = scope["path"][len(PREFIX):]
            admin = bool(ADMIN.match(rest))
            if (admin or OPEN.match(rest)) and ".." not in rest.split("/"):
                path = "/api/" + rest
                scope = {**scope, "path": path, "raw_path": path.encode()}
                if admin:
                    scope["state"] = {**scope.get("state", {}), "admin_page": True}
        await self.app(scope, receive, send)
