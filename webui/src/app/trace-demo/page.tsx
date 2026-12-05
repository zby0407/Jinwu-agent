"use client";

/**
 * Trace redesign demo — renders the Codex-style monochrome execution trace
 * with mock data covering every state combination: collapsed/expanded
 * groups, running / complete / error / interrupted tool calls, reasoning
 * notes, and long-text truncation. Purely visual; not wired to any runtime.
 */

import {
  ReasoningNote,
  ToolCallCard,
  TraceGroupPanel,
} from "@/components/trace/TraceCard";

const LONG_RESULT = [
  "total 48",
  "drwxr-xr-x  12 zhuanz  staff   384 Nov 28 10:24 .",
  "drwxr-xr-x  45 zhuanz  staff  1440 Nov 27 09:12 ..",
  "-rw-r--r--   1 zhuanz  staff  2048 Nov 28 10:24 flare_index.csv",
  "-rw-r--r--   1 zhuanz  staff  8192 Nov 28 10:22 goes_xrs_1m.nc",
  "-rw-r--r--   1 zhuanz  staff   312 Nov 28 10:21 manifest.json",
  "",
  "Loaded 1,842 flare events spanning 2011-01-01 → 2024-12-31.",
  "Class distribution: C 1,402 · M 386 · X 54.",
  "Peak flux range: 1.2e-6 — 2.8e-3 W/m².",
  "",
  "Additional diagnostic output that is intentionally long enough to",
  "require scrolling inside the detail block, demonstrating max-height",
  "clamping of the mono panel. Lines keep wrapping here so we can verify",
  "whitespace-pre-wrap behavior and the internal scroll region together.",
  "0123456789 ".repeat(12),
].join("\n");

export default function TraceDemoPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <header className="mb-8">
        <h1 className="text-lg font-semibold text-foreground">
          执行轨迹 · Codex 极简风格 Demo
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          新设计的视觉效果预览（mock 数据）。切换系统明暗主题可检查两套配色。
        </p>
      </header>

      <div className="space-y-6">
        {/* Collapsed group */}
        <TraceGroupPanel
          title="检索 GOES X 射线观测数据"
          duration="8m 7s"
          stepCount={5}
          defaultOpen={false}
        >
          <ToolCallCard
            kind="terminal"
            name="run_terminal"
            meta="ls -lh data/goes/"
            status="complete"
            duration="0.4s"
            params='{"command": "ls -lh data/goes/"}'
            result={LONG_RESULT}
          />
        </TraceGroupPanel>

        {/* Expanded group — mixed states */}
        <TraceGroupPanel title="分析耀斑峰值流量分布" duration="14m 11s" stepCount={6} live>
          <ReasoningNote
            duration="13s"
            defaultOpen={false}
            text={
              "用户想要按耀斑等级统计峰值流量的分布情况。我先检查数据目录里已有的 GOES 文件，确认覆盖的时间范围，再决定是否需要重新下载。考虑到 X 级事件较少（54 个），分箱时要注意样本量不足导致的统计噪声，可能需要对 X 级单独用对数坐标展示。"
            }
          />
          <ToolCallCard
            kind="terminal"
            name="run_terminal"
            meta="python scripts/load_flares.py --source goes"
            summary="加载完成：1,842 个事件，耗时 2.3s"
            status="complete"
            duration="2.3s"
            params={JSON.stringify(
              {
                command: "python scripts/load_flares.py --source goes",
                cwd: "~/jw/workspace",
                timeout: 120,
              },
              null,
              2
            )}
            result={LONG_RESULT}
          />
          <ToolCallCard
            kind="file"
            name="read_file"
            meta="research/flare_stats.md"
            summary="读取 128 行 · 4.1 KB"
            status="complete"
            duration="0.1s"
            result={
              "# 耀斑统计\n\n## 数据源\n- GOES-15 XRS-B 1-minute flux\n- 时间范围 2011–2024\n\n## 初步结论\nC 级耀斑峰值流量近似对数正态分布……"
            }
          />
          <ToolCallCard
            kind="web"
            name="web_search"
            meta="GOES flare peak flux log-normal distribution"
            summary="找到 10 条结果"
            status="complete"
            duration="1.8s"
            params={JSON.stringify(
              { query: "GOES flare peak flux log-normal distribution", max_results: 10 },
              null,
              2
            )}
            result={
              "1. Veronig et al. (2002) — The statistics of solar flare peak fluxes\n2. Hannah et al. (2011) — Microflare occurrence rates\n3. Aschwanden (2019) — Power-law slopes of flare distributions\n…"
            }
          />
          <ToolCallCard
            kind="file"
            name="write_file"
            meta="output/flare_hist.py"
            summary="等待用户批准后写入"
            status="interrupted"
            params={JSON.stringify(
              {
                path: "output/flare_hist.py",
                content:
                  'import numpy as np\nimport matplotlib.pyplot as plt\n\nflux = np.loadtxt("flare_index.csv", delimiter=",")\n…',
              },
              null,
              2
            )}
          />
          <ToolCallCard
            kind="terminal"
            name="run_terminal"
            meta="python output/flare_hist.py"
            summary="ModuleNotFoundError: No module named 'astropy'"
            status="error"
            duration="0.9s"
            defaultOpen
            params='{"command": "python output/flare_hist.py"}'
            result={
              "Traceback (most recent call last):\n  File \"output/flare_hist.py\", line 4, in <module>\n    from astropy.time import Time\nModuleNotFoundError: No module named 'astropy'\n\nHint: astropy is not installed in the current venv. Run `uv pip install astropy` and retry."
            }
          />
          <ToolCallCard
            kind="terminal"
            name="run_terminal"
            meta="uv pip install astropy"
            summary="正在安装依赖…"
            status="running"
            params='{"command": "uv pip install astropy"}'
          />
        </TraceGroupPanel>

        {/* Small fully-successful group */}
        <TraceGroupPanel title="整理参考文献" stepCount={2}>
          <ToolCallCard
            kind="web"
            name="web_search"
            meta="Veronig 2002 flare statistics bibtex"
            status="complete"
            duration="1.1s"
            summary="找到 BibTeX 条目"
            result={
              "@article{veronig2002,\n  author = {Veronig, A. and Temmer, M.},\n  title = {On the statistics of solar flare peak fluxes},\n  journal = {A&A},\n  year = {2002}\n}"
            }
          />
          <ToolCallCard
            kind="file"
            name="write_file"
            meta="research/refs.bib"
            status="complete"
            duration="0.1s"
            summary="写入 1 个条目"
          />
        </TraceGroupPanel>

        {/* Standalone reasoning note outside a group */}
        <ReasoningNote
          defaultOpen
          text={
            "这一整条任务链的证据已经齐备：数据加载成功、文献检索到了 3 篇关键论文、绘图脚本虽然因缺少 astropy 失败一次，但依赖安装后重跑即可。接下来我会把统计图嵌入到报告草稿中，并引用 Veronig (2002) 的对数正态拟合结论作为对比基线。"
          }
        />
      </div>
    </main>
  );
}
