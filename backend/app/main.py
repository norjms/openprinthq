import logging
import re
from pathlib import Path
from urllib.parse import quote

from fastapi import Depends, FastAPI, Request
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware

from .clients.base import ApiError, said
from .services.connections import NotConnected
from .config import settings
from .db import init_db
from . import auth
from .services import installation, signin, web_pages
from .routers import account, catalog, ops, sourcing, slicing, mcp, oauth, teams, farm, quotes, plugin, mobile, mobile_control, phone_pages, plates, manual_orders, clipper, setup, nav, crafts, machines, apps, brand, shares, filament_mapping, updates, loose_files, mobile_library, mobile_farm, mobile_print, mobile_shop, mobile_setup, desktop, two_factor
from .routers import push as push_router
from .routers import alerts as alerts_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

# The list of API calls is for people who are signed in (api_docs below), like everything else.
app = FastAPI(title="OpenPrintHQ", version="1.0.0", docs_url=None, redoc_url=None, openapi_url=None)
# Read from the bottom up: the session cookie is opened first, then OneSignIn forgets it unless it is valid now.
app.add_middleware(signin.OneSignIn)
app.add_middleware(signin.NoStore)
# How long someone stays signed in is not this cookie's to say (services/signin.py). It lasts as long as the longest
# sign-in can, "Keep me signed in".
app.add_middleware(SessionMiddleware, secret_key=settings().session_secret, session_cookie="ahub",
                   max_age=60 * 60 * 24 * 30, same_site="lax", https_only=settings().public_url.startswith("https"))
app.add_middleware(web_pages.WebPages)
app.include_router(auth.router)
app.include_router(account.router)       # /account/password/<token>, a one-time page
app.include_router(two_factor.router)    # /account/two-factor, and who has it on People
app.include_router(setup.router)         # first-run setup, /api/setup/v1 (docs/setup-api.md)
app.include_router(catalog.router)
app.include_router(ops.router)
app.include_router(sourcing.router)
app.include_router(slicing.router)
app.include_router(mcp.router)
app.include_router(oauth.router)
app.include_router(teams.router)
app.include_router(shares.router)     # shared folders for OrcaSlicer in the browser
app.include_router(filament_mapping.router)   # before farm: /api/farm/jobs/{id}/filament
app.include_router(push_router.router)
app.include_router(alerts_router.router)   # before farm: /api/farm/jobs/{id}/move
app.include_router(loose_files.router)   # the farm's files beside the models
app.include_router(farm.router)
app.include_router(plates.router)
app.include_router(manual_orders.router)
app.include_router(quotes.router)
app.include_router(plugin.router)
app.include_router(mobile.router)
app.include_router(mobile_control.router)
app.include_router(mobile_setup.router)
app.include_router(mobile_shop.router)
app.include_router(mobile_print.router)     # before mobile_farm: /prints/last
app.include_router(mobile_library.router)
app.include_router(mobile_farm.router)
app.include_router(desktop.router)       # the desktop app (docs/desktop-app.md)
app.include_router(desktop.pages)        # /auth/computer: the hub's pages in the desktop app
app.include_router(clipper.router)        # browser add-on: add a model by URL, send files
app.include_router(nav.router)            # the sidebar as data, shared with the farm
app.include_router(crafts.router)         # crafts the installation shows tools for (docs/crafts.md)
app.include_router(machines.router)       # lasers and UV printers (docs/machines.md)
app.include_router(apps.router)           # desktop apps the installer runs (docs/apps.md)
app.include_router(updates.router)        # release train and automatic updates (docs/updates.md)
app.include_router(brand.router)          # the shop's own logo (docs/brand.md)
app.include_router(phone_pages.pages)   # /pair, /get-app, /.well-known app links (public)

STATIC = Path(__file__).resolve().parent.parent / "static"


@app.exception_handler(NotConnected)
async def _not_connected(request: Request, exc: NotConnected):
    """A button for something that is not connected says so, instead of failing without a word."""
    return JSONResponse({"detail": str(exc)}, status_code=409)


