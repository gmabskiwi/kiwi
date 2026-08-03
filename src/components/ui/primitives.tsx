/**
 * Small shadcn/ui-style primitives, kept local so the whole app installs with
 * a plain `npm install` and no CLI generation step.
 */

import * as React from "react";
import { cn } from "@/lib/utils";

export function Card({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return (
    <div
      className={cn(
        "rounded-lg border border-terminal-700/60 bg-terminal-900/70 shadow-sm backdrop-blur",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return <div className={cn("flex flex-col gap-1 p-4 pb-2", className)} {...props} />;
}

export function CardTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>): React.JSX.Element {
  return (
    <h3
      className={cn("text-sm font-semibold tracking-wide text-terminal-100", className)}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>): React.JSX.Element {
  return <p className={cn("text-xs leading-relaxed text-terminal-400", className)} {...props} />;
}

export function CardContent({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return <div className={cn("p-4 pt-2", className)} {...props} />;
}

const badgeTones = {
  neutral: "border-terminal-600 bg-terminal-800 text-terminal-300",
  good: "border-good-500/40 bg-good-500/10 text-good-500",
  warn: "border-warn-500/40 bg-warn-500/10 text-warn-500",
  bad: "border-bad-500/40 bg-bad-500/10 text-bad-500",
  info: "border-info-500/40 bg-info-500/10 text-info-500",
  ore: "border-ore-500/40 bg-ore-500/10 text-ore-400",
} as const;

export type BadgeTone = keyof typeof badgeTones;

export function Badge({
  tone = "neutral",
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }): React.JSX.Element {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider",
        badgeTones[tone],
        className,
      )}
      {...props}
    />
  );
}

export function Separator({ className }: { className?: string }): React.JSX.Element {
  return <div className={cn("h-px w-full bg-terminal-700/60", className)} />;
}

/**
 * Plain-English tooltip. Uses the native title attribute plus a visible hover
 * card so the explanation works with a keyboard and on touch.
 */
export function InfoTip({ text }: { text: string }): React.JSX.Element {
  return (
    <span className="group relative inline-flex align-middle">
      <button
        type="button"
        aria-label={text}
        title={text}
        className="ml-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-terminal-600 text-[9px] leading-none text-terminal-400 transition-colors hover:border-ore-500 hover:text-ore-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-ore-500"
      >
        ?
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1 w-64 -translate-x-1/2 rounded border border-terminal-600 bg-terminal-850 p-2 text-[11px] leading-relaxed font-normal normal-case tracking-normal text-terminal-200 opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

export function Table({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableElement>): React.JSX.Element {
  return (
    <div className="w-full overflow-x-auto">
      <table className={cn("w-full min-w-full border-collapse text-xs", className)} {...props} />
    </div>
  );
}

export function Th({
  className,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement>): React.JSX.Element {
  return (
    <th
      className={cn(
        "border-b border-terminal-700 px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-terminal-400",
        className,
      )}
      {...props}
    />
  );
}

export function Td({
  className,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement>): React.JSX.Element {
  return (
    <td
      className={cn("border-b border-terminal-800/70 px-2 py-1.5 align-top", className)}
      {...props}
    />
  );
}

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-terminal-800 pb-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-terminal-100">{title}</h1>
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-terminal-400">{description}</p>
      </div>
      {children}
    </header>
  );
}

export function EmptyState({
  title,
  body,
}: {
  title: string;
  body: string;
}): React.JSX.Element {
  return (
    <Card className="border-dashed">
      <CardContent className="py-8 text-center">
        <p className="text-sm font-medium text-terminal-200">{title}</p>
        <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-terminal-400">{body}</p>
      </CardContent>
    </Card>
  );
}
