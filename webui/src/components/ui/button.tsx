import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border text-sm font-medium transition-[color,background,border-color,box-shadow,transform] duration-150 disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/25 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          "btn-tactile-primary border-black/80 bg-gradient-to-b from-[#2a2f3a] to-[#151821] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),inset_0_-1px_0_rgba(0,0,0,0.35),0_1px_2px_rgba(0,0,0,0.2),0_2px_4px_-1px_rgba(0,0,0,0.14)] hover:from-[#323846] hover:to-[#1b1f2b] active:translate-y-[0.5px] active:shadow-[inset_0_2px_4px_rgba(0,0,0,0.4)] dark:border-white/25 dark:from-[#ffffff] dark:to-[#e5e7eb] dark:text-[#111827] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_-1px_0_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.45)] dark:hover:from-[#ffffff] dark:hover:to-[#f3f4f6]",
        destructive:
          "border-red-700/80 bg-gradient-to-b from-red-500 to-red-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),inset_0_-1px_0_rgba(0,0,0,0.25),0_1px_2px_rgba(220,38,38,0.28)] hover:from-red-500 hover:to-red-700 active:translate-y-[0.5px] active:shadow-[inset_0_2px_4px_rgba(0,0,0,0.3)]",
        outline:
          "btn-tactile-surface border-black/[0.12] bg-gradient-to-b from-white to-[#f6f7f9] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.95),inset_0_-1px_0_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.06)] hover:border-black/[0.18] hover:from-white hover:to-[#f1f3f6] active:translate-y-[0.5px] active:bg-[#eef0f3] active:shadow-[inset_0_1.5px_3px_rgba(15,23,42,0.12)] dark:border-white/[0.12] dark:from-[#232734] dark:to-[#1a1d27] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),inset_0_-1px_0_rgba(0,0,0,0.4),0_1px_2px_rgba(0,0,0,0.35)] dark:hover:border-white/[0.18] dark:hover:from-[#292e3d] dark:hover:to-[#1f2330]",
        secondary:
          "border-black/[0.08] bg-gradient-to-b from-[#f8f9fb] to-[#eef0f4] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.85),inset_0_-1px_0_rgba(15,23,42,0.05),0_1px_1.5px_rgba(15,23,42,0.05)] hover:from-[#f3f4f7] hover:to-[#e7eaef] active:translate-y-[0.5px] active:shadow-[inset_0_1.5px_3px_rgba(15,23,42,0.1)] dark:border-white/[0.1] dark:from-[#232734] dark:to-[#1b1e28] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.3)]",
        ghost:
          "border-transparent text-muted-foreground hover:border-black/[0.08] hover:bg-gradient-to-b hover:from-white hover:to-[#f4f5f7] hover:text-foreground hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_1px_2px_rgba(15,23,42,0.06)] active:translate-y-[0.5px] active:shadow-[inset_0_1.5px_2.5px_rgba(15,23,42,0.1)] dark:hover:border-white/[0.1] dark:hover:from-[#252a38] dark:hover:to-[#1d212d] dark:hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_1px_2px_rgba(0,0,0,0.3)]",
        link: "border-transparent text-foreground underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-lg gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-xl px-6 has-[>svg]:px-4",
        icon: "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
