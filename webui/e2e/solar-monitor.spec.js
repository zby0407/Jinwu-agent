import { expect, test } from "@playwright/test";

const config = { deploymentUrl: "**/be", assistantId: "JW" };

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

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
      {
        region: "14587",
        mcintosh: "Cso",
        c: ["14", "17", "40"],
        m: ["1", "3", "5"],
        x: ["0", "0", "1"],
      },
    ],
    ar_titles: {
      "13664": 'NOAA 13664 - S18W34 (510",-280") - Beta-Gamma-Delta',
      "14587": 'NOAA 14587 - S04E18 (-301",-70") - Beta',
    },
    motd: "Dear Collaborators,\nMajor Flare Watch continues on NOAA 13664.\nMore info: https://solarmonitor.org/",
    issue_time: ["7-Dec-2026 00:30 UT", "7-Dec-2026 08:30 UT"],
    imagemaps: {
      shmi_maglc: [
        [510, 420, "13664"],
        [271, 354, "14587"],
      ],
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
      "2": [
        { type: "shmi_maglc", state: "img", inst: "shmi", file: `shmi_maglc_fd_${date}_065830.png`, caption: `HMI Mag ${date} 06:58` },
      ],
      "3": [
        { type: "saia_00094", state: "img", inst: "saia", file: `saia_00094_fd_${date}_082435.png`, caption: `AIA 94Å ${date} 08:24` },
      ],
      "4": [
        { type: "saia_00304", state: "img", inst: "saia", file: `saia_00304_fd_${date}_082429.png`, caption: `AIA 304Å ${date} 08:24` },
      ],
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

test.beforeEach(async ({ page }) => {
  await page.route("**/api/jw-config", (route) => route.fulfill({ json: { desktopManaged: false } }));
  await page.route(`${config.deploymentUrl}/**`, (route) => route.abort());
  await page.addInitScript((value) => localStorage.setItem("jw-config", JSON.stringify(value)), config);
});

test("telemetry aligns cross-day ticks and reads both channels at the same sample", async ({ page }) => {
  const start = Date.parse("2026-12-25T10:19:00+08:00");
  const midnight = Date.parse("2026-12-26T00:00:00+08:00");
  const gap = Date.parse("2026-12-26T06:00:00+08:00");
  const end = Date.parse("2026-12-26T10:16:00+08:00");
  const times = [start, ...Array.from({ length: 12 }, (_, i) => midnight + (i - 6) * 7_200_000), end];
  const series = [
    {
      id: "long", label: "0.1–0.8 nm（长波）", color: "#dc2626",
      points: times.map((t) => [t, t === midnight ? 4.2e-7 : 3e-7]),
    },
    {
      id: "short", label: "0.05–0.4 nm（短波）", color: "#2563eb",
      points: times.map((t) => [t, t === gap ? null : 1.8e-8]),
    },
  ];
  await page.route(`${config.deploymentUrl}/api/solarmonitor/manifest*`, (route) =>
    route.fulfill({ json: buildManifest("20261226") })
  );
  await page.route(`${config.deploymentUrl}/api/solarmonitor/telemetry/**`, (route) =>
    route.fulfill({ json: { label: "GOES 软 X 射线通量", live: { scale: "log", unit: "W/m²", series } } })
  );
  await page.goto("/?view=solar");
  await page.getByRole("button", { name: /软 X 射线通量/ }).click();
  const dialog = page.getByRole("dialog", { name: "空间天气光变曲线监测" });
  const chart = dialog.getByRole("img", { name: "空间天气交互式实时监测曲线" });
  const ticks = chart.getByText(/^\d{2}:\d{2}$/);
  const tip = dialog.getByRole("tooltip");
  const hoverTick = async (text) => {
    const tick = await chart.getByText(text, { exact: true }).boundingBox();
    const plot = await chart.boundingBox();
    await page.mouse.move(tick.x + tick.width / 2, plot.y + plot.height / 2);
  };
  await expect(ticks).toHaveText(["12:00", "15:00", "18:00", "21:00", "00:00", "03:00", "06:00", "09:00"]);
  await expect(chart.getByText(/^\d{2}\/\d{2}$/)).toHaveText(["12/25", "12/26"]);
  await hoverTick("00:00");
  await expect(tip).toContainText("12/26 00:00");
  await expect(tip).toContainText("北京时间 (UTC+8)");
  await expect(tip).toContainText("4.20e-7 W/m²");
  await expect(tip).toContainText("1.80e-8 W/m²");
  await expect(chart.locator("circle")).toHaveCount(2);
  await hoverTick("06:00");
  await expect(tip).toContainText("暂无数据");
  await expect(chart.locator("circle")).toHaveCount(1);
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(ticks).toHaveText(["12:00", "18:00", "00:00", "06:00"]);
  await hoverTick("00:00");
  await expect(tip).toContainText("12/26 00:00");
});

test("hourly ACE telemetry keeps dates legible and the chart steady while selecting at narrow and desktop widths", async ({ page }) => {
  const start = Date.parse("2026-11-26T04:00:00Z");
  const times = Array.from({ length: 718 }, (_, i) => start + i * 3_600_000);
  const live = {
    scale: "linear", unit: "km/s", secondary_unit: "p/cm³",
    series: [
      { id: "speed", label: "太阳风速度", color: "#ea580c", points: times.map((t) => [t, 425]) },
      { id: "density", label: "质子数密度", color: "#0284c7", axis: "secondary", points: times.map((t) => [t, 2.75]) },
    ],
  };
  await page.route(`${config.deploymentUrl}/api/solarmonitor/manifest*`, (route) =>
    route.fulfill({ json: buildManifest("20261226") })
  );
  await page.route(`${config.deploymentUrl}/api/solarmonitor/telemetry/**`, (route) =>
    route.fulfill({ json: { label: "ACE 太阳风等离子体", live } })
  );
  await page.goto("/?view=solar");
  await page.getByRole("button", { name: "UTC", exact: true }).click();
  await page.getByRole("button", { name: /太阳风等离子体/ }).click();
  const chart = page.getByRole("img", { name: "空间天气交互式实时监测曲线" });
  const dates = chart.getByText(/^\d{2}\/\d{2}$/);
  const range = page.getByRole("group", { name: "已选时段" });
  for (const width of [1280, 430, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => dates.evaluateAll((labels) => {
      const boxes = labels.map((label) => label.getBoundingClientRect());
      return boxes.length >= 2 && boxes.every((box, i) => i === 0 || box.left >= boxes[i - 1].right + 8);
    })).toBe(true);
    await expect(chart.getByText("00:00", { exact: true })).toHaveCount(0);
    // Releasing outside the second axis must keep the last available sample.
    const box = await chart.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(width - 2, y, { steps: 4 });
    await page.mouse.up();
    await expect(range).toContainText("2026/12/26 01:00 UTC");
    expect(Math.abs((await chart.boundingBox()).y - box.y)).toBeLessThan(1);
    await page.keyboard.press("Escape");
    await expect(range).toBeHidden();
  }
  await chart.hover();
  await expect(page.getByRole("tooltip")).toContainText(/\d{2}\/\d{2} \d{2}:\d{2}UTC/);
});

test("SolarMonitor observatory delivers complete feature parity in Chinese", async ({ page }) => {
  const requestedDates = [];
  await page.route(`${config.deploymentUrl}/api/solarmonitor/manifest*`, (route) => {
    const url = new URL(route.request().url());
    const date = url.searchParams.get("date") ?? "20261207";
    requestedDates.push(date);
    return route.fulfill({ json: buildManifest(date) });
  });
  await page.route(`${config.deploymentUrl}/api/solarmonitor/asset/**`, (route) =>
    route.fulfill({ body: PNG_1X1, contentType: "image/png" })
  );
  await page.route(`${config.deploymentUrl}/api/solarmonitor/plot/**`, (route) =>
    route.fulfill({ body: PNG_1X1, contentType: "image/png" })
  );
  await page.route(`${config.deploymentUrl}/api/solarmonitor/regions/lookup*`, (route) =>
    route.fulfill({
      json: {
        status: "ok",
        query: "13664",
        exact: { region: "13664", last_date: "20240510" },
        matches: [{ region: "13664", last_date: "20240510" }],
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
    const inst = new URL(route.request().url()).pathname.split("/").pop();
    const base = Date.parse("2026-12-07T08:00:00Z");
    return route.fulfill({
      json: {
        status: "ok",
        instrument: inst,
        label: inst === "ace-mag" ? "ACE 行星际磁场" : "GOES 软 X 射线通量",
        date: "20261207",
        is_recent: true,
        live: {
          scale: inst === "ace-mag" ? "linear" : "log",
          unit: inst === "ace-mag" ? "nT" : "W/m²",
          series: [
            {
              id: "main",
              label: inst === "ace-mag" ? "总磁场 Bt (nT)" : "0.1–0.8 nm（长波）",
              color: "#dc2626",
              points: [
                [base - 3_600_000, inst === "ace-mag" ? 6.2 : 1.1e-6],
                [base, inst === "ace-mag" ? 8.4 : 4.2e-5],
              ],
            },
          ],
          source_url: "https://services.swpc.noaa.gov/",
        },
        live_error: null,
        archive_plot_path: `/api/solarmonitor/plot/${inst}/20261207`,
        archive_source_url: "https://solarmonitor.org/",
        external_live_url: "https://services.swpc.noaa.gov/",
        caption: "GOES 软 X 射线图由 ovsa.njit.edu/flaremon 提供",
      },
    });
  });

  await page.goto("/?view=solar");

  // 1. Operational warning banner + Multi-wavelength 4-tab index + AR & Unassociated Events table
  await expect(page.getByRole("main", { name: "太阳活动监测" }).getByRole("alert")).toContainText("SDO 例行定标维护");
  await expect(page.getByRole("heading", { name: "太阳活动监测", level: 2 })).toBeVisible();
  await expect(page.getByRole("region", { name: "多波段太阳观测总览" })).toContainText("HMI 光球视向磁图");
  await expect(page.getByRole("region", { name: "今日与昨日 NOAA 活动区总表" })).toContainText("13664");
  await expect(page.getByRole("region", { name: "今日与昨日 NOAA 活动区总表" })).toContainText("X4.0(06:27)");
  await expect(page.getByRole("region", { name: "今日与昨日 NOAA 活动区总表" })).toContainText("C2.8(06:25)");
  await expect(page.getByText("SMART 磁特征")).toBeVisible();

  // Switch multi-wavelength tabs
  await page.getByRole("tab", { name: /SDO 短波极紫外/ }).click();
  await expect(page.getByRole("region", { name: "多波段太阳观测总览" })).toContainText("AIA 94 Å");
  await page.getByRole("tab", { name: /主要观测波段/ }).click();

  // 2. Full-disk viewer with clickable AR hotspots, magnifier, and FITS download
  await page.getByRole("button", { name: /HMI 光球视向磁图/ }).click();
  const fd = page.getByRole("region", { name: "全日面高分辨率检视" });
  await expect(fd).toBeVisible();
  await expect(fd.getByRole("link", { name: "FITS 科学数据" })).toHaveAttribute(
    "href",
    /\/api\/solarmonitor\/asset\/20261207\/fits\/shmi\/shmi_maglc_fd_20261207_065830\.fts\.gz\?download=1/
  );
  await fd.getByRole("button", { name: "放大镜" }).click();
  await expect(fd.getByRole("slider", { name: "放大镜倍率" })).toBeVisible();
  await fd.getByRole("button", { name: /放大镜/ }).click();

  // Click AR hotspot on full disk -> enters 604px Region Detail viewer
  await fd.getByRole("button", { name: "查看 NOAA 活动区 13664" }).click();
  const regionView = page.getByRole("region", { name: "NOAA 13664 活动区特写检视" });
  await expect(regionView).toBeVisible();
  await expect(regionView).toContainText("Beta-Gamma-Delta");
  await regionView.getByRole("button", { name: "概率磁图" }).click();
  await expect(regionView.getByRole("button", { name: "概率磁图" })).toHaveAttribute("aria-selected", "true");

  // 3. Flare Prediction System (MCEVOL / MCSTAT / NOAA)
  await page.getByRole("tab", { name: "耀斑预报" }).click();
  const fps = page.getByRole("region", { name: "耀斑概率预报系统" });
  await expect(fps).toContainText("MCEVOL");
  await expect(fps).toContainText("MCSTAT");
  await expect(fps).toContainText("13664");
  await fps.getByRole("button", { name: "模型算法与文献" }).click();
  await expect(fps).toContainText("McCloskey, Gallagher & Bloomfield");

  // 4. CHIMERA Coronal Hole segmentation + physical properties table
  await page.getByRole("tab", { name: "日冕洞分割" }).click();
  await expect(page.getByRole("region", { name: "CHIMERA 日冕洞分割检视" })).toBeVisible();
  await expect(page.getByRole("link", { name: "MASK" })).toBeVisible();
  await expect(page.getByRole("region", { name: "CHIMERA 日冕洞物理属性表" })).toContainText("E36S35");
  await expect(page.getByRole("region", { name: "CHIMERA 日冕洞物理属性表" })).toContainText("8.6e21");

  // 5. GOES / ACE Telemetry modal (interactive chart + archive switch)
  await page.getByRole("button", { name: /软 X 射线通量/ }).click();
  const telDialog = page.getByRole("dialog", { name: "空间天气光变曲线监测" });
  await expect(telDialog.getByRole("img", { name: "空间天气交互式实时监测曲线" })).toBeVisible();
  await telDialog.getByRole("button", { name: "行星际磁场" }).click();
  await expect(telDialog).toContainText("ACE 行星际磁场");
  await telDialog.getByRole("button", { name: "关闭窗口" }).click();

  // 6. SWPC Events modal (parsed table + raw text toggle)
  await page.getByRole("button", { name: /SWPC 当日事件表/ }).click();
  const evDialog = page.getByRole("dialog", { name: "NOAA SWPC 当日太阳爆发事件表" });
  await expect(evDialog).toContainText("X 射线耀斑");
  await evDialog.getByRole("button", { name: "原始报文" }).click();
  await expect(evDialog).toContainText("2026 Dec 07 0827 UT");
  await evDialog.getByRole("button", { name: "关闭窗口" }).click();

  // 7. Max Millennium Message of the Day modal
  await page.getByRole("button", { name: /MM 每日简报/ }).click();
  const motdDialog = page.getByRole("dialog", { name: "Max Millennium 每日观测简报" });
  await expect(motdDialog).toContainText("Major Flare Watch continues on NOAA 13664");
  await motdDialog.getByRole("button", { name: "关闭窗口" }).click();

  // 8. Date stepping (-1 day) & NOAA AR historical lookup
  await page.getByRole("button", { name: /前一日/ }).click();
  await expect.poll(() => requestedDates).toContain("20261206");

  const searchInput = page.getByRole("textbox", { name: "NOAA 活动区编号检索" });
  await searchInput.fill("13664");
  await page.getByRole("button", { name: "检索", exact: true }).click();
  await expect.poll(() => requestedDates).toContain("20240510");
});
