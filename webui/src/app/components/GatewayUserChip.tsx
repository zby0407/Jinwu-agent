"use client";

import { LogOut, UserRound } from "@/components/kubai-icons";
import { type GatewayMe } from "@/lib/gatewayMode";

// Full-width user panel for the sidebar footer: avatar, display name,
// account email and a logout action. Compact mode collapses to the avatar
// with the logout button underneath; details stay available in tooltips.
export function GatewayUserChip({ me }: { me: GatewayMe }) {
  const label = me.name || me.email || me.sub || "用户";
  const email = me.email && me.email !== label ? me.email : "";
  const initial = (label || "用").trim().charAt(0).toUpperCase();

  return (
    <div className="gateway-user-panel" title={`当前登录：${me.email || label}`}>
      <div className="gateway-user-avatar" aria-hidden="true">
        {initial || <UserRound className="size-3.5" />}
      </div>
      <div className="gateway-user-text">
        <span className="gateway-user-name">
          {label}
          {me.devMode && <span className="gateway-user-dev-badge">开发</span>}
        </span>
        {email && <span className="gateway-user-email">{email}</span>}
      </div>
      {!me.devMode && (
        <a
          href="/auth/logout"
          className="gateway-user-logout"
          title="退出登录"
          aria-label="退出登录"
        >
          <LogOut className="size-3.5" />
          <span className="gateway-user-logout-text">退出</span>
        </a>
      )}
    </div>
  );
}
