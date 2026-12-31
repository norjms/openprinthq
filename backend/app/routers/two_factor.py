"""Two-factor sign-in: the pages where a person turns it on or off for their own login, and gets back in without their
phone, and what the hub's owners see and do about it on People (docs/sign-in.md).

/account/two-factor        the QR code for an authenticator app and its first code; then the recovery codes, once
/account/two-factor/lost   a password and a recovery code turn it off, before signing in

Setting it up, new recovery codes and turning it off need the password typed in the last 10 minutes. Like the password
pages, these are plain server-rendered HTML in the same look.
"""
import html
import logging

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import need
from ..clients import lldap_api
from ..clients.base import ApiError
from ..config import settings
from ..db import get_db
from ..jobs import event
from ..models import Event, User
from ..services import signin, two_factor
from ..services.teams import ONE_TEAM
from ..tenant import unscoped
from .account import _back, _client_allowed, _client_ip, _page, _signed_in_login

router = APIRouter()
log = logging.getLogger("hub.two_factor")

PAGE = "/account/two-factor"
LOST = PAGE + "/lost"
HUB = '<p class="back"><a href="/">Back to the hub</a></p>'
WAIT = "The sign-in service is not answering. Try again in a moment."
# Tries at the lost-phone page in 15 minutes: from one address, and for one login from everywhere.
FROM_HERE, FOR_LOGIN = (5, 15 * 60), (20, 15 * 60)


def _error(text: str) -> str:
    return f'<p class="error" role="alert">{html.escape(text)}</p>' if text else ""


def _none() -> HTMLResponse:
    return _page("<h1>Two-factor sign-in</h1><p>This hub can't ask for a code after your password. Whoever signs you in"
                 " may have a setting of their own for it.</p>" + HUB, 409)


def _waiting() -> HTMLResponse:
    return _page(f"<h1>Two-factor sign-in</h1>{_error(WAIT)}{HUB}", 503)


def _qr(text: str) -> str:
    import io

    import segno
    buf = io.BytesIO()
    segno.make(text, error="m").save(buf, kind="svg", scale=8, border=3, xmldecl=False, omitsize=True, dark="#000", light="#fff")
    return buf.getvalue().decode()


def _set_up(login: str, error: str = "") -> HTMLResponse:
    key, uri = two_factor.start(login)
    spaced = " ".join(key[i:i + 4] for i in range(0, len(key), 4))
    return _page(
        "<h1>Two-factor sign-in</h1>"
        "<p>After your password you also type a code from your phone. Someone who only has your password can't get in.</p>"
        f'<div class="two"><div class="qr" role="img" aria-label="QR code for an authenticator app">{_qr(uri)}</div>'
        f'<form method="post" action="{PAGE}" class="steps" autocomplete="off">'
        "<p><b>1.</b> Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or"
        " 1Password.</p>"
        f"<p>Can't scan it? Type this key into the app:<br><span class=\"key\">{html.escape(spaced)}</span></p>"
        '<label for="code"><span><b>2.</b> Type the 6 digits the app shows</span>'
        '<input id="code" name="code" class="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required'
        " autofocus></label>"
        f'{_error(error)}<button type="submit">Turn on</button></form></div>{HUB}',
        400 if error else 200, wide=True)


SHOW_ONCE = """<script>
const codes = [...document.querySelectorAll('.codes span')].map((e) => e.textContent).join('\\n') + '\\n';
document.getElementById('copy').onclick = async (e) => {
  try { await navigator.clipboard.writeText(codes); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Select them to copy'; }
};
document.getElementById('download').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([document.querySelector('.codes').dataset.head + '\\n\\n' + codes], { type: 'text/plain' }));
  a.download = 'openprinthq-recovery-codes.txt';
  a.click();
};
</script>"""


def _show_codes(login: str, codes: list[str], new: bool = False) -> HTMLResponse:
    title = "Your new recovery codes" if new else "Two-factor sign-in is on"
    before = " The ones you had before no longer work." if new else ""
    head = f"OpenPrintHQ recovery codes for {login} at {settings().public_url}"
    return _page(
        f"<h1>{title}</h1><p>Keep these recovery codes somewhere safe, but not on that phone. If you lose the phone, one of"
        f" them gets you back in. They are shown only once.{before}</p>"
        f'<div class="codes" data-head="{html.escape(head)}">' + "".join(f"<span>{c}</span>" for c in codes) + "</div>"
        '<div class="row"><button type="button" id="copy" class="ghost">Copy</button>'
        '<button type="button" id="download" class="ghost">Download</button>'
        f'<a class="button" href="/">I kept them</a></div>{SHOW_ONCE}')


