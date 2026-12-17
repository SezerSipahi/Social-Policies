"""Generate the calendar subscription from the site's published HTML."""

import re
import sys
import unicodedata
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path


SITE = "https://sezersipahi.github.io/Social-Policies/"
CALENDAR = "Uşak 2027 Sosyal Politika Takvimi"


class PlanParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.months = []
        self.days = []
        self.month = None
        self.day = None
        self.in_date_list = False
        self.capture = None
        self.text = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        classes = attrs.get("class", "").split()
        if tag == "article" and "month" in classes:
            self.month = {"id": attrs["id"], "name": "", "items": []}
        if tag == "ul" and "date-list" in classes:
            self.in_date_list = True
        if self.in_date_list and tag == "time":
            start = date.fromisoformat(attrs["datetime"])
            end = date.fromisoformat(attrs.get("data-through", attrs["datetime"]))
            self.day = {"start": start, "end": end, "title": ""}
        if (self.month and tag in ("h4", "li")) or (self.day and tag == "span"):
            self.capture = tag
            self.text = []

    def handle_data(self, text):
        if self.capture:
            self.text.append(text)

    def handle_endtag(self, tag):
        if tag == self.capture:
            content = " ".join("".join(self.text).split())
            if tag == "h4":
                self.month["name"] = content
            elif tag == "li":
                self.month["items"].append(content)
            else:
                self.day["title"] = content
            self.capture = None
        if tag == "article" and self.month:
            self.months.append(self.month)
            self.month = None
        if self.in_date_list and tag == "li" and self.day:
            self.days.append(self.day)
            self.day = None
        if self.in_date_list and tag == "ul":
            self.in_date_list = False


def slug(text):
    text = unicodedata.normalize("NFKD", text.casefold().replace("ı", "i"))
    return re.sub(r"[^a-z0-9]+", "-", text.encode("ascii", "ignore").decode()).strip("-")


def escape(text):
    return text.replace("\\", "\\\\").replace("\n", "\\n").replace(";", "\\;").replace(",", "\\,")


def fold(line):
    chunks = [bytearray()]
    for character in line:
        encoded = character.encode("utf-8")
        if len(chunks[-1]) + len(encoded) > 75:
            chunks.append(bytearray(b" "))
        chunks[-1].extend(encoded)
    return b"\r\n".join(chunks)


def events(plan):
    if len(plan.months) != 12 or not plan.days:
        raise ValueError("2027 takviminde 12 ay ve önemli günler bulunmalı.")

    for index, month in enumerate(plan.months, 1):
        if not month["name"] or not month["items"]:
            raise ValueError(f"Eksik faaliyet planı: {month['id']}")
        start = date(2027, index, 1)
        details = "Ay başı hatırlatması\n" + "\n".join(f"• {item}" for item in month["items"])
        yield (start, start, f"2027-plan-{month['id']}", f"{month['name']} faaliyet hatırlatması", details, SITE + f"#{month['id']}")

    for day in plan.days:
        start, end, title = day["start"], day["end"], day["title"]
        if not title or start.year != 2027 or end < start:
            raise ValueError(f"Geçersiz önemli gün: {day}")
        yield (start, end, "2027-" + slug(title), title, "Uşak 2027 Sosyal Politika Planı · Önemli günler", SITE + "#onemli-gunler")


def build(path):
    plan = PlanParser()
    plan.feed(path.read_text(encoding="utf-8"))
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Usak 2027//Sosyal Politika Takvimi//TR", "CALSCALE:GREGORIAN",
             "METHOD:PUBLISH", f"X-WR-CALNAME:{escape(CALENDAR)}"]
    seen = set()
    for start, end, uid, title, details, url in sorted(events(plan)):
        if uid in seen:
            raise ValueError(f"Tekrarlanan takvim kaydı: {uid}")
        seen.add(uid)
        lines.extend(["BEGIN:VEVENT", f"UID:{uid}@sezersipahi.github.io", f"DTSTAMP:{timestamp}",
                      f"DTSTART;VALUE=DATE:{start:%Y%m%d}", f"DTEND;VALUE=DATE:{end + timedelta(days=1):%Y%m%d}",
                      f"SUMMARY:{escape(title)}", f"DESCRIPTION:{escape(details)}", f"URL:{url}", "TRANSP:TRANSPARENT", "END:VEVENT"])
    lines.append("END:VCALENDAR")
    return b"\r\n".join(map(fold, lines)) + b"\r\n"


if __name__ == "__main__":
    Path(sys.argv[2]).write_bytes(build(Path(sys.argv[1])))
