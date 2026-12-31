import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

const config = { deploymentUrl: "**/be", assistantId: "JW" };

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

function buildSolarPlateSvg(label, accent = "#f59e0b") {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#070b12"/>
  <defs>
    <radialGradient id="sun" cx="50%" cy="50%" r="42%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.95"/>
      <stop offset="75%" stop-color="${accent}" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#0b1220" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <circle cx="256" cy="256" r="196" fill="url(#sun)" stroke="${accent}" stroke-opacity="0.7" stroke-width="2"/>
  <circle cx="318" cy="295" r="22" fill="none" stroke="#ffffff" stroke-opacity="0.7" stroke-width="2"/>
  <text x="24" y="486" fill="#cbd5e1" font-family="monospace" font-size="18">${label}</text>
</svg>`;
  return Buffer.from(svg, "utf8");
}

function buildManifest(date) {
  return {
    status: "ok",
    date,
    utc_today: "20261207",
    has_data: true,
    warning: date === "20261207" ? "SDO 例行定标维护将于 14:00 UT 进行" : null,
    source_url: `https://solarmonitor.org/generated/${date.slice(0, 4)}/${date.slice(4, 6)}/${date.slice(6, 8)}/manifest.json`,
    ar_summary: [
      {
        number: "13664",
        pos: ["S18W34", '(510",-280")'],
        hale: ["βγδ", "βγδ"],
        mcintosh: ["Fkc", "Fkc"],
        area: ["1850", "1620"],
        nspots: ["54", "48"],
        events: [
          {
            label: "X4.0(06:27)",
            url: "http://www.lmsal.com/solarsoft/latest_events_archive/events_summary/2024/05/10/gev_20240510_0627/index.html",
            yesterday: false,
          },
          {
            label: "M3.2(18:10)",
            url: "http://www.lmsal.com/solarsoft/latest_events_archive/events_summary/2024/05/09/gev_20240509_1810/index.html",
            yesterday: true,
          },
        ],
      },
      {
        number: "14587",
        pos: ["S04E18", '(-301",-70")'],
        hale: ["β", "β"],
        mcintosh: ["Cso", "Cso"],
        area: ["0130", "0120"],
        nspots: ["08", "06"],
        events: "-",
      },
    ],
    na_events: [
      {
        label: "C2.8(06:25)",
        url: "http://www.lmsal.com/solarsoft/latest_events_archive/events_summary/2026/12/07/gev_20261207_0625/index.html",
        yesterday: false,
      },
    ],
    ch_summary: [
      {
        number: "1",
        cent: "E36S35",
        xcen: "-460",
        ycen: "-519",
        ext: "E63-W12",
        width: "75",
        area: "10.7",
        mB: "3.6",
        phi: "8.6e21",
      },
    ],
    forecast: [
      {
        region: "13664",
        mcintosh: "Fkc",
        c: ["95", "92", "99"],
        m: ["75", "68", "80"],
        x: ["35", "28", "40"],
      },
    ],
    ar_titles: {
      "13664": 'NOAA 13664 - S18W34 (510",-280") - Beta-Gamma-Delta',
      "14587": 'NOAA 14587 - S04E18 (-301",-70") - Beta',
    },
    motd: "Dear Collaborators,\nMajor Flare Watch continues on NOAA 13664.",
    issue_time: ["7-Dec-2026 00:30 UT", "7-Dec-2026 08:30 UT"],
    imagemaps: {
      shmi_maglc: [
        [510, 420, "13664"],
        [271, 354, "14587"],
      ],
      saia_00193: [[510, 420, "13664"]],
    },
    thmb: [
      "shmi_maglc_thumb.png",
      "chmi_06173_thumb.png",
      "saia_00193_thumb.png",
      "saia_00094_thumb.png",
      "saia_00304_thumb.png",
      "shmi_maglc_thumb_small60.jpg",
    ],
    fd: {
      shmi_maglc: `shmi_maglc_fd_${date}_065830.png`,
      chmi_06173: `chmi_06173_fd_${date}_073430.png`,
      saia_00193: `saia_00193_fd_${date}_082352.png`,
    },
    fits: {
      shmi_maglc: `shmi_maglc_fd_${date}_065830.fts.gz`,
    },
    ch: {
      saia_chimr: `saia_chimr_ch_${date}_082352.png`,
      saia_masks: `saia_masks_ch_${date}_082352.png`,
    },
    pr: {
      shmi_maglc: `shmi_maglc_pr_${date}_065830.png`,
    },
    fd_panels: {
      "1": [
        { type: "shmi_maglc", state: "img", inst: "shmi", file: `shmi_maglc_fd_${date}_065830.png`, caption: `HMI Mag ${date} 06:58` },
        { type: "chmi_06173", state: "img", inst: "chmi", file: `chmi_06173_fd_${date}_073430.png`, caption: `HMI 6173Å ${date} 07:34` },
        { type: "bbso_halph", state: "nodata", caption: "No Time Data Available" },
        { type: "swap_00174", state: "nodata", caption: "No Time Data Available" },
        { type: "saia_00193", state: "img", inst: "saia", file: `saia_00193_fd_${date}_082352.png`, caption: `AIA 193Å ${date} 08:23` },
        { type: "hxrt_flter", state: "nodata", caption: "No Time Data Available" },
      ],
      "2": [],
      "3": [],
      "4": [],
    },
    regions: {
      "13664": {
        ar: {
          shmi_maglc: `shmi_maglc_ar_13664_${date}_065830.png`,
          saia_00193: `saia_00193_ar_13664_${date}_082352.png`,
        },
        ar_small: {
          shmi_maglc: `shmi_maglc_ar_13664_${date}_065830_small60.jpg`,
          saia_00193: `saia_00193_ar_13664_${date}_082352_small60.jpg`,
        },
        ap: {
          shmi_maglc: `shmi_maglc_ap_13664_${date}_065830.png`,
        },
        ap_small: {
          shmi_maglc: `shmi_maglc_ap_13664_${date}_065830_small60.jpg`,
        },
        panels: {
          "1": [
            { type: "shmi_maglc", state: "img", inst: "shmi", file: `shmi_maglc_ar_13664_${date}_065830.png`, caption: `HMI Mag ${date} 06:58` },
            { type: "saia_00193", state: "img", inst: "saia", file: `saia_00193_ar_13664_${date}_082352.png`, caption: `AIA 193Å ${date} 08:23` },
          ],
          "2": [],
          "3": [],
          "4": [],
        },
      },
    },
    smart_count: 4,
    charm_count: 2,
  };
}