def _is_on(since, note: str = "") -> HTMLResponse:
    day = f"{since:%B} {since.day}, {since.year}"
    return _page(
        f"<h1>Two-factor sign-in is on</h1>{_error(note)}<p>Since {day}. After your password you type the code your"
        " authenticator app shows.</p>"
        "<p>Lost your recovery codes? Make new ones: the old ones stop working.</p>"
        f'<form method="post" action="{PAGE}/codes"><button type="submit" class="ghost">Make new recovery codes</button></form>'
        "<p>New phone? Turn it off, then turn it on again with the new one.</p>"
        f'<form method="post" action="{PAGE}/off"><button type="submit" class="ghost">Turn off two-factor sign-in</button></form>'
        + HUB, 503 if note else 200)


class Here:
    """Who asks for one of these pages, and whether they typed their password lately."""

    def __init__(self, login: str, typed: bool, cookie: str | None):
        self.login, self.typed, self.cookie = login, typed, cookie


async def _typed(request: Request) -> bool:
    return bool(signin.one_sign_in() and request.session.get("uid")) and await signin.typed_lately(request)


def _here(request: Request, typed: bool = Depends(_typed), db: Session = Depends(get_db)) -> Here | HTMLResponse | RedirectResponse:
    with unscoped():
        user, login = _signed_in_login(request, db)
    if user is None:
        return RedirectResponse(f"/auth/login?next={PAGE}", status_code=303)
    if not login or not two_factor.available():
        return _none()
    return Here(login, typed, request.cookies.get(settings().signin_cookie))


def _password_first() -> RedirectResponse:
    return RedirectResponse(f"/auth/login?again=1&next={PAGE}", status_code=303)


def _write_down(db: Session, login: str, what: str, by: str) -> None:
    db.add(Event(team_id=ONE_TEAM, ref="team", message=f"{login}: two-factor sign-in {what}", level="info", actor=by))


@router.get(PAGE, include_in_schema=False)
def page(here=Depends(_here)):
    if not isinstance(here, Here):
        return here
    try:
        since = two_factor.people().get(here.login.lower())
        if since:
            return _is_on(since)
        return _set_up(here.login) if here.typed else _password_first()
    except (signin.Unavailable, two_factor.StartAgain):
        return _waiting()


@router.post(PAGE, include_in_schema=False)
def turn_on(code: str = Form(""), here=Depends(_here), db: Session = Depends(get_db)):
    if not isinstance(here, Here):
        return here
    if not here.typed:
        return _password_first()
    digits = "".join(ch for ch in code if ch.isdigit())
    try:
        two_factor.confirm(here.login, digits, here.cookie)
    except two_factor.StartAgain:                    # shown long ago, or sent twice
        return RedirectResponse(PAGE, status_code=303)
    except two_factor.WrongCode:
        try:
            return _set_up(here.login, "That code didn't work. Type the one the app shows now. If it keeps failing, check"
                                       " that the phone sets its clock by itself.")
        except (signin.Unavailable, two_factor.StartAgain):
            return _waiting()
    except signin.Unavailable:
        return _waiting()
    log.info("two-factor sign-in on for %s", here.login)
    with unscoped():
        codes = two_factor.new_codes(db, here.login)
        _write_down(db, here.login, "on", here.login)
        db.commit()
    return _show_codes(here.login, codes)


@router.post(PAGE + "/codes", include_in_schema=False)
def again(here=Depends(_here), db: Session = Depends(get_db)):
    if not isinstance(here, Here):
        return here
    if not here.typed:
        return _password_first()
    try:
        if here.login.lower() not in two_factor.people():
            return RedirectResponse(PAGE, status_code=303)
    except signin.Unavailable:
        return _waiting()
    with unscoped():
        codes = two_factor.new_codes(db, here.login)
        _write_down(db, here.login, "has new recovery codes", here.login)
        db.commit()
    return _show_codes(here.login, codes, new=True)


@router.post(PAGE + "/off", include_in_schema=False)
def turn_off(here=Depends(_here), db: Session = Depends(get_db)):
    if not isinstance(here, Here):
        return here
    if not here.typed:
        return _password_first()
    try:
        with unscoped():
            two_factor.turn_off(db, here.login)
            _write_down(db, here.login, "off", here.login)
            db.commit()
    except signin.Unavailable:
        return _waiting()
    log.info("two-factor sign-in off for %s", here.login)
    return _page("<h1>Two-factor sign-in is off</h1><p>Your password alone signs you in again. Your recovery codes no longer"
                 f' work.</p><p class="back"><a href="{PAGE}">Turn it on again</a> &middot; <a href="/">Back to the hub</a></p>')


