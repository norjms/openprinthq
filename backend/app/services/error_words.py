"""Splitting a maker's error text into a title, a detail and what to do. Standard library only: the hub and
tools/build_printer_errors.py both use it, so a refreshed text reads the same as the shipped one."""
import re

DO = re.compile(r"^(?:then\s+)?(?:please|check|try|clean|replace|restart|wait|reinstall|make sure|ensure|click|press|remove|"
                r"insert|you can|contact|unplug|turn|power|open|close|reconnect|update)\b", re.I)
CUT = re.compile(r"(?<=[.!?])\s+(?=[A-Z\"“(])|;\s+(?=please\b)|,\s+(?=please\s+(?:check|clean|replace|try|make|confirm|update)\b)", re.I)


def clean(s) -> str:
    s = re.sub(r"\s*\uff0c\s*", ", ", re.sub(r"\s*\u3002\s*", ". ", str(s or "")))      # some of Bambu's have Chinese , and .
    return re.sub(r"\s+", " ", s).strip()


def split(text: str) -> tuple[str, str, str]:
    """"X is wrong; please check Y." is a title ("X is wrong") and what to do ("Please check Y.")."""
    parts = [p.strip() for p in CUT.split(clean(text)) if p and p.strip()]
    if not parts:
        return "", "", ""
    up = [p[:1].upper() + p[1:] for p in parts]
    return up[0].rstrip(".;, "), " ".join(p for p in up[1:] if not DO.match(p)), " ".join(p for p in up[1:] if DO.match(p))
