All Tender Dashboard API endpoints use **`GET`**. With the default settings, the base address is `http://localhost:5000`.

| Endpoint | What it returns |
|---|---|
| [`/api/health`](http://localhost:5000/api/health) | Server status and number of configured scrapers |
| [`/api/scrapers`](http://localhost:5000/api/scrapers) | Configured source IDs and display names |
| [`/api/scrape/all`](http://localhost:5000/api/scrape/all) | Results grouped by source, plus any source errors. Reuses recent cached results. |
| [`/api/scrape/all?force=true`](http://localhost:5000/api/scrape/all?force=true) | Forces a fresh scan of every source |
| [`/api/scrape/bdjobs`](http://localhost:5000/api/scrape/bdjobs) | Scans one source or reuses its recent cached results. Add `?force=true` for a fresh scan. |
| [`/api/data/bdjobs`](http://localhost:5000/api/data/bdjobs) | Reads one source’s cached results without running a scan |
| [`/api/stats`](http://localhost:5000/api/stats) | Cached tender counts and last update time per source |
| [`/api/export/json`](http://localhost:5000/api/export/json) | All cached tenders as JSON |
| [`/api/export/csv`](http://localhost:5000/api/export/csv) | All cached tenders as CSV text inside a JSON response |

Replace `bdjobs` with any ID from `/api/scrapers`. The bundled IDs are `bdjobs`, `care`, `pksf`, `bppa`, `worldbank`, and `undp`. Run a scan before exporting to populate the cache.

The dashboard opens at [`/`](http://localhost:5000/). `/api` on its own has no route.