# ---- Without the phone -----------------------------------------------------------------------------------------------

def _lost(login: str = "", error: str = "", status: int | None = None) -> HTMLResponse:
    return _page(
        "<h1>Lost your phone?</h1>"
        "<p>One of your recovery codes turns two-factor sign-in off for your login. Then sign in with your password and set"
        " it up again on the new phone.</p>"
        f'<form method="post" action="{LOST}" autocomplete="on">'
        f'<label for="login">Username<input id="login" name="login" type="text" maxlength="320" value="{html.escape(login)}"'
        ' autocomplete="username" autocapitalize="none" spellcheck="false" required></label>'
        '<label for="pw">Password<input id="pw" name="password" type="password" autocomplete="current-password" required></label>'
        '<label for="rc">Recovery code<input id="rc" name="code" type="text" maxlength="40" autocomplete="off"'
        ' autocapitalize="none" spellcheck="false" required></label>'
        f'{_error(error)}<button type="submit">Turn off and sign in</button></form>'
        "<p>No recovery code either? Ask an owner of the hub: they can turn it off for you on People.</p>" + _back(),
        status or (400 if error else 200))


@router.get(LOST, include_in_schema=False)
def lost_page():
    return _lost() if two_factor.available() else _none()


@router.post(LOST, include_in_schema=False)
def lost(request: Request, login: str = Form(""), password: str = Form(""), code: str = Form(""), db: Session = Depends(get_db)):
    if not two_factor.available():
        return _none()
    login = login.strip()[:320]
    if not _client_allowed(f"lost:{_client_ip(request)}", FROM_HERE) or not _client_allowed(f"lost-for:{login.lower()}", FOR_LOGIN):
        return _lost(login, "Too many tries. Wait 15 minutes and try again.", 429)
    ld = lldap_api.client()
    try:
        found = ld.user_by_email(login) if "@" in login else ld.user(login.lower())
        uid = (found or {}).get("id")
        right = bool(uid) and uid != getattr(ld, "bind_user", None) and ld.check_password(uid, password)
        with unscoped():
            if not right or not two_factor.is_code(db, uid, code):
                return _lost(login, "The username, the password or the recovery code is not right.")
            two_factor.turn_off(db, uid)
            _write_down(db, uid, "off, with a recovery code", uid)
            db.commit()
    except (ApiError, signin.Unavailable):
        return _lost(login, WAIT, 503)
    log.info("two-factor sign-in off for %s, with a recovery code", uid)
    return RedirectResponse("/auth/login", status_code=303)


# ---- People, for the hub's owners -------------------------------------------------------------------------------------

def an_owner(p=Depends(need("read"))):
    """Any owner, signed in as themselves, or the first owner's own key: the way back for an owner who lost their phone
    and their recovery codes is another owner."""
    if not p.get("platform_admin") and not (p.get("role") == "owner" and p.get("kind") == "user"):
        raise HTTPException(403, "only an owner can do this")
    return p


@router.get("/api/platform/two-factor")
def who_has_it(db: Session = Depends(get_db), p=Depends(an_owner)):
    """Who has two-factor sign-in on, by person, and since when."""
    if not two_factor.available():
        return {"available": False, "on": {}, "error": None}
    try:
        on = two_factor.people()
    except signin.Unavailable:
        return {"available": True, "on": {}, "error": WAIT}
    rows = db.execute(select(User.id, User.username)).all()
    return {"available": True, "error": None,
            "on": {str(i): on[n.lower()].isoformat() for i, n in rows if n and n.lower() in on}}


@router.delete("/api/platform/users/{user_id}/two-factor")
def owner_turns_it_off(user_id: int, db: Session = Depends(get_db), p=Depends(an_owner),
                       _: None = Depends(signin.recent("turn off two-factor sign-in for someone"))):
    """For someone who lost their phone and their recovery codes: their password alone signs them in again."""
    u = db.get(User, user_id)
    if not u or not u.username:
        raise HTTPException(404, "no one with a sign-in there")
    if not two_factor.available():
        raise HTTPException(404, "this hub has no two-factor sign-in")
    try:
        with unscoped():
            two_factor.turn_off(db, u.username)
        event(db, "team", f"{u.label}: two-factor sign-in off", actor=p.actor)
        db.commit()
    except signin.Unavailable:
        raise HTTPException(503, WAIT) from None
    log.info("two-factor sign-in off for %s, by an owner", u.username)
    return {"user_id": u.id, "on": False}
