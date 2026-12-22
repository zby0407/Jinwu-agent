import { useState } from "react";
import { Plus, X } from "@/components/kubai-icons";
import type { DailyPaperPreferences } from "@/lib/dailyPapers";

const listFields = {
  journals: { label: "指定期刊", placeholder: "完整刊名、ISSN 或 OpenAlex S 编号", max: 10 },
  topics: { label: "研究主题", placeholder: "输入关键词，回车添加", max: 20 },
  exclude: { label: "排除词", placeholder: "标题或摘要中包含即排除", max: 20 },
};
type ListKey = keyof typeof listFields;
const emptyInputs = { journals: "", topics: "", exclude: "" };

function withInput(values: string[], input: string) {
  const value = input.trim();
  return value && !values.some(item => item.toLowerCase() === value.toLowerCase())
    ? [...values, value]
    : values;
}

export function DailyPaperSettings({
  preferences, disabled, onSave,
}: {
  preferences: DailyPaperPreferences;
  disabled: boolean;
  onSave: (value: DailyPaperPreferences, refresh: boolean) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<Partial<DailyPaperPreferences>>({});
  const [inputs, setInputs] = useState(emptyInputs);
  const value = { ...preferences, ...draft };
  const journals = withInput(value.journals, inputs.journals);
  const topics = withInput(value.topics, inputs.topics);
  const exclude = withInput(value.exclude, inputs.exclude);
  const missingFilter = !topics.length && !journals.length && !value.query.trim();
  const dirty = Object.keys(draft).length > 0 || Object.values(inputs).some(Boolean);

  function reset() {
    setDraft({});
    setInputs(emptyInputs);
  }

  const listField = (key: ListKey) => {
    const { label, placeholder, max } = listFields[key];
    const items = value[key];
    const input = inputs[key];
    const full = items.length >= max;

    function change(values: string[]) {
      setDraft({ ...draft, [key]: values });
    }

    function add() {
      if (full || !input.trim()) return;
      change(withInput(items, input));
      setInputs({ ...inputs, [key]: "" });
    }

    return (
      <div className="dp-field">
        <div className="dp-line">
          <label htmlFor={`dp-${key}`}>{label}</label>
          <span className="dp-secondary">{items.length} / {max}</span>
          {(items.length > 0 || input) && (
            <button
              type="button"
              className="dp-link dp-end"
              aria-label={`清空${label}`}
              onClick={() => {
                change([]);
                setInputs({ ...inputs, [key]: "" });
              }}
            >
              清空
            </button>
          )}
        </div>
        {items.length > 0 && (
          <ul className="dp-terms">
            {items.map(item => (
              <li key={item}>
                {item}
                <button type="button" aria-label={`移除 ${item}`} onClick={() => change(items.filter(t => t !== item))}>
                  <X />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="dp-input-line">
          <input
            id={`dp-${key}`}
            value={input}
            maxLength={120}
            placeholder={full ? `已达 ${max} 项上限` : placeholder}
            disabled={full}
            onChange={e => setInputs({ ...inputs, [key]: e.target.value })}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                add();
              }
            }}
          />
          <button type="button" className="dp-link" disabled={full || !input.trim()} aria-label={`添加${label}`} onClick={add}>
            <Plus />
          </button>
        </div>
        {key === "journals" && (
          <p className="dp-secondary">
            {journals.length
              ? "匹配任一所选期刊。OpenAlex 按主题检索，主题留空则查全刊。"
              : "留空不限期刊。每次添加一本，可选多本。"}
          </p>
        )}
      </div>
    );
  };

  return (
    <form
      className="dp-settings"
      onSubmit={async e => {
        e.preventDefault();
        if (disabled || missingFilter) return;
        const refresh = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "refresh";
        if (await onSave({ ...value, journals, topics, exclude, query: value.query.trim() }, refresh)) reset();
      }}
    >
      <fieldset className="dp-scroll" disabled={disabled}>
        <div className="dp-line dp-schedule">
          <label className="dp-switch">
            <input
              type="checkbox"
              role="switch"
              checked={value.enabled}
              onChange={e => setDraft({ ...draft, enabled: e.target.checked })}
            />
            每日推送
          </label>
          <label className="dp-line dp-end">
            北京时间
            <input
              type="time"
              required
              aria-label="每日推送时间"
              value={value.time}
              onChange={e => setDraft({ ...draft, time: e.target.value })}
            />
          </label>
        </div>
        {!value.enabled && <p className="dp-secondary">自动推送已暂停，仍可手动拉取。</p>}
        {listField("journals")}
        {listField("topics")}
        <label className="dp-field">
          arXiv 高级查询
          <input
            aria-label="arXiv 高级查询"
            value={value.query}
            placeholder='如 cat:astro-ph.SR AND ti:"solar flare"'
            maxLength={500}
            disabled={journals.length > 0}
            onChange={e => setDraft({ ...draft, query: e.target.value })}
          />
          <span className="dp-secondary">
            {journals.length ? "指定期刊后停用高级查询，清空期刊即可恢复。" : "使用 arXiv 查询语法，填写后优先于研究主题。"}
          </span>
        </label>
        {listField("exclude")}
        <div className="dp-line dp-range">
          <label className="dp-field">
            发表时间
            <select value={value.days} onChange={e => setDraft({ ...draft, days: Number(e.target.value) })}>
              {[0, 7, 30, 90, 365].map(days => <option key={days} value={days}>{days ? `近 ${days} 天` : "不限"}</option>)}
            </select>
          </label>
          <label className="dp-field">
            每次上限（篇）
            <input
              type="number"
              required min={1} max={30}
              value={value.limit || ""}
              onChange={e => setDraft({ ...draft, limit: Number(e.target.value) })}
            />
          </label>
        </div>
        <label className="dp-line dp-dedup">
          <input type="checkbox" checked={value.deduplicate} onChange={e => setDraft({ ...draft, deduplicate: e.target.checked })} />
          跳过历史期次中的论文（保留 30 期）
        </label>
      </fieldset>
      <footer>
        {missingFilter && <p role="alert">请至少填写研究主题、期刊或高级查询中的一项。</p>}
        <div className="dp-line">
          {dirty && <button type="button" onClick={reset} disabled={disabled}>撤销修改</button>}
          <button type="submit" disabled={disabled || missingFilter} className="dp-end">保存偏好</button>
          <button type="submit" value="refresh" disabled={disabled || missingFilter} className="dp-link">保存并立即拉取</button>
        </div>
      </footer>
    </form>
  );
}