function makeRecordKeyFromBody(body) {
  switch (body.record_type) {
    case "full_disk":
      return `full_disk:${body.date}:${body.instrument ?? ""}`;
    case "active_region":
      return `active_region:${body.date}:${body.region ?? ""}:${body.instrument || "summary"}`;
    case "coronal_hole":
      return `coronal_hole:${body.date}:${body.coronal_hole ?? ""}`;
    case "swpc_event":
      return `swpc_event:${body.date}:${body.event_id ?? ""}`;
    case "telemetry":
      return `telemetry:${body.date}:${body.instrument ?? ""}`;
    case "daily_snapshot":
      return `daily_snapshot:${body.date}:all`;
    default:
      return `${body.record_type}:${body.date}`;
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function summarizeDataset(ds) {
  const dates = ds.records.map((r) => r.date).filter(Boolean).sort();
  const regions = Array.from(new Set(ds.records.map((r) => r.region).filter(Boolean))).sort();
  const recordTypeCounts = {};
  let annotationCount = 0;
  for (const r of ds.records) {
    recordTypeCounts[r.record_type] = (recordTypeCounts[r.record_type] ?? 0) + 1;
    annotationCount += (r.annotations ?? []).length;
  }
  return {
    ...ds,
    bookmark_ids: ds.records.map((r) => r.id),
    record_count: ds.records.length,
    annotation_count: annotationCount,
    date_range: {
      start: dates[0] ?? null,
      end: dates[dates.length - 1] ?? null,
    },
    regions,
    record_type_counts: recordTypeCounts,
  };
}

async function captureScreenshot(page, filename) {
  const dir = process.env.SOLAR_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, filename), fullPage: false });
}

