"use client";

import { useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { LogOut, Settings, UserRound } from "@/components/kubai-icons";
import { type GatewayMe } from "@/lib/gatewayMode";

const menuItemClass = "flex w-full cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-2 outline-none data-[highlighted]:bg-accent";

export function GatewayUserChip({ me, settingsActive, onSettings }: {
  me: GatewayMe | null;
  settingsActive: boolean;
  onSettings: () => void;
}) {
  const [menuContainer, setMenuContainer] = useState<HTMLDivElement | null>(null);
  const label = me?.name || me?.email || me?.sub || "用户";
  const email = me?.email && me.email !== label ? me.email : "";
  const initial = label.trim().charAt(0).toUpperCase();
  const triggerLabel = me ? `${label}的账号菜单` : "设置";

  return (
    <div ref={setMenuContainer} className="w-full min-w-0">
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger
          aria-label={triggerLabel}
          title={triggerLabel}
          data-settings-active={settingsActive || undefined}
          className="gateway-user-panel focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="gateway-user-avatar" aria-hidden="true">
            {me ? initial || <UserRound className="size-3.5" /> : <Settings className="size-4" />}
          </span>
          <span className="gateway-user-text" aria-hidden="true">
            <span className="gateway-user-name">{me ? label : "设置"}</span>
          </span>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal container={menuContainer}>
          <DropdownMenu.Content
            side="top"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            className="z-[60] min-w-40 max-w-[min(18rem,80vw)] rounded-xl border border-[var(--canvas-border)] bg-[var(--canvas-bg)] p-1 text-sm text-foreground shadow-lg"
          >
            {me && (
              <>
                <DropdownMenu.Label className="px-2.5 py-2">
                  <span className="block break-words font-medium">
                    {label}
                    {me.devMode && <span className="gateway-user-dev-badge">开发</span>}
                  </span>
                  {email && <span className="block break-words text-xs text-muted-foreground">{email}</span>}
                </DropdownMenu.Label>
                <DropdownMenu.Separator className="my-1 border-t border-border" />
              </>
            )}
            <DropdownMenu.Item className={menuItemClass} onSelect={onSettings}>
              <Settings className="size-4 shrink-0" aria-hidden="true" />
              设置
            </DropdownMenu.Item>
            {me && !me.devMode && (
              <DropdownMenu.Item asChild className={menuItemClass}>
                <a href="/auth/logout">
                  <LogOut className="size-4 shrink-0" aria-hidden="true" />
                  退出登录
                </a>
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
