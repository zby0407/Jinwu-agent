"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp, ArrowUpRight, ChartBar, Check, ChevronRight, CompassDrawing,
  Package, Paperclip, RotateCcw, X,
} from "kubai-icons-react/line";
import ArtifactReader from "../components/artifacts/ArtifactReader";
import { chartSvg } from "./chart";
import { Comparison } from "./Comparison";
import {
  followUp, resultFiles, initialPlans, latestResult, refLabel, resultVersions, sameRef, sourcePlan,
  type Plan, type PlanVersion, type Reference,
} from "./experiment";
import "./artifact-demo.css";

type Exchange = { ref: Reference; text: string; reply: string };
const questions = ["如果末项改成 5 呢？", "为什么平均数增加了 18？", "什么情况下中位数不变？"];

function DemoThread() {
  const [plans, setPlans] = useState(initialPlans);
  const [selected, setSelected] = useState<Reference>(sourcePlan);
  const [reader, setReader] = useState<(Reference & { showFiles?: boolean }) | null>(null);
  const [reference, setReference] = useState<Reference | null>(null);
  const [seen, setSeen] = useState(false);
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<Exchange[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const latest = resultVersions[latestResult.version - 1];

  useEffect(() => {
    if (history.length) scroller.current?.scrollTo(0, scroller.current.scrollHeight);
  }, [history]);

  function open(item: Reference & { showFiles?: boolean }) {
    if (sameRef(item, latestResult)) setSeen(true);
    setReader(item);
  }

  function save(id: Plan["id"], revision: PlanVersion) {
    const plan = plans.find(p => p.id === id)!;
    setPlans(plans.map(p => p.id === id ? { ...p, versions: [...p.versions, revision] } : p));
    setReader({ id, version: plan.versions.length + 1 });
  }

  function ask(item: Reference) {
    setReader(null);
    setReference(item);
    requestAnimationFrame(() => input.current?.focus());
  }

  function send(text: string) {
    if (!text.trim()) return;
    const ref = reference ?? latestResult;
    setHistory([...history, { ref, text: text.trim(), reply: followUp(text, ref) }]);
    setReference(null);
    setQuestion("");
  }

  return (
    <>
      <main className="art-thread" ref={scroller}>
        <div className="art-column">
          <p className="art-bubble">把 2、4、6、8、10 中的 10 换成 100，中位数会变吗？</p>

          <section className="art-turn" aria-label="方案">
            <div className="art-author"><CompassDrawing trigger="none" size={16} />规划专家<time>09:41</time></div>
            <p>直接对照就能回答这次的问题。如果想知道结论在哪个范围内成立，可以再做临界值扫描。</p>
            <div className="art-plans">
              {plans.map(plan => {
                const item = { id: plan.id, version: plan.versions.length };
                const current = plan.versions[item.version - 1];
                return <button className="art-plan" key={plan.id} onClick={() => open(item)}>
                  <span className="art-symbol plan"><CompassDrawing trigger="none" size={21} /></span>
                  <span className="art-doc-name">
                    <span className="art-eyebrow">方案 <span>{item.id}</span>{item.version > 1 && <span>v{item.version}</span>}</span>
                    <strong>{current.title}</strong>
                  </span>
                  {selected.id === plan.id && <span className="art-approved">
                    <Check trigger="none" size={14} />{!sameRef(selected, item) && "v" + selected.version + " "}已采纳
                  </span>}
                  <ChevronRight trigger="none" size={16} />
                </button>;
              })}
            </div>
          </section>

          <section className="art-turn" aria-label="结果">
            <div className="art-author"><ChartBar trigger="none" size={16} />统计专家<time>09:46</time></div>
            <p>按 <button onClick={() => open(sourcePlan)} className="art-cite">A1{plans[0].versions.length > 1 && " · v1"}</button> 复算，<strong>中位数仍是 6</strong>，平均数从 6 升至 24。</p>
            <div className="art-result">
              <button className="art-result-open" onClick={() => open(latestResult)}
                aria-label={"打开结果 A3 " + latest.title}>
                <span className="art-result-head">
                  <span className="art-symbol result"><Package trigger="none" size={21} /></span>
                  <span className="art-doc-name">
                    <span className="art-eyebrow">结果 <span>A3</span><span>v{latestResult.version}</span>
                      {!seen && <span className="art-dot" title="未读" />}
                    </span>
                    <strong>{latest.title}</strong>
                  </span>
                  <ArrowUpRight trigger="none" size={18} />
                </span>
                <Comparison />
              </button>
              <div className="art-card-bottom">
                <button onClick={() => open({ ...latestResult, showFiles: true })}><Paperclip trigger="none" size={15} />3 个附件<span className="art-ext">CSV · SVG · Python</span></button>
                <button className="art-open-report" onClick={() => open(latestResult)}>查看报告 <ChevronRight trigger="none" size={14} /></button>
              </div>
            </div>
            {!sameRef(selected, sourcePlan) && <p className="art-notice" role="status">
              已采纳 {refLabel(selected)}。预览不会运行新实验，原报告仍引用 A1 · v1。
            </p>}
          </section>

          {history.map(({ ref, text, reply }, index) => (
            <section className="art-followup" key={index}>
              <p className="art-bubble"><button className="art-cite" onClick={() => open(ref)}>{refLabel(ref)}</button> {text}</p>
              <div className="art-author"><ChartBar trigger="none" size={16} />统计专家<span>本地演示</span></div>
              <p>{reply}</p>
            </section>
          ))}
        </div>
      </main>

      <div className="art-composer">
        <div className="art-column">
          {reference && <div className="art-questions">
            {questions.map(q => <button key={q} onClick={() => send(q)}>{q}</button>)}
          </div>}
          <form className="art-form" onSubmit={e => { e.preventDefault(); send(question); }}>
            {reference && <div className="art-ref">
              <button type="button" onClick={() => open(reference)}><Package trigger="none" size={14} />{refLabel(reference)}</button>
              <button type="button" aria-label="取消引用" onClick={() => setReference(null)}><X size={14} /></button>
            </div>}
            <input ref={input} aria-label="追问结果" placeholder={reference ? "输入追问…" : "追问结果，例如「如果末项改成 5 呢？」"}
              value={question} maxLength={500} onChange={e => setQuestion(e.target.value)} />
            <button type="submit" className="art-send" aria-label="发送追问" disabled={!question.trim()}><ArrowUp trigger="none" size={20} /></button>
          </form>
        </div>
      </div>

      {reader && <ArtifactReader
        item={reader} selected={selected}
        doc={{
          key: reader.id, id: reader.id, code: "TASK-12", kind: reader.id === "A3" ? "result" : "plan",
          versions: plans.find(plan => plan.id === reader.id)?.versions ?? resultVersions.map((v, i) => ({
            ...v, sources: [sourcePlan], files: resultFiles(i + 1, chartSvg()),
          })),
        }}
        graphic={reader.id === "A3" && <Comparison />} onView={open} onSave={save}
        onAdopt={item => { setSelected(item); setReader(null); }}
        onAsk={ask} onDismiss={() => setReader(null)}
      />}
    </>
  );
}

export default function ArtifactDemoPage() {
  const [reset, setReset] = useState(0);
  return (
    <div className="art-ui art-demo">
      <header className="art-header">
        <span className="art-logo" aria-label="金乌" role="img" />
        <div className="art-crumb"><span>default</span> <span className="art-slash">/</span> <h1>TASK-12 中位数稳健性检验</h1></div>
        <span className="art-grow" />
        <span className="art-demo-tag" title="使用样例数据，操作仅在本页有效">交互预览</span>
        <button className="art-icon" title="重置演示" aria-label="重置演示" onClick={() => setReset(reset + 1)}>
          <RotateCcw trigger="none" size={16} />
        </button>
      </header>
      <DemoThread key={reset} />
    </div>
  );
}
