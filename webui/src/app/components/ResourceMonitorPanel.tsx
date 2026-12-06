"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Cpu, Gauge, HardDrive, MemoryStick, Monitor as MonitorCog } from "@/components/kubai-icons";

type GpuDevice = {
  id: string;
  name: string;
  utilizationPercent: number | null;
  dedicatedUsedBytes: number | null;
  dedicatedTotalBytes: number | null;
  sharedUsedBytes: number | null;
  temperatureC: number | null;
  powerW: number | null;
};

type ResourceSample = {
  sampledAt: string;
  cpuPercent: number;
  memory: { usedBytes: number; totalBytes: number };
  workspaceDisk: { freeBytes: number; totalBytes: number } | null;
  gpu: {
    status: "available" | "unsupported" | "unavailable";
    source: "nvidia" | "windows" | null;
    devices: GpuDevice[];
  };
};

const POLL_MS = 5_000;
const HISTORY_MS = 5 * 60_000;
const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const numbers = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });

function bytes(value: number) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const index = value > 0 ? Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024))) : 0;
  return `${numbers.format(value / 1024 ** index)} ${units[index]}`;
}

const percent = (value: number | null) => value == null ? "—" : `${numbers.format(value)}%`;
const bounded = (value: number) => Math.max(0, Math.min(100, value));
const fraction = (value: number, total: number) => total > 0 ? (100 * value) / total : null;

function Meter({ value, gpu = false }: { value: number | null; gpu?: boolean }) {
  return <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-border">
    {value != null && <div className={`h-full rounded-full ${gpu ? "bg-emerald-500" : "bg-[var(--brand)]"}`}
      style={{ width: `${bounded(value)}%` }} />}
  </div>;
}

function GpuRow({ device }: { device: GpuDevice }) {
  const { utilizationPercent, dedicatedUsedBytes, dedicatedTotalBytes, sharedUsedBytes, temperatureC, powerW } = device;
  return <li className="space-y-2 border-t border-border py-2.5">
    <div className="flex items-baseline justify-between gap-2">
      <span className="min-w-0 truncate text-xs font-medium" title={device.name}>{device.name}</span>
      <span className="shrink-0 font-mono text-sm font-semibold" aria-label={`GPU 利用率 ${percent(utilizationPercent)}`}>
        {percent(utilizationPercent)}
      </span>
    </div>
    <Meter value={utilizationPercent} gpu />
    <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] leading-4 text-muted-foreground">
      {dedicatedUsedBytes != null && <div>
        <dt>专用显存</dt>
        <dd className="font-mono text-foreground">
          {bytes(dedicatedUsedBytes)}{dedicatedTotalBytes != null && ` / ${bytes(dedicatedTotalBytes)}`}
        </dd>
      </div>}
      {sharedUsedBytes != null && <div><dt>共享显存</dt><dd className="font-mono text-foreground">{bytes(sharedUsedBytes)}</dd></div>}
      {temperatureC != null && <div><dt>温度</dt><dd className="font-mono text-foreground">{numbers.format(temperatureC)} °C</dd></div>}
      {powerW != null && <div><dt>功耗</dt><dd className="font-mono text-foreground">{numbers.format(powerW)} W</dd></div>}
    </dl>
  </li>;
}

function Capacity({ label, icon, detail, usage }: {
  label: string;
  icon: ReactNode;
  detail: string;
  usage: number | null;
}) {
  return <div className="min-w-0 space-y-1.5 rounded-md border border-border bg-card px-2.5 py-2">
    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">{icon}{label}</div>
    <div className="font-mono text-xs font-semibold leading-5">{detail}</div>
    <Meter value={usage} />
  </div>;
}

function busiestGpu(sample: ResourceSample) {
  const known = sample.gpu.devices.flatMap(device => device.utilizationPercent == null ? [] : [device.utilizationPercent]);
  return known.length ? Math.max(...known) : null;
}

function Trend({ label, samples, gpu = false }: { label: string; samples: ResourceSample[]; gpu?: boolean }) {
  const latest = Date.parse(samples[samples.length - 1].sampledAt);
  const points = samples.flatMap(sample => {
    const value = gpu ? busiestGpu(sample) : sample.cpuPercent;
    return value == null ? [] : [{ value, at: sample.sampledAt }];
  });
  if (!points.length) return null;

  return <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
    <div className="w-14 text-[11px] text-muted-foreground">{label}</div>
    <div role="img" aria-label={`${label}近 5 分钟利用率`} className="relative h-8 overflow-hidden border-b border-border bg-muted/40">
      {points.map(point => <span key={point.at} className={`absolute bottom-0 w-[3px] rounded-t-sm ${gpu ? "bg-emerald-500" : "bg-[var(--brand)]"}`}
        style={{
          height: `${bounded(point.value)}%`,
          right: `${bounded((100 * (latest - Date.parse(point.at))) / HISTORY_MS)}%`,
        }} />)}
    </div>
  </div>;
}

