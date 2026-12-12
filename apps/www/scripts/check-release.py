"""Check a locally started Next.js build. Contact cases stop before delivery."""

import argparse
import http.client
import json
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlsplit
from xml.etree import ElementTree

CANONICAL = "https://www.meloschool.com"
TITLES = {
    "/": "School management software",
    "/features": "Features",
    "/pricing": "Pricing",
    "/result-week": "Result Week Workflows",
    "/contact": "Request a demo",
}
REDIRECTS = {
    "/about": "/features",
    "/academics": "/features",
    "/admissions": "/pricing",
    "/fees": "/pricing",
    "/visit": "/contact",
}


def request(path, status=200, payload=None):
    connection = http.client.HTTPConnection("127.0.0.1", args.port, timeout=10)
    try:
        if payload is None:
            connection.request("GET", path, headers={"User-Agent": "Googlebot"})
        else:
            connection.request("POST", path, json.dumps(payload), {"Content-Type": "application/json"})
        response = connection.getresponse()
        assert response.status == status, (path, response.status, status)
        return response.headers, response.read()
    finally:
        connection.close()


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.html = request(path)[1].decode()
        self.tags = []
        self.feed(self.html)

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    def find(self, tag, **attrs):
        return [found for name, found in self.tags if name == tag and all(found.get(k) == v for k, v in attrs.items())]

    def meta(self, name, key="name"):
        return [m["content"] for m in self.find("meta", **{key: name})]

    def assert_indexing(self, indexable):
        for name in ("robots", "googlebot"):
            content, = self.meta(name)
            directives = set(content.split(", "))
            assert ("index" in directives, "noindex" in directives) == (indexable, not indexable), content


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, required=True)
parser.add_argument("--non-production", action="store_true", help="Expect noindex on the live pages.")
args = parser.parse_args()

pages = {path: Page(path) for path in TITLES}
descriptions = set()
for path, title in TITLES.items():
    page = pages[path]
    url = f"{CANONICAL}{path.rstrip('/')}"
    share_title = f"{title} — Melo"
    assert f"<title>{share_title}</title>" in page.html, path
    assert [a["href"] for a in page.find("link", rel="canonical")] == [url], path
    assert page.meta("og:url", "property") == [url], path
    assert page.meta("og:title", "property") == page.meta("twitter:title") == [share_title], path
    description, = page.meta("description")
    assert description and description not in descriptions, path
    descriptions.add(description)
    assert page.meta("og:description", "property") == page.meta("twitter:description") == [description], path
    assert page.meta("og:image", "property") == page.meta("twitter:image") == [f"{CANONICAL}/og-image.png"], path
    page.assert_indexing(not args.non_production)

home = pages["/"].html
schema = json.loads(home.split('<script type="application/ld+json">', 1)[1].split("</script>", 1)[0])
assert (schema["@context"], schema["@type"], schema["name"], schema["url"]) == (
    "https://schema.org", "SoftwareApplication", "Melo", f"{CANONICAL}/",
)
assert 'href="#what-melo-does"' in home and 'href="/pricing"' in home

archive = Page("/old")
archive.assert_indexing(False)
assert "Archived homepage." in archive.html
assert 'href="/">Go to the current Melo site</a>' in archive.html
assert not archive.find("form") and not archive.find("script", type="application/ld+json")
assert not archive.find("link", rel="canonical")
assert "/media/platform-reveal.mp4" in archive.html and "/media/platform-reveal.mp4" not in home

robots = request("/robots.txt")[1].decode().splitlines()
assert "Allow: /" in robots and "Disallow: /old" not in robots
assert [line for line in robots if line.startswith("Sitemap:")] == (
    [] if args.non_production else [f"Sitemap: {CANONICAL}/sitemap.xml"]
)
sitemap = ElementTree.fromstring(request("/sitemap.xml")[1])
locations = [loc.text for loc in sitemap.findall("{*}url/{*}loc")]
assert locations == ([] if args.non_production else [f"{CANONICAL}{path}" for path in TITLES]), locations
for old, current in REDIRECTS.items():
    assert request(old, 308)[0]["Location"] == current
assert request("/og-image.png")[0].get_content_type() == "image/png"

pricing = pages["/pricing"]
for copy in ("₦2,000", "per active student per term", "₦5,000", "per active student per year", "School Direct",
             "Melo Managed Collections", "Managed Collections is in pilot", "1%, capped at ₦500"):
    assert copy in pricing.html, copy
assert len(pricing.find("details")) == 3

for path in ("/contact", "/result-week"):
    contact = pages[path]
    assert len(contact.find("form", method="post")) == 1, path
    assert "To request a walkthrough, contact Melo by WhatsApp, phone, or email below." in contact.html, path
    for prefix in ("https://wa.me/", "tel:", "mailto:"):
        assert any(link.get("href", "").startswith(prefix) for link in contact.find("a")), (path, prefix)
result_week = pages["/result-week"]
assert result_week.find("section", id="book-walkthrough")
whatsapp_links = [link["href"] for link in result_week.find("a") if link.get("href", "").startswith("https://wa.me/")]
assert any("result-week walkthrough" in parse_qs(urlsplit(url).query)["text"][0] for url in whatsapp_links)
assert json.loads(request("/api/contact", 400, {})[1])["success"] is False
spam = {"name": "Test Lead", "school": "Test School", "email": "lead@example.test", "website": "bot"}
assert json.loads(request("/api/contact", 200, spam)[1]) == {"success": True}

print(f"Verified {'non-production' if args.non_production else 'indexable'} build over loopback.")
