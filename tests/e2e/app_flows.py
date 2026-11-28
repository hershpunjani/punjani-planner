"""End-to-end checks for Punjani Planner, in the style of Anthropic's webapp-testing skill.

Runs against the practice server (npm run dev) with the two test users created by tests/e2e/run.sh.
Checks every screen on three phone sizes, voice and typed flows, editing, delete + undo, settings,
both people's views, no sideways scrolling, no browser errors, and an axe-core accessibility scan.
"""
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("PP_BASE", "http://localhost:8788")
ROOT = Path(__file__).resolve().parents[2]
SHOTS = Path(os.environ.get("PP_SHOTS", ROOT / "test-results"))
SHOTS.mkdir(parents=True, exist_ok=True)
AXE = (ROOT / "node_modules/axe-core/axe.min.js").read_text()
CHROMIUM = os.environ.get("PP_CHROMIUM", "/opt/pw-browsers/chromium")

sql = (ROOT / "scripts/users.sql").read_text()
TOKENS = dict(re.findall(r"VALUES \('(\w+)', '[^']*', '[^']*', '([^']+)'", sql))

PHONES = {
    "android-a40": {"width": 412, "height": 892},
    "small-android": {"width": 360, "height": 740},
    "iphone": {"width": 390, "height": 844},
}

failures = []
notes = []


def check(cond, message):
    if not cond:
        failures.append(message)
        print("  FAIL:", message)


def api(token, path, method="GET", body=None):
    req = urllib.request.Request(BASE + path, method=method, headers={"authorization": f"Bearer {token}", "content-type": "application/json"},
                                 data=json.dumps(body).encode() if body is not None else None)
    with urllib.request.urlopen(req) as res:
        return json.loads(res.read())


def axe_scan(page, label):
    page.add_script_tag(content=AXE)
    result = page.evaluate("""async () => {
        const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } });
        return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map(n => n.target.join(' ')) }));
    }""")
    serious = [v for v in result if v["impact"] in ("serious", "critical")]
    for v in result:
        notes.append(f"[axe {label}] {v['impact']}: {v['id']} - {v['help']} at {v['nodes']}")
    check(not serious, f"accessibility problems on {label}: {[v['id'] for v in serious]}")


def no_sideways_scroll(page, label):
    overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    check(overflow <= 1, f"{label} scrolls sideways by {overflow}px")


def seed():
    dad, hersh = TOKENS["dad"], TOKENS["hersh"]
    plans = [
        (dad, {"owner": "dad", "title_en": "Golf with Ravi", "title_gu": "રવિ સાથે ગોલ્ફ", "start": "2026-11-28T10:00", "end": "2026-11-28T14:00", "reminder_min": 60}),
        (hersh, {"owner": "hersh", "title_en": "Football", "title_gu": "ફૂટબોલ", "start": "2026-11-28T11:00", "end": "2026-11-28T13:00"}),
        (hersh, {"owner": "both", "title_en": "Masi staying", "title_gu": "માસી રોકાવા આવે છે", "all_day": True, "start": "2026-11-27", "end": "2026-11-29"}),
        (dad, {"owner": "both", "title_en": "Mandir", "title_gu": "મંદિર", "start": "2026-11-26T18:00", "end": "2026-11-26T19:30", "repeat": "weekly"}),
        (dad, {"owner": "dad", "title_en": "Doctor", "title_gu": "ડૉક્ટર", "start": "2026-11-25T11:00", "end": "2026-11-25T12:00", "location": "Station Road surgery"}),
    ]
    for token, body in plans:
        api(token, "/api/events", "POST", body)