export function ResourceMonitorPanel({ active, deploymentUrl, apiKey }: {
  active: boolean;
  deploymentUrl: string;
  apiKey?: string;
}) {
  const [samples, setSamples] = useState<ResourceSample[]>([]);
  const [status, setStatus] = useState<"loading" | "live" | "error" | "disabled" | "unsupported">("loading");

  useEffect(() => {
    if (!active) return;
    let request: AbortController | null = null;
    let timer: number | undefined;

    const stop = () => {
      window.clearTimeout(timer);
      request?.abort();
      request = null;
    };

    const poll = async () => {
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 10_000);
      let repeat = true;
      try {
        const response = await fetch(`${deploymentUrl.replace(/\/+$/, "")}/api/resource-monitor`, {
          cache: "no-store",
          signal: controller.signal,
          headers: apiKey ? { "X-Api-Key": apiKey } : undefined,
        });
        if (request !== controller) return;
        if (response.status === 403 || response.status === 404) {
          repeat = false;
          setSamples([]);
          setStatus(response.status === 403 ? "disabled" : "unsupported");
          return;
        }
        if (!response.ok) throw new Error(String(response.status));
        const next: ResourceSample = await response.json();
        if (request !== controller) return;
        setSamples(previous => {
          if (previous[previous.length - 1]?.sampledAt === next.sampledAt) return previous;
          const cutoff = Date.parse(next.sampledAt) - HISTORY_MS;
          return [...previous.filter(sample => Date.parse(sample.sampledAt) >= cutoff), next];
        });
        setStatus("live");
      } catch {
        if (request === controller) setStatus("error");
      } finally {
        window.clearTimeout(timeout);
        if (request === controller && repeat && !document.hidden) timer = window.setTimeout(poll, POLL_MS);
      }
    };

    const onVisibility = () => {
      stop();
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden) void poll();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, apiKey, deploymentUrl]);

  const sample = samples[samples.length - 1];
  const gpuSource = sample?.gpu.source === "windows" ? "Windows 性能计数器" : "NVIDIA";
  const disk = sample?.workspaceDisk;
  const empty = status === "disabled" ? "当前连接未开放主机资源监控。"
    : status === "unsupported" ? "当前后端版本尚未提供资源监控。"
    : status === "error" ? "暂时无法读取资源数据，正在重试。"
    : "正在读取后端主机资源…";

  return (
    <div className="flex h-full flex-col bg-sidebar">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        <Gauge className="size-4 text-[var(--brand)]" aria-hidden="true" />
        <h3 className="text-sm font-semibold">资源监控</h3>
        {sample && <span className={`ml-auto flex items-center gap-1.5 text-[11px] ${status === "error" ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
          <span className={`size-1.5 rounded-full ${status === "error" ? "bg-amber-500" : "bg-emerald-500"}`} aria-hidden="true" />
          {status === "error" ? "数据已过期" : "实时采样"}
        </span>}
      </header>
      {!sample ? <p role="status" className="px-3 py-5 text-xs leading-5 text-muted-foreground">{empty}</p> : (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[11px] text-muted-foreground">
            <span>后端主机 · 整机用量</span>
            <time dateTime={sample.sampledAt}>采样于 {clock.format(new Date(sample.sampledAt))}</time>
          </div>

          <section aria-label="GPU" className="rounded-lg border border-border bg-card px-2.5">
            <div className="flex items-center justify-between gap-2 py-2">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold">
                <MonitorCog className="size-4 text-[var(--brand)]" aria-hidden="true" />GPU
              </h4>
              {sample.gpu.source && <span className="text-[10px] text-muted-foreground">{gpuSource}</span>}
            </div>
            {sample.gpu.devices.length ? <ul>{sample.gpu.devices.map(device => <GpuRow key={device.id} device={device} />)}</ul> : (
              <p className="pb-2.5 text-xs leading-5 text-muted-foreground">
                {sample.gpu.status === "unsupported" ? "当前环境没有可用的 GPU 采集接口。" : "暂时无法读取 GPU 数据。"}
              </p>
            )}
          </section>

          <section aria-label="主机资源" className="grid grid-cols-2 gap-2">
            <Capacity label="CPU" detail={percent(sample.cpuPercent)} usage={sample.cpuPercent}
              icon={<Cpu className="size-3.5 text-[var(--brand)]" aria-hidden="true" />} />
            <Capacity label="系统内存" detail={`${bytes(sample.memory.usedBytes)} / ${bytes(sample.memory.totalBytes)}`}
              usage={fraction(sample.memory.usedBytes, sample.memory.totalBytes)}
              icon={<MemoryStick className="size-3.5 text-[var(--brand)]" aria-hidden="true" />} />
            <div className="col-span-2">
              <Capacity label="工作区磁盘" detail={disk ? `${bytes(disk.freeBytes)} 可用 / ${bytes(disk.totalBytes)}` : "暂不可读"}
                usage={disk ? fraction(disk.totalBytes - disk.freeBytes, disk.totalBytes) : null}
                icon={<HardDrive className="size-3.5 text-[var(--brand)]" aria-hidden="true" />} />
            </div>
          </section>

          <section aria-label="近五分钟利用率" className="space-y-1.5 border-t border-border pt-2.5">
            <h4 className="text-xs font-semibold">近 5 分钟利用率</h4>
            <Trend label="CPU" samples={samples} />
            <Trend label="最忙 GPU" samples={samples} gpu />
            <div className="flex justify-between pl-16 text-[10px] text-muted-foreground"><span>5 分钟前</span><span>最近采样</span></div>
          </section>
        </div>
      )}
    </div>
  );
}
