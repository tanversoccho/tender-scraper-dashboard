# backend/scrapers/bdjobs.py

import time
import random
from datetime import datetime

# curl_cffi mimics Chrome's TLS fingerprint — needed for some GCS endpoints
# and any future BDJobs API calls. Fall back to requests if not installed.
try:
    from curl_cffi import requests
except ImportError:
    import requests  # graceful fallback

from scrapers import register_scraper


@register_scraper('bdjobs', display_name='BD Jobs')
class BDJobsScraper:

    # The static JSON file the BDJobs homepage loads to render tenders.
    # This is a public Google Cloud Storage object — no auth needed.
    TENDER_JSON_URL = (
            "https://storage.googleapis.com/"
            "bdjobs-home-static/Tender_V1.json"
            )

    def __init__(self):
        self.headers = {
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/120.0.0.0 Safari/537.36"
                    ),
                "Accept": "application/json, */*",
                "Accept-Language": "en-US,en;q=0.9",
                "Referer": "https://bdjobs.com/h/",
                }

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------
    @staticmethod
    def _fix_url(url):
        """Turn protocol-relative URLs (//foo) into https://foo."""
        if not url:
            return ""
        if url.startswith("//"):
            return "https:" + url
        return url

    @staticmethod
    def _normalize_deadline(raw):
        """
        BDJobs gives ISO strings like '2026-09-30T00:00:00'.
        Return 'YYYY-MM-DD' for consistency with the rest of the project.
        """
        if not raw:
            return None
        try:
            return datetime.fromisoformat(raw).strftime("%Y-%m-%d")
        except (ValueError, TypeError):
            return raw  # return as-is if parsing fails

    @staticmethod
    def _normalize_posted(raw):
        if not raw:
            return datetime.now().strftime("%Y-%m-%d")
        try:
            return datetime.fromisoformat(raw).strftime("%Y-%m-%d")
        except (ValueError, TypeError):
            return raw

    # ------------------------------------------------------------------
    # Main scrape
    # ------------------------------------------------------------------
    def scrape(self):
        """Scrape BDJobs tenders from the public JSON feed."""
        try:
            print("🔍 Scraping BDJobs (JSON feed)...")

            # Cache-buster so GCS doesn't serve a stale copy
            params = {"params": int(time.time() * 1000) + random.randint(0, 9999)}

            # Build kwargs — impersonate only works with curl_cffi
            kwargs = {
                    "headers": self.headers,
                    "params": params,
                    "timeout": 30,
                    }
            if requests.__name__ == "curl_cffi.requests":
                kwargs["impersonate"] = "chrome120"

            resp = requests.get(self.TENDER_JSON_URL, **kwargs)
            resp.raise_for_status()

            data = resp.json()

            if not isinstance(data, list):
                print(f"❌ Unexpected JSON shape: {type(data).__name__}")
                return []

            print(f"📦 Got {len(data)} companies from JSON")

            tenders = []

            for company in data:
                org_obj = company.get("CompanyName") or {}
                org_en = (org_obj.get("En") or "").strip()
                org_bn = (org_obj.get("Bn") or "").strip()

                logo = self._fix_url(company.get("TdLogoSource") or "")
                if not logo:
                    logo = "https://via.placeholder.com/60x60?text=BD"

                deadline = self._normalize_deadline(company.get("Deadline"))
                posted = self._normalize_posted(company.get("PublishedOn"))

                # One company can have MULTIPLE tenders — flatten them.
                for tender in company.get("Tenders") or []:
                    titles = tender.get("Titles") or {}
                    title_en = (titles.get("En") or "").strip()
                    title_bn = (titles.get("Bn") or "").strip()
                    link = self._fix_url((tender.get("Link") or "").strip())

                    if not title_en or not link:
                        continue

                    tenders.append({
                        "id": len(tenders) + 1,
                        "organization": org_en or "Unknown",
                        "organization_bn": org_bn,
                        "title": title_en,
                        "title_bn": title_bn,
                        "link": link,
                        "logo": logo,
                        "deadline": deadline,
                        "posted": posted,
                        "source": "bdjobs",
                        })

            print(f"✅ Scraped {len(tenders)} tenders from BDJobs")
            return tenders

        except Exception as e:
            print(f"❌ Error scraping BDJobs: {e}")
            return []

    # ------------------------------------------------------------------
    # Kept for backward compatibility with the registry
    # ------------------------------------------------------------------
    def get_sample_data(self):
        return []


if __name__ == "__main__":
    scraper = BDJobsScraper()
    results = scraper.scrape()

    for r in results[:10]:
        print(r)