test.use({ viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }) => {
  await page.route("**/api/jw-config", (route) => route.fulfill({ json: { desktopManaged: false } }));
  await page.route(`${config.deploymentUrl}/**`, (route) => route.abort());
  await page.addInitScript((value) => localStorage.setItem("jw-config", JSON.stringify(value)), config);

  let bmSeq = 0;
  let annSeq = 0;
  let dsSeq = 0;
  let tick = 0;
  const nextIso = () => `2026-12-07T09:${String(++tick).padStart(2, "0")}:00Z`;

  /** @type {any[]} */
  const bookmarks = [];
  /** @type {any[]} */
  const datasets = [];

  await page.route(`${config.deploymentUrl}/api/solarmonitor/manifest*`, (route) => {
    const url = new URL(route.request().url());
    const date = url.searchParams.get("date") ?? "20261207";
    return route.fulfill({ json: buildManifest(date) });
  });

  await page.route(`${config.deploymentUrl}/api/solarmonitor/asset/**`, (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.includes("saia_00193")) {
      return route.fulfill({ body: buildSolarPlateSvg("SDO/AIA 193 A", "#d97706"), contentType: "image/svg+xml" });
    }
    if (pathname.includes("chmi_06173")) {
      return route.fulfill({ body: buildSolarPlateSvg("SDO/HMI 6173 A", "#eab308"), contentType: "image/svg+xml" });
    }
    if (pathname.includes("shmi_maglc")) {
      return route.fulfill({ body: buildSolarPlateSvg("SDO/HMI Magnetogram", "#38bdf8"), contentType: "image/svg+xml" });
    }
    return route.fulfill({ body: PNG_1X1, contentType: "image/png" });
  });

  await page.route(`${config.deploymentUrl}/api/solarmonitor/plot/**`, (route) =>
    route.fulfill({ body: PNG_1X1, contentType: "image/png" })
  );

  await page.route(`${config.deploymentUrl}/api/solarmonitor/regions/lookup*`, (route) =>
    route.fulfill({
      json: {
        status: "ok",
        query: "13664",
        exact: { region: "13664", last_date: "20261207" },
        matches: [{ region: "13664", last_date: "20261207" }],
        total: 6000,
      },
    })
  );

  await page.route(`${config.deploymentUrl}/api/solarmonitor/events/**`, (route) =>
    route.fulfill({
      json: {
        status: "ok",
        date: "20261207",
        available: true,
        created: "2026 Dec 07 0827 UT",
        raw: ":Created: 2026 Dec 07 0827 UT\n  50       0620   0625      0632  G18  5   XRA  1-8A      X4.0    1.4E-01   13664\n",
        events: [
          {
            event_id: "50",
            marker: "",
            begin: "0620",
            max: "0625",
            end: "0632",
            obs: "G18",
            quality: "5",
            type: "XRA",
            loc_frq: "1-8A",
            particulars: "X4.0    1.4E-01",
            region: "13664",
          },
        ],
        source_url: "https://solarmonitor.org/data/2026/12/07/meta/noaa_events_raw_20261207.txt",
      },
    })
  );

  await page.route(`${config.deploymentUrl}/api/solarmonitor/telemetry/**`, (route) => {
    const url = new URL(route.request().url());
    const inst = url.pathname.split("/").pop();
    const week = url.searchParams.get("window") === "7d";
    const base = Date.parse("2026-12-07T16:00:00Z");
    return route.fulfill({
      json: {
        status: "ok",
        instrument: inst,
        label: "GOES 软 X 射线通量",
        date: "20261207",
        is_recent: true,
        live: {
          scale: "log",
          unit: "W/m²",
          series: [
            {
              id: "main",
              label: "0.1–0.8 nm（长波）",
              color: "#dc2626",
              points: [
                ...(week ? Array.from({ length: 166 }, (_, i) => [base - (168 - i) * 3_600_000, (i + 1) * 1e-8]) : []),
                [base - 7_200_000, 1e-4],
                [base - 3_600_000, 1.1e-6],
                [base, 4.2e-5],
                [base + 3_600_000, 1.8e-6],
                [base + 7_200_000, 2e-4],
              ],
            },
          ],
          source_url: `https://services.swpc.noaa.gov/xrays-${week ? 7 : 1}-day.json`,
        },
        live_error: null,
        archive_plot_path: `/api/solarmonitor/plot/${inst}/20261207`,
        archive_source_url: "https://solarmonitor.org/",
        external_live_url: "https://services.swpc.noaa.gov/",
        caption: "GOES 软 X 射线图",
      },
    });
  });

  // Stateful mock routes for bookmarks & annotations
  await page.route(/\/be\/api\/solarmonitor\/bookmarks(?:\/|\?|$)/, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^.*\/be/, "");
    const method = req.method();

    if (pathname === "/api/solarmonitor/bookmarks" && method === "GET") {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const rt = url.searchParams.get("record_type");
      const tag = url.searchParams.get("tag");
      const filtered = bookmarks.filter((b) => {
        if (rt && b.record_type !== rt) return false;
        if (tag && !b.tags.includes(tag) && !b.annotations.some((a) => a.tags.includes(tag))) return false;
        if (q) {
          const hay = `${b.title} ${b.note} ${b.region ?? ""} ${b.tags.join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return route.fulfill({ json: { status: "ok", bookmarks: clone(filtered), total: filtered.length } });
    }

    if (pathname === "/api/solarmonitor/bookmarks" && method === "POST") {
      const body = req.postDataJSON();
      const recordKey = body.record_key || makeRecordKeyFromBody(body);
      const existing = bookmarks.find((b) => b.record_key === recordKey);
      const now = nextIso();
      if (existing) {
        existing.title = body.title ?? existing.title;
        if (body.note !== undefined) existing.note = body.note;
        if (body.tags !== undefined) existing.tags = body.tags;
        existing.updated_at = now;
        return route.fulfill({ status: 200, json: { status: "ok", created: false, bookmark: clone(existing) } });
      }
      const created = {
        id: `bm_${++bmSeq}`,
        record_key: recordKey,
        record_type: body.record_type,
        date: body.date,
        title: body.title,
        region: body.region ?? null,
        instrument: body.instrument ?? null,
        coronal_hole: body.coronal_hole ?? null,
        event_id: body.event_id ?? null,
        asset: body.asset ?? null,
        metadata: body.metadata ?? {},
        note: body.note ?? "",
        tags: body.tags ?? [],
        annotations: [],
        created_at: now,
        updated_at: now,
      };
      bookmarks.unshift(created);
      return route.fulfill({ status: 201, json: { status: "ok", created: true, bookmark: clone(created) } });
    }

    const annItemMatch = pathname.match(/^\/api\/solarmonitor\/bookmarks\/([^/]+)\/annotations\/([^/]+)$/);
    if (annItemMatch) {
      const [, bmId, annId] = annItemMatch;
      const bm = bookmarks.find((b) => b.id === decodeURIComponent(bmId));
      if (!bm) return route.fulfill({ status: 404, json: { status: "error", error: "Bookmark not found" } });
      const idx = bm.annotations.findIndex((a) => a.id === decodeURIComponent(annId));
      if (idx === -1) return route.fulfill({ status: 404, json: { status: "error", error: "Annotation not found" } });
      const now = nextIso();
      if (method === "PATCH") {
        const body = req.postDataJSON();
        const ann = bm.annotations[idx];
        if (body.text !== undefined) ann.text = body.text;
        if (body.category !== undefined) ann.category = body.category;
        if (body.tags !== undefined) ann.tags = body.tags;
        ann.updated_at = now;
        bm.updated_at = now;
        return route.fulfill({ json: { status: "ok", annotation: clone(ann), bookmark: clone(bm) } });
      }
      if (method === "DELETE") {
        bm.annotations.splice(idx, 1);
        bm.updated_at = now;
        return route.fulfill({ json: { status: "ok", deleted: true, bookmark: clone(bm) } });
      }
    }

    const annColMatch = pathname.match(/^\/api\/solarmonitor\/bookmarks\/([^/]+)\/annotations$/);
    if (annColMatch && method === "POST") {
      const bm = bookmarks.find((b) => b.id === decodeURIComponent(annColMatch[1]));
      if (!bm) return route.fulfill({ status: 404, json: { status: "error", error: "Bookmark not found" } });
      const body = req.postDataJSON();
      const now = nextIso();
      const ann = {
        id: `ann_${++annSeq}`,
        text: body.text,
        category: body.category ?? "observation",
        tags: body.tags ?? [],
        created_at: now,
        updated_at: now,
      };
      bm.annotations.push(ann);
      bm.updated_at = now;
      return route.fulfill({ status: 201, json: { status: "ok", annotation: clone(ann), bookmark: clone(bm) } });
    }

    const bmItemMatch = pathname.match(/^\/api\/solarmonitor\/bookmarks\/([^/]+)$/);
    if (bmItemMatch) {
      const bmId = decodeURIComponent(bmItemMatch[1]);
      const idx = bookmarks.findIndex((b) => b.id === bmId);
      if (idx === -1) return route.fulfill({ status: 404, json: { status: "error", error: "Bookmark not found" } });
      if (method === "GET") {
        return route.fulfill({ json: { status: "ok", bookmark: clone(bookmarks[idx]) } });
      }
      if (method === "PATCH") {
        const body = req.postDataJSON();
        const bm = bookmarks[idx];
        if (body.title !== undefined) bm.title = body.title;
        if (body.note !== undefined) bm.note = body.note;
        if (body.tags !== undefined) bm.tags = body.tags;
        bm.updated_at = nextIso();
        return route.fulfill({ json: { status: "ok", bookmark: clone(bm) } });
      }
      if (method === "DELETE") {
        bookmarks.splice(idx, 1);
        return route.fulfill({ json: { status: "ok", deleted: true, id: bmId } });
      }
    }

    return route.abort();
  });

  // Stateful mock routes for datasets & exports
  await page.route(/\/be\/api\/solarmonitor\/datasets(?:\/|\?|$)/, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^.*\/be/, "");
    const method = req.method();

    if (pathname === "/api/solarmonitor/datasets" && method === "GET") {
      const list = datasets.map((ds) => {
        const { records: _records, ...summary } = summarizeDataset(ds);
        return summary;
      });
      return route.fulfill({ json: { status: "ok", datasets: clone(list), total: list.length } });
    }

    if (pathname === "/api/solarmonitor/datasets" && method === "POST") {
      const body = req.postDataJSON();
      const id = `ds_${++dsSeq}`;
      const now = nextIso();
      const pickedRecords = (body.bookmark_ids ?? [])
        .map((bmId) => bookmarks.find((b) => b.id === bmId))
        .filter(Boolean)
        .map((b) => clone(b));
      const ds = {
        id,
        schema_version: "jw.solar_user_dataset.v1",
        name: body.name,
        description: body.description ?? "",
        research_goal: body.research_goal ?? "",
        tags: body.tags ?? [],
        records: pickedRecords,
        dataset_dir: `/tmp/jw_data/solar_datasets/${id}`,
        files: {
          manifest: "dataset.json",
          records_jsonl: "records.jsonl",
          records_csv: "records.csv",
          annotations: "annotations.json",
          readme: "README.md",
        },
        created_at: now,
        updated_at: now,
      };
      datasets.unshift(ds);
      return route.fulfill({ status: 201, json: { status: "ok", dataset: clone(summarizeDataset(ds)) } });
    }

    const exportMatch = pathname.match(/^\/api\/solarmonitor\/datasets\/([^/]+)\/export$/);
    if (exportMatch && method === "GET") {
      const dsId = decodeURIComponent(exportMatch[1]);
      const ds = datasets.find((d) => d.id === dsId);
      if (!ds) return route.fulfill({ status: 404, json: { status: "error", error: "Dataset not found" } });
      const detail = summarizeDataset(ds);
      const fmt = url.searchParams.get("format") ?? "json";
      if (fmt === "csv") {
        const header = "id,record_type,date,region,instrument,title,annotation_count";
        const rows = detail.records.map(
          (r) => `${r.id},${r.record_type},${r.date},${r.region ?? ""},${r.instrument ?? ""},"${r.title}",${r.annotations.length}`
        );
        return route.fulfill({
          body: [header, ...rows].join("\n"),
          contentType: "text/csv; charset=utf-8",
          headers: { "Content-Disposition": `attachment; filename="${dsId}_records.csv"` },
        });
      }
      if (fmt === "jsonl") {
        const lines = detail.records.map((r) => JSON.stringify(r)).join("\n");
        return route.fulfill({
          body: lines,
          contentType: "application/x-ndjson; charset=utf-8",
          headers: { "Content-Disposition": `attachment; filename="${dsId}_records.jsonl"` },
        });
      }
      if (fmt === "readme") {
        return route.fulfill({
          body: `# ${detail.name}\n\nGoal: ${detail.research_goal}\nRecords: ${detail.record_count}\n`,
          contentType: "text/markdown; charset=utf-8",
          headers: { "Content-Disposition": `attachment; filename="${dsId}_README.md"` },
        });
      }
      return route.fulfill({
        body: JSON.stringify(detail, null, 2),
        contentType: "application/json; charset=utf-8",
        headers: { "Content-Disposition": `attachment; filename="${dsId}_dataset.json"` },
      });
    }

    const dsItemMatch = pathname.match(/^\/api\/solarmonitor\/datasets\/([^/]+)$/);
    if (dsItemMatch) {
      const dsId = decodeURIComponent(dsItemMatch[1]);
      const idx = datasets.findIndex((d) => d.id === dsId);
      if (idx === -1) return route.fulfill({ status: 404, json: { status: "error", error: "Dataset not found" } });
      const ds = datasets[idx];
      if (method === "GET") {
        return route.fulfill({ json: { status: "ok", dataset: clone(summarizeDataset(ds)) } });
      }
      if (method === "PATCH") {
        const body = req.postDataJSON();
        if (body.name !== undefined) ds.name = body.name;
        if (body.description !== undefined) ds.description = body.description;
        if (body.research_goal !== undefined) ds.research_goal = body.research_goal;
        if (body.tags !== undefined) ds.tags = body.tags;
        if (Array.isArray(body.bookmark_ids)) {
          const existingMap = new Map(ds.records.map((r) => [r.id, r]));
          ds.records = body.bookmark_ids
            .map((id) => bookmarks.find((b) => b.id === id) ?? existingMap.get(id))
            .filter(Boolean)
            .map((r) => clone(r));
        }
        if (Array.isArray(body.add_bookmark_ids)) {
          for (const id of body.add_bookmark_ids) {
            if (!ds.records.some((r) => r.id === id)) {
              const found = bookmarks.find((b) => b.id === id);
              if (found) ds.records.push(clone(found));
            }
          }
        }
        if (Array.isArray(body.remove_bookmark_ids)) {
          const rm = new Set(body.remove_bookmark_ids);
          ds.records = ds.records.filter((r) => !rm.has(r.id));
        }
        ds.updated_at = nextIso();
        return route.fulfill({ json: { status: "ok", dataset: clone(summarizeDataset(ds)) } });
      }
      if (method === "DELETE") {
        datasets.splice(idx, 1);
        return route.fulfill({ json: { status: "ok", deleted: true, id: dsId } });
      }
    }

    return route.abort();
  });

  await page.goto("/?view=solar");
  await expect(page.getByRole("heading", { name: "太阳活动监测", level: 2 })).toBeVisible();
});