@app.exception_handler(ApiError)
async def _outside(request: Request, exc: ApiError):
    """A connected program that is down or says no: which one, and what it said."""
    name = {"inventree": "InvenTree", "woocommerce": "WooCommerce", "openprinthq": "The farm"}.get(exc.service, str(exc.service).capitalize())
    logging.getLogger("hub").warning("%s %s: %s", request.method, request.url.path, exc)
    return JSONResponse({"detail": f"{name} does not answer" if exc.status is None or exc.status in (502, 503, 504) else f"{name} said: {said(exc)[:300]}"},
                        status_code=502)


@app.on_event("startup")
def _startup():
    Path(settings().data_dir).mkdir(parents=True, exist_ok=True)
    init_db()
    installation.warn_example_secret()


if (STATIC / "_app").exists():
    app.mount("/_app", StaticFiles(directory=STATIC / "_app"), name="app-assets")


# Pages that moved when the sidebar was regrouped (People, Devices, printer profiles under Slicing). Old links,
# bookmarks and QR codes keep working; the query string is kept (a TV's /tv?code=... still fills in its code).
MOVED = {"team": "/people", "platform": "/people?view=hub", "add-on": "/devices", "tv": "/devices",
         "printers": "/slicing?tab=printers"}


def moved(path: str, query: str) -> str | None:
    project = re.fullmatch(r"projects(?:/(\d{1,12}))?", path.strip("/"))
    if project:         # the desktop app opens a project here; projects are the farm's (OPHQ-365)
        return "/apps/farm/app/projects" + (f"?project={project[1]}" if project[1] else "")
    target = MOVED.get(path.strip("/"))
    if target is None:
        return None
    if query:
        target += ("&" if "?" in target else "?") + query
    return target


@app.get("/api/openapi.json", include_in_schema=False)
def api_schema(_=Depends(auth.current)):
    return JSONResponse(app.openapi(), headers={"Cache-Control": "no-store"})


@app.get("/api/docs", include_in_schema=False)
def api_docs(request: Request):
    if not request.session.get("uid") and not settings().dev_auth_bypass:
        return RedirectResponse("/auth/login?next=/api/docs")
    # The viewer is in the hub (frontend/tools/api-viewer.js): the page opens without the internet too.
    return get_swagger_ui_html(openapi_url="/api/openapi.json", title="OpenPrintHQ API", swagger_favicon_url="/favicon.svg",
                               swagger_js_url="/api-viewer/swagger-ui-bundle.js", swagger_css_url="/api-viewer/swagger-ui.css")


@app.get("/{path:path}", include_in_schema=False)
def spa(path: str, request: Request):
    if path.startswith(("api/", "media/", "hooks/", "public/", "auth/")):
        return JSONResponse({"detail": "not found"}, status_code=404)
    target = moved(path, request.url.query)
    if target:
        return RedirectResponse(target, status_code=302 if target.startswith("/apps/") else 301)
    # Only files inside STATIC. The path is whatever the browser sent: it can hold "..", and a second slash at the start
    # ("//etc/passwd") makes it absolute, which would take the place of STATIC.
    f = (STATIC / path).resolve()
    index = STATIC / "index.html"
    # The page itself is for people who are signed in, however its address is written.
    if path and f.is_relative_to(STATIC.resolve()) and f.is_file() and f != index.resolve():
        if path.startswith("theme/"):    # shared look for the supporting apps; fonts are also used by the sign-in pages
            return FileResponse(f, headers={"Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300"})
        return FileResponse(f)
    if path != "setup" and not settings().dev_auth_bypass:
        if not installation.state()["setup_complete"]:
            return RedirectResponse("/setup")      # a new hub opens on its first-run page
    setting_up = path == "setup" and not installation.state()["setup_complete"]
    if (not request.session.get("uid") and not settings().dev_auth_bypass
            and not path.startswith("invite/") and not setting_up):
        # Back to the page they asked for, with what it was asked to show.
        query = f"?{request.url.query}" if request.url.query else ""
        return RedirectResponse(f"/auth/login?next={quote(f'/{path}{query}', safe='')}",
                                headers={"Cache-Control": "no-store"})
    if index.exists():
        # Not kept by the browser, so the Back button after signing out asks the hub, which asks to sign in.
        return FileResponse(index, headers={"Cache-Control": "no-store"})
    return JSONResponse({"detail": "frontend not built"}, status_code=503)