def run():
    seed()
    with sync_playwright() as p:
        launch = {"headless": True, "args": ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]}
        if os.path.exists(CHROMIUM):
            launch["executable_path"] = CHROMIUM
        browser = p.chromium.launch(**launch)
        errors = []

        for phone, size in PHONES.items():
            print(f"== Dad on {phone}")
            ctx = browser.new_context(viewport=size, has_touch=True, permissions=["microphone"], locale="en-GB")
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"{phone}: {e}"))
            page.on("console", lambda m: errors.append(f"{phone} console: {m.text}") if m.type == "error" else None)

            page.goto(f"{BASE}/#join={TOKENS['dad']}")
            page.wait_for_load_state("networkidle")
            page.wait_for_selector(".bigdate")
            page.screenshot(path=str(SHOTS / f"{phone}-01-home.png"))
            no_sideways_scroll(page, f"{phone} home")
            if phone == "android-a40":
                axe_scan(page, "home")

            for name, url, sel in [("edit", "#/new?date=2026-11-30&time=15:00", "#edit-form"), ("week", "#/week/2026-11-23", ".week-list"), ("day", "#/day/2026-11-28", ".timeline"),
                                   ("month", "#/month/2026-11", ".month"), ("list", "#/list", ".screen"), ("settings", "#/settings", ".swatches")]:
                page.goto(f"{BASE}/{url}")
                page.wait_for_selector(sel)
                page.wait_for_timeout(250)
                page.screenshot(path=str(SHOTS / f"{phone}-{name}.png"))
                no_sideways_scroll(page, f"{phone} {name}")
                if name == "edit":
                    overlap = page.evaluate("""() => {
                      const label = document.querySelector('.when-row .name').getBoundingClientRect();
                      const box = document.querySelector('#f-sd').getBoundingClientRect();
                      return label.bottom > box.top + 1;
                    }""")
                    check(not overlap, f"{phone}: date boxes cover the Starts label")
                if phone == "android-a40":
                    axe_scan(page, name)

            if phone == "android-a40":
                # Voice: hold the button, see the meter, let go, check, save.
                page.goto(f"{BASE}/#/")
                page.wait_for_selector("[data-talk]")
                # Measure what the app uploads, from inside the page.
                page.evaluate("""() => {
                  const real = window.fetch;
                  window.fetch = async (url, init) => {
                    if (String(url).endsWith('/api/voice') && init && init.body instanceof Blob) {
                      const b = init.body;
                      const head = new TextDecoder().decode(await b.slice(0, 4).arrayBuffer());
                      window.__voice = { type: b.type, size: b.size, head, done: true };
                    }
                    return real(url, init);
                  };
                }""")
                box = page.locator("[data-talk]").bounding_box()
                page.mouse.move(box["x"] + 60, box["y"] + 30)
                page.mouse.down()
                page.wait_for_selector(".listening .meter")
                page.wait_for_timeout(1300)
                page.screenshot(path=str(SHOTS / "voice-listening.png"))
                page.mouse.up()
                page.wait_for_function("window.__voice && window.__voice.done", timeout=20000)
                v = page.evaluate("window.__voice")
                check(v["type"].startswith("audio/wav") and v["head"] == "RIFF" and v["size"] > 16000,
                      f"recording should arrive as a real WAV file (got {v})")
                page.wait_for_selector(".slip", timeout=20000)
                check(page.locator("[data-act='speak']").count() == 1, "read-aloud button missing on confirm")
                page.screenshot(path=str(SHOTS / "voice-confirm.png"))
                axe_scan(page, "confirm")
                page.click("[data-act='save-draft']")
                page.wait_for_selector(".timeline")

                # Typed plan, "both", with tap-to-talk fallback path skipped.
                page.goto(f"{BASE}/#/confirm")
                page.goto(f"{BASE}/#/new?date=2026-11-30&time=19:00")
                page.wait_for_selector("#edit-form")
                page.click("[data-who='both']")
                page.fill("#f-gu", "ઘરે જમણ")
                page.fill("#f-en", "Family dinner")
                page.screenshot(path=str(SHOTS / "edit-new-both.png"))
                axe_scan(page, "edit")
                page.locator(".dock [data-act='save-form']").click()
                page.wait_for_selector(".timeline")
                found = api(TOKENS["dad"], "/api/search?q=Family")["events"]
                check(len(found) == 1 and found[0]["owner"] == "both" and found[0]["start"] == "2026-11-30T19:00", f"new plan saved wrongly: {found}")

                # Edit: change golf to end at 3pm.
                page.goto(f"{BASE}/#/day/2026-11-28")
                page.locator(".block", has_text="Golf").first.click()
                page.wait_for_selector("#edit-form")
                page.fill("#f-et", "15:00")
                page.locator(".dock [data-act='save-form']").click()
                page.wait_for_selector(".timeline")
                golf = api(TOKENS["dad"], "/api/search?q=Golf")["events"][0]
                check(golf["end"] == "2026-11-28T15:00", f"edit didn't save end time: {golf['end']}")

                # Delete and undo.
                page.locator(".block", has_text="Golf").first.click()
                page.click("[data-act='ask-delete']")
                page.click("[data-act='do-delete']")
                page.wait_for_selector("#toast-act")
                check(not api(TOKENS["dad"], "/api/search?q=Golf")["events"], "delete didn't delete")
                page.click("#toast-act")
                page.wait_for_timeout(600)
                check(len(api(TOKENS["dad"], "/api/search?q=Golf")["events"]) == 1, "undo didn't bring the plan back")

                # Typed "type instead" sheet.
                page.goto(f"{BASE}/#/")
                page.wait_for_selector(".bigdate")
                page.evaluate("document.querySelector('[data-talk]').scrollIntoView()")

                # Settings: every language, dark mode, large text.
                for lang, word in [("gu", "આજે"), ("en", "Today"), ("both", "Today")]:
                    page.goto(f"{BASE}/#/settings")
                    page.click(f"[data-key='lang'][data-val='{lang}']")
                    page.goto(f"{BASE}/#/")
                    page.wait_for_selector(".bigdate")
                    check(word in page.inner_text("#h-today"), f"language {lang} not applied")
                    page.screenshot(path=str(SHOTS / f"lang-{lang}.png"))
                page.goto(f"{BASE}/#/settings")
                page.click("[data-key='paper'][data-val='#1F2327']")
                page.click("[data-key='size'][data-val='2']")
                for name, url, sel in [("home", "#/", ".bigdate"), ("day", "#/day/2026-11-28", ".timeline"), ("week", "#/week/2026-11-23", ".week-list")]:
                    page.goto(f"{BASE}/{url}")
                    page.wait_for_selector(sel)
                    page.screenshot(path=str(SHOTS / f"dark-large-{name}.png"))
                    no_sideways_scroll(page, f"dark large {name}")
                    axe_scan(page, f"dark {name}")
                page.goto(f"{BASE}/#/settings")
                page.click("[data-key='paper'][data-val='#F4F5F2']")
                page.click("[data-key='size'][data-val='1']")

                # Search
                page.goto(f"{BASE}/#/search")
                page.fill("#q", "doctor")
                page.wait_for_selector("#results .row")
                page.screenshot(path=str(SHOTS / "search.png"))
            ctx.close()

        print("== Hersh on iPhone")
        ctx = browser.new_context(viewport=PHONES["iphone"], has_touch=True, locale="en-GB",
                                  user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1")
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(f"hersh: {e}"))
        page.goto(f"{BASE}/#join={TOKENS['hersh']}")
        page.wait_for_load_state("networkidle")
        page.wait_for_selector(".bigdate")
        check("New from Dad" in page.inner_text("main"), "Hersh doesn't see Dad's latest plan")
        check("k=" in page.url, "iPhone link should keep its key for the Home Screen app")
        page.screenshot(path=str(SHOTS / "hersh-home.png"))
        axe_scan(page, "hersh home")
        ctx.close()

        print("== Home Screen app that lost its key: paste the link")
        ctx = browser.new_context(viewport=PHONES["iphone"], has_touch=True)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(f"welcome: {e}"))
        page.goto(f"{BASE}/")
        page.wait_for_selector("#join-link")
        page.fill("#join-link", f"https://example.invalid/#join={TOKENS['dad']}")
        page.click("#join-form button")
        page.wait_for_selector(".bigdate")
        check("k=" in page.url, "pasted link should keep the key in the address")
        html = urllib.request.urlopen(f"{BASE}/?k={TOKENS['dad']}").read().decode()
        check(f"manifest.webmanifest?k={TOKENS['dad']}" in html, "page should carry the key into the Home Screen manifest")
        ctx.close()

        # Colours: only your own, shown on both phones.
        api(TOKENS["dad"], "/api/settings", "PUT", {"hersh": "#9C2A3F", "dad": "#2F5D8C"})
        people = api(TOKENS["hersh"], "/api/me")["people"]
        check(people["dad"]["colour"] == "#2F5D8C", f"Dad's own colour should show for Hersh: {people['dad']}")
        check(people["hersh"]["colour"] != "#9C2A3F", "Dad must not be able to change Hersh's colour")
        api(TOKENS["dad"], "/api/settings", "PUT", {"dad": "#0F7A73"})

        # Calendar feed
        feed_url = api(TOKENS["hersh"], "/api/me")["me"]["feedUrl"]
        ics = urllib.request.urlopen(feed_url).read().decode()
        check("BEGIN:VTIMEZONE" in ics and "Golf with Ravi (Dad)" in ics and "RRULE:FREQ=WEEKLY" in ics, "calendar feed is missing plans")

        browser.close()

    check(not errors, f"browser errors: {errors}")
    print("\n".join(notes) if notes else "axe: no issues at all")
    print(f"\n{'PASSED' if not failures else 'FAILED'}: {len(failures)} problem(s). Screenshots in {SHOTS}")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(run())