test("Solar collections: bookmarking across views, structured annotations, datasets, exports & Jinwu research launch", async ({
  page,
}) => {
  // 1) Bookmark from Multi-band image grid (SolarImageGrid)
  const grid = page.getByRole("region", { name: "多波段太阳观测总览" });
  const hmiBmBtn = grid.getByRole("button", { name: "收藏 HMI 磁图" });
  await expect(hmiBmBtn).toBeVisible();
  await hmiBmBtn.click();
  await expect(grid.getByRole("button", { name: "取消收藏 HMI 磁图" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("tab", { name: /收藏与数据集/ })).toContainText("1");

  // 2) Bookmark from Full-disk viewer (SolarFullDiskViewer)
  await grid.getByRole("button", { name: /^AIA 193 Å/ }).click();
  const fdViewer = page.getByRole("region", { name: "全日面高分辨率检视" });
  await expect(fdViewer).toBeVisible();
  const fdBmBtn = fdViewer.getByRole("button", { name: "收藏", exact: true });
  await fdBmBtn.click();
  await expect(fdViewer.getByRole("button", { name: "已收藏", exact: true })).toHaveAttribute("aria-pressed", "true");
  await fdViewer.getByRole("button", { name: "返回总览" }).click();
  await expect(grid).toBeVisible();

  // 3) Bookmark from Active region table (ActiveRegionTable)
  const arTable = page.getByRole("region", { name: "今日与昨日 NOAA 活动区总表" });
  await arTable.getByRole("button", { name: "收藏 NOAA 13664" }).click();
  await expect(arTable.getByRole("button", { name: "取消收藏 NOAA 13664" })).toHaveAttribute("aria-pressed", "true");

  // Screenshot 1: Multi-band grid & AR table with active bookmark/annotation controls
  await captureScreenshot(page, "solar-grid-bookmarks.png");

  // 4) Bookmark from SWPC events modal (SwpcEventsModal)
  await page.getByRole("button", { name: /SWPC 当日事件表/ }).click();
  const evDialog = page.getByRole("dialog", { name: "NOAA SWPC 当日太阳爆发事件表" });
  await expect(evDialog).toBeVisible();
  await evDialog.getByRole("button", { name: "收藏事件 50" }).click();
  await expect(evDialog.getByRole("button", { name: "取消收藏事件 50" })).toHaveAttribute("aria-pressed", "true");
  await evDialog.getByRole("button", { name: "关闭窗口" }).click();

  await expect(page.getByRole("tab", { name: /收藏与数据集/ })).toContainText("4");

  // 5) Open Annotation Drawer, edit overall note + preset/custom tags, add/inline-edit/delete annotations
  await arTable.getByRole("button", { name: "批注 NOAA 13664" }).click();
  const drawer = page.getByRole("dialog", { name: "观测记录收藏与批注" });
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("NOAA 13664");

  await drawer.getByLabel("研究备注").fill("NOAA 13664 呈现强 βγδ 磁结构与磁剪切增强，伴随 X4.0 耀斑。");
  await drawer.getByRole("button", { name: /强耀斑候选/ }).click();
  await drawer.getByRole("button", { name: /βγδ复杂磁场/ }).click();
  await drawer.getByLabel("自定义标签").fill("太阳耀斑前兆");
  await drawer.getByRole("button", { name: "添加", exact: true }).click();
  await drawer.getByRole("button", { name: "保存备注与标签" }).click();

  await expect(drawer).toContainText("#强耀斑候选");
  await expect(drawer).toContainText("#βγδ复杂磁场");
  await expect(drawer).toContainText("#太阳耀斑前兆");

  // Add 1st structured annotation
  await drawer.getByRole("group", { name: "批注类型" }).getByRole("button", { name: "物理假设" }).click();
  await drawer.getByLabel("新增批注内容").fill("δ 型黑子中性线附近存在持续磁通浮现与剪切运动。");
  await drawer.getByLabel("新增批注标签").fill("磁剪切, 中性线");
  await drawer.getByRole("button", { name: "添加批注" }).click();
  await expect(drawer).toContainText("1 条");
  await expect(drawer).toContainText("δ 型黑子中性线附近存在持续磁通浮现与剪切运动。");

  // Add 2nd structured annotation
  await drawer.getByRole("group", { name: "批注类型" }).getByRole("button", { name: "定量测量" }).click();
  await drawer.getByLabel("新增批注内容").fill("黑子群投影面积 1850 μHem，共 54 个黑子。");
  await drawer.getByLabel("新增批注标签").fill("面积");
  await drawer.getByRole("button", { name: "添加批注" }).click();
  await expect(drawer).toContainText("2 条");

  // Inline-edit the 2nd annotation
  await drawer.getByRole("button", { name: "编辑批注" }).nth(1).click();
  await drawer.getByLabel("编辑批注内容").fill("黑子群投影面积达 1850 μHem（较前一日明显增大），属异常强活动区。");
  await drawer.getByLabel("编辑批注标签").fill("面积, 异常增长");
  await drawer.getByRole("button", { name: "保存", exact: true }).click();
  await expect(drawer).toContainText("黑子群投影面积达 1850 μHem（较前一日明显增大），属异常强活动区。");
  await expect(drawer).toContainText("#异常增长");

  // Screenshot 2: Annotation drawer open with note, tags, and structured annotations
  await captureScreenshot(page, "solar-annotation-drawer.png");

  // Delete the 2nd annotation
  await drawer.getByRole("button", { name: "删除批注" }).nth(1).click();
  await expect(drawer).toContainText("1 条");
  await expect(drawer).not.toContainText("较前一日明显增大");

  await drawer.getByRole("button", { name: "关闭抽屉" }).click();
  await expect(drawer).toBeHidden();

  // 6) Switch to "收藏与数据集" tab, filter by text/type/tag, and jump back via "定位原观测"
  await page.getByRole("tab", { name: /收藏与数据集/ }).click();
  const collections = page.getByRole("region", { name: "科研收藏与自建数据集工作区" });
  await expect(collections).toBeVisible();
  await expect(collections).toContainText("4 条观测收藏");

  // Filter by text
  const bmSearch = collections.getByLabel("搜索收藏观测记录");
  await bmSearch.fill("13664");
  await expect(collections).toContainText("NOAA 13664");
  await expect(collections).toContainText("SWPC #50");
  await expect(collections).not.toContainText("AIA 193 Å（日冕与冕洞）（全日面）");
  await collections.getByRole("button", { name: "清除搜索" }).click();

  // Filter by type
  await collections.getByLabel("按记录类型筛选").selectOption("full_disk");
  await expect(collections).toContainText("AIA 193 Å（日冕与冕洞）（全日面）");
  await expect(collections).toContainText("HMI 光球视向磁图（全日面）");
  await expect(collections).not.toContainText("SWPC #50");
  await collections.getByLabel("按记录类型筛选").selectOption("all");

  // Filter by tag
  await collections.getByLabel("按标签筛选").selectOption("强耀斑候选");
  await expect(collections).toContainText("NOAA 13664 活动区");
  await expect(collections).not.toContainText("HMI 光球视向磁图（全日面）");
  await collections.getByLabel("按标签筛选").selectOption("all");

  // Jump back to original observation ("定位原观测") on AIA 193 Å full disk
  const aiaCard = collections.locator("article", { hasText: "AIA 193 Å（日冕与冕洞）（全日面）" });
  await aiaCard.getByRole("button", { name: "定位原观测" }).click();
  await expect(fdViewer).toBeVisible();
  await expect(fdViewer).toContainText("AIA 193 Å（日冕与冕洞）");

  // Return to collections tab
  await page.getByRole("tab", { name: /收藏与数据集/ }).click();
  await expect(collections).toBeVisible();

  // 7) Multi-select bookmarks -> build custom research dataset -> detail page -> exports -> edit -> launch Jinwu research
  await collections.getByLabel(/选择 .*NOAA 13664 活动区/).check();
  await collections.getByLabel(/选择 .*HMI 光球视向磁图/).check();
  await collections.getByLabel(/选择 .*SWPC #50/).check();
  await expect(collections).toContainText("已选 3 条");

  await collections.getByRole("button", { name: "从所选构建科研数据集（3）" }).click();
  const dsDialog = page.getByRole("dialog", { name: "创建科研数据集" });
  await expect(dsDialog).toBeVisible();

  await dsDialog.locator("#sm-dataset-name").fill("AR 13664 强耀斑多波段联合数据集");
  await dsDialog
    .locator("#sm-dataset-goal")
    .fill("探究 NOAA 13664 在 X4.0 耀斑爆发前后的磁场复杂度演化与极紫外日冕响应。");
  await dsDialog
    .locator("#sm-dataset-desc")
    .fill("包含全日面磁图、活动区统计与 SWPC X4.0 事件记录。");
  await dsDialog.getByRole("button", { name: /强耀斑候选/ }).click();
  await dsDialog.getByLabel("新增数据集标签").fill("X4.0耀斑");
  await dsDialog.getByRole("button", { name: "添加", exact: true }).click();
  await dsDialog.getByRole("button", { name: "创建并物化数据集" }).click();

  await expect(dsDialog).toBeHidden();

  // Verify dataset detail view
  await expect(collections).toContainText("AR 13664 强耀斑多波段联合数据集");
  await expect(collections).toContainText("探究 NOAA 13664 在 X4.0 耀斑爆发前后的磁场复杂度演化与极紫外日冕响应。");
  await expect(collections).toContainText("数据集收录观测记录与批注明细（3）");
  await expect(collections).toContainText("δ 型黑子中性线附近存在持续磁通浮现与剪切运动。");

  // Verify export links (csv / jsonl / json / readme) & exercise export endpoints
  const exportChecks = [
    { name: "CSV", format: "csv", expectedText: "NOAA 13664" },
    { name: "JSONL", format: "jsonl", expectedText: "full_disk" },
    { name: "JSON", format: "json", expectedText: "AR 13664 强耀斑多波段联合数据集" },
    { name: "README", format: "readme", expectedText: "# AR 13664 强耀斑多波段联合数据集" },
  ];
  for (const item of exportChecks) {
    const link = collections.getByRole("link", { name: item.name, exact: true });
    await expect(link).toHaveAttribute(
      "href",
      new RegExp(`/api/solarmonitor/datasets/ds_1/export\\?format=${item.format}$`)
    );
    const href = await link.getAttribute("href");
    const res = await page.evaluate(async (u) => {
      const r = await fetch(u);
      return { status: r.status, text: await r.text() };
    }, href);
    expect(res.status).toBe(200);
    expect(res.text).toContain(item.expectedText);
  }

  // Screenshot 3: Dataset detail view with KPIs, export links, Jinwu CTA, and annotated records
  await captureScreenshot(page, "solar-dataset-detail.png");

  // Edit the dataset
  await collections.getByRole("button", { name: "编辑数据集" }).click();
  const editDialog = page.getByRole("dialog", { name: "编辑科研数据集" });
  await expect(editDialog).toBeVisible();
  await editDialog.locator("#sm-dataset-name").fill("AR 13664 强耀斑多波段联合数据集（修订版）");
  await editDialog.getByLabel("新增数据集标签").fill("修订样本");
  await editDialog.getByRole("button", { name: "添加", exact: true }).click();
  await editDialog.getByRole("button", { name: "保存数据集变更" }).click();
  await expect(editDialog).toBeHidden();

  await expect(collections).toContainText("AR 13664 强耀斑多波段联合数据集（修订版）");
  await expect(collections).toContainText("#修订样本");

  // Launch Jinwu research analysis ("发起金乌科研分析") -> verify navigation to chat view with pre-filled prompt
  await collections
    .getByLabel("补充研究问题")
    .fill("请重点分析 δ 型黑子中性线剪切与 X4.0 耀斑峰值的因果时序。");
  await collections.getByRole("button", { name: "发起金乌科研分析" }).click();

  const composer = page.getByRole("textbox", { name: "消息" });
  await expect(composer).toBeVisible();
  const draftText = await composer.inputValue();
  expect(draftText).toContain("AR 13664 强耀斑多波段联合数据集（修订版）");
  expect(draftText).toContain("探究 NOAA 13664 在 X4.0 耀斑爆发前后的磁场复杂度演化与极紫外日冕响应。");
  expect(draftText).toContain("δ 型黑子中性线附近存在持续磁通浮现与剪切运动。");
  expect(draftText).toContain("请重点分析 δ 型黑子中性线剪切与 X4.0 耀斑峰值的因果时序。");
});

test("Telemetry brush keeps a valid interval through release jitter, clicks and lost capture", async ({ page }) => {
  await page.getByRole("button", { name: /软 X 射线通量/ }).click();
  const chart = page.getByRole("img", { name: "空间天气交互式实时监测曲线" });
  const range = page.getByRole("group", { name: "已选时段" });
  await expect(chart).toBeVisible();
  const box = await chart.boundingBox();
  const x = Math.round(box.x + box.width * 0.5);
  const y = Math.round(box.y + box.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 190, y);
  await expect(range).toContainText("00:00 – 01:00");
  await page.mouse.move(x + 1, y);
  await page.mouse.up();
  await expect(range).toContainText("00:00 – 01:00", { timeout: 1500 });
  await page.mouse.click(x, y);
  await expect(range).toContainText("00:00 – 01:00");

  // Release capture before pointerup, as can happen when the browser takes over a gesture.
  await chart.evaluate(svg => {
    svg.addEventListener("gotpointercapture", event => {
      event.target.releasePointerCapture(event.pointerId);
    }, { once: true });
  });
  await page.mouse.down();
  await page.mouse.move(x - 190, y);
  await page.mouse.move(x - 195, y);
  await page.mouse.up();
  await expect(range).toContainText("23:00 – 2026/12/08 00:00");
  await page.keyboard.press("Escape");
  await expect(range).toBeHidden();
  await expect(chart).toBeVisible();
});

test("Telemetry brush starts on the time axis and snaps short drags to adjacent samples", async ({ page }) => {
  await page.getByRole("button", { name: /软 X 射线通量/ }).click();
  const chart = page.getByRole("img", { name: "空间天气交互式实时监测曲线" });
  const range = page.getByRole("group", { name: "已选时段" });
  await expect(chart).toBeVisible();
  const box = await chart.boundingBox();
  const x = box.x + box.width / 2 + 10;
  const y = box.y + box.height - 22;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 160, y);
  await page.mouse.up();
  await expect(range).toContainText("00:00 – 01:00", { timeout: 1500 });
  await range.getByRole("button", { name: "取消选择" }).click();
  await page.mouse.move(x, y - 80);
  await page.mouse.down();
  await page.mouse.move(x - 12, y - 80);
  await page.mouse.up();
  await expect(range).toContainText("23:00 – 2026/12/08 00:00");
  // Moving back toward the same sample should select the same interval.
  await range.getByRole("button", { name: "取消选择" }).click();
  await page.mouse.move(x - 45, y - 80);
  await page.mouse.down();
  await page.mouse.move(x - 15, y - 80);
  await page.mouse.up();
  await expect(range).toContainText("23:00 – 2026/12/08 00:00", { timeout: 1500 });
});

test("Telemetry brush handles minute data, touch cancellation and a new drag on a narrow chart", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Uses Chrome touch input");
  await page.setViewportSize({ width: 390, height: 844 });
  const start = Date.parse("2026-12-07T00:00:00Z");
  const points = Array.from({ length: 1441 }, (_, i) => [start + i * 60_000, 1e-6 + (i % 30) * 1e-7]);
  await page.route("**/telemetry/goes-xray?*", route => route.fulfill({ json: {
    label: "GOES 软 X 射线通量",
    live: { scale: "log", unit: "W/m²", series: [{ id: "long", label: "长波", color: "#dc2626", points }] },
  } }));
  await page.getByRole("button", { name: /软 X 射线通量/ }).click();
  const chart = page.getByRole("img", { name: "空间天气交互式实时监测曲线" });
  const range = page.getByRole("group", { name: "已选时段" });
  await expect(chart).toBeVisible();
  const box = await chart.boundingBox();
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 3, y);
  await page.mouse.up();
  await expect(range).toBeVisible();
  expect(Math.abs((await chart.boundingBox()).y - box.y)).toBeLessThan(1);
  const interval = range.locator("span").first();
  const previous = await interval.innerText();

  const cdp = await page.context().newCDPSession(page);
  const touch = (type, dx) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints: dx === undefined ? [] : [{ x: x + dx, y }],
  });
  await touch("touchStart", 0);
  await touch("touchMove", 70);
  await expect(interval).not.toHaveText(previous);
  const preview = await interval.innerText();
  await touch("touchCancel");
  await expect(interval).toHaveText(preview);
  await touch("touchStart", 0);
  await touch("touchMove", -70);
  await touch("touchEnd");
  await expect(interval).not.toHaveText(preview);
  await expect(range).toBeVisible();
  await captureScreenshot(page, "telemetry-touch.png");
});

