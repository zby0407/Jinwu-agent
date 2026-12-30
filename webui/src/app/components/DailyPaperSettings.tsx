import { useState } from "react";
import { Bell, Calendar, Plus, RotateCw, X } from "@/components/kubai-icons";
import { paperTime, recordStatus, type DailyPaperPreferences, type DailyPapersState } from "@/lib/dailyPapers";

const listFields = {
  topics: { label: "关注关键词", placeholder: "添加关键词后回车…", max: 20 },
  journals: { label: "指定期刊", placeholder: "完整刊名、ISSN 或 OpenAlex S 编号", max: 10 },
  exclude: { label: "排除词", placeholder: "标题或摘要中包含即排除", max: 20 },
};
type ListKey = keyof typeof listFields;
const emptyInputs = { topics: "", journals: "", exclude: "" };
const limits = [6, 10, 15, 20];

export function DailyPaperSettings({
  state, disabled, onSave,
}: {
  state: DailyPapersState;
  disabled: boolean;
  onSave: (value: DailyPaperPreferences, refresh: boolean) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<Partial<DailyPaperPreferences>>({});
  const [inputs, setInputs] = useState(emptyInputs);
  const [saved, setSaved] = useState(false);
  const value = { ...state.preferences, ...draft };
  const last = state.records[0];

  function withInput(key: ListKey) {
    const term = inputs[key].trim();
    const items = value[key];
    const duplicate = key === "topics"
      ? items.includes(term)
      : items.some(item => item.toLowerCase() === term.toLowerCase());
    return term && !duplicate ? [...items, term] : items;
  }

  const topics = withInput("topics");
  const journals = withInput("journals");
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
      change(withInput(key));
      setInputs({ ...inputs, [key]: "" });
    }

    return (
      <div className="dp-field" data-field={key}>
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
        <div className="dp-editor">
          {items.length > 0 && (
            <ul className="dp-terms" aria-label={`已添加的${label}`}>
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
        </div>
        {key === "topics" && (
          <p className="dp-secondary">
            {journals.length
              ? "OpenAlex 按任一关键词检索，标题和摘要不一定含原词。"
              : value.query.trim()
                ? "arXiv 优先使用高级查询。若无结果，OpenAlex 只按已填的关键词检索。"
                : "按任一关键词检索。arXiv 无符合条件的论文时，改用 OpenAlex。"}
          </p>
        )}
        {key === "journals" && (
          <p className="dp-secondary">
            {journals.length
              ? "仅限所选期刊，匹配任一本。关键词留空则查全刊。"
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
        setSaved(false);
        if (await onSave({ ...value, topics, journals, exclude: withInput("exclude"), query: value.query.trim() }, refresh)) {
          reset();
          setSaved(!refresh);
        }
      }}
    >
      <div className="dp-scroll">
        <fieldset className="dp-columns" disabled={disabled}>
          <div className="dp-filters">
            {listField("topics")}
            {listField("journals")}
            {listField("exclude")}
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
                {journals.length ? "指定期刊后停用高级查询，清空期刊即可恢复。" : "使用 arXiv 查询语法，填写后优先于关键词。"}
              </span>
            </label>
          </div>
          <div className="dp-options">
            <h3 className="dp-line"><Calendar />拉取设置</h3>
            <label className="dp-line">
              发表时间
              <select value={value.days} onChange={e => setDraft({ ...draft, days: Number(e.target.value) })}>
                {[0, 7, 30, 90, 365].map(days => <option key={days} value={days}>{days ? `近 ${days} 天` : "不限"}</option>)}
              </select>
            </label>
            <label className="dp-line">
              每次拉取
              <select value={value.limit} onChange={e => setDraft({ ...draft, limit: Number(e.target.value) })}>
                {!limits.includes(state.preferences.limit) && <option value={state.preferences.limit}>{state.preferences.limit} 篇</option>}
                {limits.map(limit => <option key={limit} value={limit}>{limit} 篇</option>)}
              </select>
            </label>
            <label className="dp-line dp-dedup">
              <input type="checkbox" checked={value.deduplicate} onChange={e => setDraft({ ...draft, deduplicate: e.target.checked })} />
              跳过历史期次中的论文（保留 30 期）
            </label>
            <label className="dp-line dp-switch">
              <Bell />每日推送
              <input
                type="checkbox"
                role="switch"
                className="dp-end"
                checked={value.enabled}
                onChange={e => setDraft({ ...draft, enabled: e.target.checked })}
              />
            </label>
            <label className="dp-line">
              北京时间
              <input
                type="time"
                required
                aria-label="每日推送时间"
                value={value.time}
                onChange={e => setDraft({ ...draft, time: e.target.value })}
              />
            </label>
            <div className="dp-summary dp-secondary">
              <span>{value.enabled !== state.preferences.enabled || value.time !== state.preferences.time
                ? "推送设置将在保存后生效"
                : state.next_run ? `下次 ${paperTime(state.next_run)}` : value.enabled ? "服务端未启用定时" : "已暂停自动推送"}</span>
              <span>{last ? `上次 ${paperTime(last.started_at)} · ${recordStatus[last.status]} · ${last.count} 篇` : "暂无推送记录"}</span>
            </div>
          </div>
        </fieldset>
      </div>
      <div className="dp-footer">
        {missingFilter && <p role="alert">请至少填写研究主题、期刊或高级查询中的一项。</p>}
        <div className="dp-line">
          {saved && !dirty && <span role="status" data-result="success">已保存偏好</span>}
          {dirty && <button type="button" onClick={reset} disabled={disabled}>撤销修改</button>}
          <button type="submit" disabled={disabled || missingFilter} className="dp-end">保存偏好</button>
          <button type="submit" value="refresh" disabled={disabled || missingFilter}><RotateCw />保存并立即拉取</button>
        </div>
      </div>
    </form>
  );
}
