# Tender Dashboard v2.0

The React dashboard and Node.js scraper run together on port 5000. The app includes the existing dashboard and export screen.

## Run on Windows

Extract the ZIP. Open PowerShell in the extracted `Tender-Node-App` folder. Use Node.js 22 or newer.

```powershell
npm ci
npm run install-browser
npm start
```

Open [http://localhost:5000](http://localhost:5000). If the previous backend is already running on that port, stop it first. After initial setup, run `npm start` to launch the app again. The ZIP includes the production build. Run `npm run build` after changing the React source.

For frontend development, leave `npm start` running and use `npm run dev:frontend` in a second terminal. Open the address printed by React. The development server proxies API calls to port 5000.

## Add a tender source

Edit `backend/sources.json`. Add a comma after the last entry and paste a public tender listing URL before the closing bracket.

```json
"https://example.org/procurement/notices"
```

Refresh the dashboard to start another scan. The server reloads the source list on each request. Plain URLs use the link title and address to identify likely notices. Add CSS selectors in the same configuration file for generic link labels or fields such as deadlines. Existing entries show how to configure HTML tables and JSON feeds.

All scraping runs through `backend/scraper.js`. The API uses an in-memory cache and reports per-source failures in the `errors` field of `/api/scrape/all`. The dashboard's export screen creates Excel files in the browser. The legacy Python API routes for ToR digest, memory, and server-side Excel export are unavailable in this package.

If you already have Chromium or Chrome installed, you can use it by setting `CHROMIUM_PATH` to the browser executable before starting the server.