test("Telemetry selections survive reload, keep annotations separate and open an editable research draft", async ({ page }) => {
  await page.getByRole("button", { name: /软 X 射线通量/ }).click();
  const modal = page.getByRole("dialog", { name: "空间天气光变曲线监测" });
  const chart = modal.getByRole("img", { name: "空间天气交互式实时监测曲线" });
  const range = modal.getByRole("group", { name: "已选时段" });
  const interval = "2026/12/07 23:00 – 2026/12/08 01:00 北京时间";
  await expect(chart).toBeVisible();
  const box = await chart.boundingBox();
  const move = (fraction) => page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);

  await modal.getByRole("button", { name: "收藏光变" }).click();
  await expect(modal.getByRole("button", { name: "已收藏" })).toBeVisible();
  await move(0.5);
  await expect(modal).toContainText("4.20e-5");
  await page.mouse.down();
  await move(1.1);
  await expect(range).toContainText("00:00 – 02:00");
  await expect(modal).not.toContainText("4.20e-5");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(range).toBeHidden();
  await move(0.5);
  await expect(modal).toContainText("4.20e-5");

  await move(0.74);
  await page.mouse.down();
  await move(0.30);
  await page.mouse.up();
  // Crossing the time labels should not leave a stale readout over the selection.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 8);
  await move(0.5);
  await expect(range).toContainText(interval);
  await expect(modal).not.toContainText("4.20e-5");
  await range.getByRole("button", { name: "收藏时段" }).click();
  await expect(range.getByRole("button", { name: "已收藏时段" })).toBeVisible();
  await range.getByRole("button", { name: "批注时段" }).click();
  const drawer = page.getByRole("dialog", { name: "观测记录收藏与批注" });
  await expect(drawer).toContainText(interval);
  await drawer.getByLabel("新增批注内容").fill("检查午夜的峰值");
  await drawer.getByRole("button", { name: "添加批注" }).click();
  await expect(drawer).toContainText("1 条");
  await page.keyboard.press("Escape");
  await expect(range).toContainText(interval);
  await range.getByRole("button", { name: "取消选择" }).click();
  await move(0.30);
  await page.mouse.down();
  await move(0.5);
  await page.mouse.up();
  await range.getByRole("button", { name: "收藏时段", exact: true }).click();
  await expect(range.getByRole("button", { name: "已收藏时段" })).toBeVisible();

  await page.reload();
  await page.getByRole("tab", { name: /收藏与数据集/ }).click();
  const collections = page.getByRole("region", { name: "科研收藏与自建数据集工作区" });
  await expect(collections).toContainText("3 条观测收藏");
  const card = collections.locator("article", { hasText: "检查午夜的峰值" });
  await expect(card).toContainText(interval);
  await card.getByRole("button", { name: "定位原观测" }).click();
  await expect(chart).toBeVisible();
  await expect(range).toContainText(interval);
  await range.getByRole("button", { name: "询问 Agent" }).click();
  const composer = page.getByRole("textbox", { name: "消息" });
  await expect(composer).toBeEditable();
  await expect(composer).toHaveValue(/^请分析[^\n]+GenUI[^\n]+$/);
  const reference = page.getByRole("group", { name: "太阳观测引用" });
  await expect(reference).toContainText(interval);
  await reference.getByRole("button", { name: /GOES 软 X 射线通量/ }).click();
  const preview = page.getByRole("dialog", { name: "GOES 软 X 射线通量" });
  await expect(preview).toContainText("检查午夜的峰值");
  const visual = page.frameLocator('iframe[title="选区数据分析"]');
  await expect(visual.locator("#stats")).toContainText("3 个有效点");
  await expect(visual.locator("#read")).toContainText("00:00 北京时间");
  await expect(visual.locator("#read")).toContainText("4.2e-5 W/m²");
  await visual.getByRole("slider").press("ArrowLeft");
  await expect(visual.locator("#read")).toContainText("23:00 北京时间");
  await preview.getByRole("button", { name: "提出假设" }).click();
  await expect(composer).toHaveValue(/提出可证伪的科学假设/);
  await composer.fill("解释午夜峰值");
  await reference.getByRole("button", { name: "移除观测引用" }).click();
  await expect(reference).toHaveCount(0);
  await expect(composer).toHaveValue("解释午夜峰值");
});

