"""Select an article image from its publisher or a curated technical source."""

from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from http.client import HTTPException
import json
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from api.problem_agent import PublicHTTPSConnection

PUBLISHERS = {"github.blog", "openai.com", "huggingface.co", "blog.google", "simonwillison.net",
              "www.infoq.com", "latent.space", "www.latent.space", "devblogs.microsoft.com",
              "microsoft.github.io", "kubernetes.io", "docs.docker.com", "legacy.reactjs.org"}
GENERIC = ("default", "fallback", "placeholder", "site-logo", "favicon", "og-logo")
CLASSIC_IMAGES = json.loads(Path(__file__).with_name("daily_classic_images.json").read_text(encoding="utf-8"))
ARTICLE_IMAGES = {
    "7758c04a629331bf": {
        "image_url": "https://images.ctfassets.net/kftzwdyauwt9/1Vvl8uwapXZthgt742dVFs/627a21d7b0a87c8aaae3250ffb45b97f/kepler-tess-orange-marker-dark.png?w=1200&fm=webp",
        "image_credit": "OpenAI / NASA TESS",
    },
    "0b260d07579db847": {
        "image_url": "https://static.simonwillison.net/static/2026/fable-class.webp",
        "image_credit": "Simon Willison",
    },
    "b0689cf87ab570a4": {
        "image_url": "https://images.ctfassets.net/kftzwdyauwt9/5K7gFDr3r8vgjdIcsW6RVY/aba5325ce7902e5d1499b907f8e78f0b/shirudo-partner-logos-landscape-2x.png?w=1200&fm=webp",
        "image_credit": "OpenAI / Cisco",
    },
}


class SocialImages(HTMLParser):
    def __init__(self):
        super().__init__()
        self.images = {}

    def handle_starttag(self, tag, attrs):
        if tag != "meta":
            return
        values = dict(attrs)
        name = values.get("property") or values.get("name")
        content = values.get("content")
        if name in {"og:image", "og:image:secure_url", "twitter:image", "twitter:image:src"} and content:
            self.images.setdefault(name, content)


def https_image(url):
    parts = urlsplit(url)
    return (parts.scheme == "https" and parts.hostname is not None and parts.username is None
            and parts.port in {None, 443} and len(url) <= 1800
            and not any(part in parts.path.lower() for part in GENERIC))


def find_publisher_image(url):
    target = urlsplit(url)
    if target.scheme != "https" or target.hostname not in PUBLISHERS or target.username is not None or target.port not in {None, 443}:
        return None
    client = PublicHTTPSConnection(target.hostname, timeout=7)
    try:
        path = target.path or "/"
        if target.hostname == "openai.com" and path.startswith("/index/"):
            path = path.rstrip("/") + "/"
        client.request("GET", path, headers={"User-Agent": "TorchCodeDaily/1.0", "Accept": "text/html"})
        response = client.getresponse()
        if response.status != 200 or "text/html" not in response.getheader("Content-Type", ""):
            return None
        parser = SocialImages()
        parser.feed(response.read(420_000).decode("utf-8", errors="replace"))
        for field in ("og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"):
            if value := parser.images.get(field):
                candidate = urljoin(url, value)
                if https_image(candidate):
                    return candidate
    except (OSError, HTTPException, ValueError):
        return None
    finally:
        client.close()
    return None


def article_image(article):
    if article["section"] == "classic":
        source_id = str(article.get("source_id") or "")
        classic_key = str(article.get("classic_key") or "")
        base_id = source_id.split("--", 1)[0]
        return CLASSIC_IMAGES.get(source_id) or CLASSIC_IMAGES.get(classic_key) or CLASSIC_IMAGES.get(base_id) or {}
    preferred = ARTICLE_IMAGES.get(article["source_id"])
    if preferred:
        return preferred
    try:
        image = find_publisher_image(article["url"])
    except ValueError:
        image = None
    return {"image_url": image, "image_credit": article["source"]} if image else {}


def enrich_article_images(articles, *, section=None):
    def enrich(article):
        if section is not None and article["section"] != section:
            return article
        metadata = article_image(article)
        if article["section"] == "classic":
            article = {key: value for key, value in article.items() if key != "illustration"}
        return {**article, **metadata}

    with ThreadPoolExecutor(max_workers=8) as workers:
        return list(workers.map(enrich, articles))


def backfill_article_images(store, *, section=None):
    with store.connection() as database:
        rows = database.execute("SELECT issue_date, articles_json FROM daily_issues ORDER BY issue_date DESC").fetchall()
    updated = 0
    for row in rows:
        articles = json.loads(row["articles_json"])
        enriched = enrich_article_images(articles, section=section)
        if enriched == articles:
            continue
        with store.connection() as database:
            updated += database.execute("UPDATE daily_issues SET articles_json = ? WHERE issue_date = ? AND articles_json = ?",
                                        (json.dumps(enriched, ensure_ascii=False), row["issue_date"], row["articles_json"])).rowcount
    return updated
