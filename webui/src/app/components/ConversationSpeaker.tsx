"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { ChatBubble } from "./ChatBubble";
import "./group-chat.css";

const identities: Record<string, [string, string, string]> = {
  规划: ["研究规划师", "#c6baff", "#6354a6"],
  文献: ["文献研究专家", "#ffce82", "#a75521"],
  数据: ["数据分析师", "#86ded6", "#076e76"],
  假设: ["科学假设专家", "#ffabd0", "#b83272"],
  实验: ["实验工程师", "#a4cbff", "#245ca9"],
  独审: ["独立评审专家", "#bbdf90", "#326631"],
};

function identity(name: string) {
  return Object.hasOwn(identities, name) ? identities[name] : undefined;
}

/** Small flock portraits. Distinct silhouettes also differentiate them without color. */
export function SpeakerAvatar({ name }: { name: string }) {
  const colors = identity(name);
  if (!colors) {
    const hue = Array.from(name).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0);
    return <span className="group-portrait" aria-hidden style={{ background: `hsl(${hue} 63% 85%)`, color: `hsl(${hue} 55% 26%)` }}>{Array.from(name)[0]}</span>;
  }
  const [, bg, ink] = colors;
  return (
    <svg className="group-portrait" viewBox="0 0 48 48" aria-hidden="true" fill={ink}>
      <circle cx="24" cy="24" r="24" fill={bg} />
      {name === "规划" && <path d="M21 17Q7 3 17 5Q22 6 24 13Q27 2 33 5Q36 8 27 17" />}
      {name === "文献" && <path d="M8 26L7 8 21 15H27L41 8 40 26Z" />}
      {name === "假设" && <path d="M19 15Q13 8 16 6T23 10Q24 1 29 4Q33 6 26 14" />}
      {name === "独审" && <path d="M12 19L9 8 20 13H29L39 8 36 19Z" />}
      <path d="M6 43Q9 37 9 27C9 6 39 6 39 27Q39 37 42 43L37 50H11Z" />
      <path d="M11 49Q12 36 17 33C3 26 16 10 24 20C32 10 45 26 31 33Q36 36 37 49" fill="#fff9e9"/>
      {name === "实验" && <path d="M8 20Q24 18 40 20L38 27Q34 32 27 29L24 26 21 29Q14 32 10 27Z" fill="#77dfff" stroke="#17395b" strokeWidth="2" />}
      <g fill="#1e2335">
        <ellipse cx="17" cy="24" rx="1.9" ry="2.6" />
        <ellipse cx="31" cy="24" rx="1.9" ry="2.6" />
      </g>
      <path d="M19.8 29 Q24 24 28.2 29L24 33Z" fill="#ff9633" />
      {name === "文献" && <g stroke="#452e29" strokeWidth="1.8" fill="none"><circle cx="16.6" cy="24" r="6.3"/><circle cx="31.4" cy="24" r="6.3"/><path d="M23 24h2"/></g>}
      {name === "数据" && <g stroke="#10394b" strokeWidth="2.6" fill="none"><path d="M7 26C5 0 43 0 41 26"/><path d="M40 26Q40 35 30 35"/><path d="M7 23v6M41 23v6" strokeLinecap="round" strokeWidth="6"/></g>}
      {name === "假设" && <path d="M38 5L40 10 45 12 40 14 38 19 36 14 31 12 36 10Z" fill="#fffad1"/>}
      {name === "独审" && <g fill="none" stroke="#364532" strokeWidth="1.8"><circle cx="32" cy="24" r="6.4"/><path d="M38 24v14M13 20l8 2M35 19l-7 2"/></g>}
      {name === "规划" && <path d="M14 34L24 38 34 34V43L24 40 14 43Z" fill="#f99262"/>}
    </svg>
  );
}

export function ConversationSpeaker({
  id, expert, label, dispatch, children, actions,
}: {
  id: string;
  expert?: string;
  label?: ReactNode;
  dispatch?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const name = expert ?? (dispatch ? "金乌 bot" : "金乌");
  const title = expert ? identity(expert)?.[0] ?? "协作专家" : dispatch ?? "科研助手";
  return (
    <div className="group-speaker" data-speaker={name}>
      {expert
        ? <SpeakerAvatar name={expert} />
        : <Image src="/jw-logo.jpg" width={36} height={36} className="group-portrait" alt="" unoptimized />}
      <div className="group-speech">
        <div className="group-byline">
          <strong>{label ?? name}</strong>
          <span>{title}</span>
        </div>
        <ChatBubble id={id} group actionable={Boolean(actions)}>{children}</ChatBubble>
        {actions}
      </div>
    </div>
  );
}