test("A custom telemetry window keeps exact local limits across zoom, bookmark and research", async ({ page }) => {
  const weeks = [];
  page.on("request", (req) => {
    if (req.url().includes("window=7d")) weeks.push(req.url());
  });
  await page.getByRole("button", { name: /软 X 射线通量/ }).click();
  const modal = page.getByRole("dialog", { name: "空间天气光变曲线监测" });
  const chart = modal.getByRole("img", { name: "空间天气交互式实时监测曲线" });
  const current = modal.getByRole("group", { name: "当前窗口" });
  const selected = modal.getByRole("group", { name: "已选时段" });
  const button = (name) => modal.getByRole("button", { name, exact: true });
  await button("1 小时").click();
  await expect(current).toContainText("2026/12/08 01:00 – 02:00 北京时间");
  expect(weeks).toHaveLength(0);
  await button("3 天").click();
  await expect(current).toContainText("2026/12/05 02:00 – 2026/12/08 02:00 北京时间");
  await button("自定义").click();
  const start = modal.getByLabel("开始", { exact: true });
  const end = modal.getByLabel("结束", { exact: true });
  await start.fill("2026-12-04T23:20");
  await end.fill("2026-12-04T21:00");
  await button("应用窗口").click();
  await expect(modal.getByRole("alert")).toContainText("晚于开始");
  await end.fill("2026-12-05T00:15");
  await button("应用窗口").click();
  await expect(modal.getByRole("alert")).toContainText("有效采样点不足");
  await end.fill("2026-12-05T03:05");
  await button("应用窗口").click();
  const label = "2026/12/04 23:20 – 2026/12/05 03:05 北京时间";
  await expect(current).toContainText(label);
  await button("收藏时段").click();
  await expect(button("已收藏时段")).toBeVisible();
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width * 0.20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.72, box.y + box.height / 2);
  await page.mouse.up();
  await expect(selected).toContainText("00:00 – 02:00");
  await button("放大选区").click();
  await expect(current).toContainText("00:00 – 02:00");
  await chart.hover();
  await expect(modal.getByRole("tooltip")).toContainText("12/05 01:00");
  await button("恢复默认").click();
  await expect(button("1 天")).toHaveAttribute("aria-selected", "true");
  await expect(current).toBeHidden();
  await page.reload();
  await page.getByRole("tab", { name: /收藏与数据集/ }).click();
  const card = page.locator("article", { hasText: label });
  await expect(card).toContainText("2026年12月4日");
  await page.route("**/telemetry/*?date=20261204", (route) =>
    route.fulfill({ json: { date: "20261204", live: null, is_recent: false } })
  );
  await card.getByRole("button", { name: "定位原观测" }).click();
  await expect(chart).toBeVisible();
  await expect(selected).toContainText(label);
  await button("放大选区").click();
  await expect(current).toContainText(label);
  await button("询问 Agent").click();
  const composer = page.getByRole("textbox", { name: "消息" });
  await expect(composer).toBeEditable();
  await expect(page.getByRole("group", { name: "太阳观测引用" })).toContainText(label);
  await page.getByRole("button", { name: /查看观测数据/ }).click();
  await expect(page.frameLocator('iframe[title="选区数据分析"]').locator("#stats")).toContainText("4 个有效点");
  await expect(page.getByRole("link", { name: "原始数据源" })).toHaveAttribute("href", /xrays-7-day.json/);
});

test("Solar research sends only the selected samples and reuses one snapshot after retry and reload", async ({ page }) => {
  const turns = [], uploads = [], items = [];
  await page.route("**/be/api/runtime-status", route => route.fulfill({ json: {
    backendReady: true, agentRuntime: "codex", canSend: true, agent: { state: "ready" },
  } }));
  await page.route("**/api/workspace/bind", route => route.fulfill({ json: { binding: { workspace: "/tmp/observations" } } }));
  await page.route("**/be/api/codex/threads", route => route.fulfill({ json: { threadId: route.request().postDataJSON().threadId } }));
  await page.route("**/be/api/codex/threads/*", route => route.fulfill({ json: { items, messages: [] } }));
  await page.route("**/api/workspace/upload?*", async route => {
    const request = route.request();
    const form = await new Response(request.postDataBuffer(), { headers: { "Content-Type": request.headers()["content-type"] } }).formData();
    const file = form.get("files");
    const name = file.name.replace(".csv", " (2).csv");
    uploads.push({ name, text: await file.text(), thread: new URL(request.url()).searchParams.get("threadId") });
    return route.fulfill({ json: { files: [{ name, path: `/inputs/${name}`, size: file.size }] } });
  });
  await page.route("**/api/workspace/file?*", route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("path") !== `/inputs/${uploads[0].name}` || params.get("threadId") !== uploads[0].thread) return route.abort();
    return route.fulfill({ body: uploads[0].text });
  });
  await page.route("**/be/api/codex/turns", route => {
    const turn = route.request().postDataJSON();
    turns.push(turn);
    if (turns.length === 1) return route.fulfill({ status: 503, json: { error: "服务暂时不可用" } });
    items.push({ type: "userMessage", id: `sent-${turns.length}`, content: [{ type: "text", text: turn.text }] });
    return route.fulfill({ json: { turnId: `turn-${turns.length}` } });
  });
  await page.reload();
  await page.getByRole("button", { name: /软 X 射线通量/ }).click();
  const modal = page.getByRole("dialog", { name: "空间天气光变曲线监测" });
  await modal.getByRole("button", { name: "1 小时", exact: true }).click();
  await modal.getByRole("button", { name: "询问 Agent" }).click();
  const composer = page.getByRole("textbox", { name: "消息", exact: true });
  const question = "比较首尾的读数。";
  await composer.fill(question);
  expect(uploads).toHaveLength(0);
  expect(turns).toHaveLength(0);
  await composer.press("Enter");
  await page.getByRole("button", { name: "重试发送" }).click();
  await expect.poll(() => turns.length).toBe(2);
  expect(uploads).toHaveLength(1);
  expect(uploads[0].text.trim().split("\n")).toEqual([
    'time_utc,"0.1–0.8 nm（长波） (W/m²)"', "2026-12-07T17:00:00.000Z,0.0000018", "2026-12-07T18:00:00.000Z,0.0002",
  ]);
  expect(turns[1].threadId).toBe(uploads[0].thread);
  expect(turns[1].text).toBe(turns[0].text);
  expect(turns[1].text).toContain(question);
  expect(turns[1].text).toContain("2026-12-07T17:00:00.000Z");
  expect(turns[1].text).toContain("2026-12-07T18:00:00.000Z");
  expect(turns[1].text).toContain("最大值 0.0002 W/m²");
  expect(turns[1].text).toContain(`- /inputs/${uploads[0].name}`);
  items.push({
    type: "agentMessage", id: "observation-answer", phase: "final",
    text: '```genui\n<!-- title: 通道对比 -->\n<button data-genui-prompt="复核峰值">继续分析</button>\n```',
  });
  await page.reload();
  const bubble = page.locator(".chat-user-message");
  await expect(bubble.locator("p")).toHaveText(question);
  await expect(bubble).not.toContainText("startUTC");
  await composer.fill("保留这个问题");
  await page.frameLocator('iframe[title="通道对比"]').getByRole("button", { name: "继续分析" }).click();
  await expect(composer).toHaveValue("保留这个问题\n复核峰值");
  await expect(page.getByRole("group", { name: "太阳观测引用" })).toHaveCount(2);
  expect(turns).toHaveLength(2);
  await composer.fill("");
  await bubble.getByRole("button", { name: /查看观测数据/ }).click();
  await page.getByRole("button", { name: "设计实验" }).click();
  await expect(composer).toHaveValue(/^请设计验证实验/);
  expect(turns).toHaveLength(2);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => turns.length).toBe(3);
  expect(turns[2].threadId).toBe(uploads[0].thread);
  expect(turns[2].text).toContain(`- /inputs/${uploads[0].name}`);
  expect(uploads).toHaveLength(1);
});

test("UTC windows remain usable when the weekly feed fails", async ({ page }) => {
  await page.route("**/telemetry/**window=7d", (route) => route.fulfill({ status: 502 }), { times: 1 });
  await page.getByRole("button", { name: "UTC", exact: true }).click();
  await page.getByRole("button", { name: /软 X 射线通量/ }).click();
  const modal = page.getByRole("dialog", { name: "空间天气光变曲线监测" });
  await modal.getByRole("button", { name: "7 天" }).click();
  await expect(modal).toContainText("暂时无法读取 7 天数据");
  await modal.getByRole("button", { name: "自定义" }).click();
  const start = modal.getByLabel("开始", { exact: true });
  await start.fill("2026-12-07T13:59");
  await modal.getByRole("button", { name: "应用窗口" }).click();
  await expect(modal.getByRole("alert")).toContainText("超出可用范围");
  await modal.getByRole("button", { name: "重试" }).click();
  await expect(modal.getByRole("group", { name: "当前窗口" })).toContainText("2026/11/30 18:00 – 2026/12/07 18:00 UTC");
  await start.fill("2026-12-07T15:00");
  await modal.getByRole("button", { name: "应用窗口" }).click();
  await expect(modal.getByRole("group", { name: "当前窗口" })).toContainText("2026/12/07 15:00 – 18:00 UTC");
  await modal.getByRole("button", { name: "SolarMonitor 归档图" }).click();
  await expect(modal.getByRole("group", { name: "时间窗口" })).toBeHidden();
  await expect(modal.getByRole("button", { name: "收藏光变" })).toBeVisible();
});
