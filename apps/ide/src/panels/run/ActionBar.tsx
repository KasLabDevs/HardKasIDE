import clsx from "clsx";
import { Command } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { openPalette } from "@/shell/actions";
import { useRunAction } from "@/store/runAction";
import { CommandCard, type Outcome } from "./CommandCard";
import type { CommandSpec } from "./commandSpec";

/** The thing the actions work on (a compile record, a covenant, an escrow, a token, a proof, a file) and what it fills in. */
export interface ActionItem {
  key: string;
  label: string;
  detail?: string;
  preset: Readonly<Record<string, string>>;
  /** The item actions (spec ids) that apply to this item; all of them when absent. */
  actions?: ReadonlyArray<string>;
  /** Items with a group are shown under it in the dropdown, groups in the order they first appear. */
  group?: string;
}

function groupItems(items: ReadonlyArray<ActionItem>): Array<[string | undefined, ActionItem[]]> {
  const out = new Map<string | undefined, ActionItem[]>();
  for (const i of items) {
    const list = out.get(i.group);
    if (list) list.push(i);
    else out.set(i.group, [i]);
  }
  return [...out.entries()];
}

/**
 * The actions of one selected item as a row of buttons, then the actions that need no item. One action is open at a
 * time, below the buttons, already filled in from the item. Replaces the stack of folded cards: you see what you can
 * do with what you picked, and nothing else. The command palette (Ctrl+K) lists every action of every tab too.
 */
export function ActionBar({
  item,
  noun,
  itemSpecs,
  otherSpecs = [],
  otherTitle = "Other actions",
  paletteQuery,
  initialOpen,
  onOutcome
}: {
  item: ActionItem | null;
  noun: string;
  itemSpecs: ReadonlyArray<CommandSpec>;
  otherSpecs?: ReadonlyArray<CommandSpec>;
  otherTitle?: string;
  paletteQuery?: string;
  initialOpen?: string;
  onOutcome?: (outcome: Outcome) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(initialOpen ?? null);
  const request = useRunAction((s) => s.request);
  const cardRef = useRef<HTMLDivElement>(null);

  // An action asked for from the command palette: open it here when it is one of ours.
  useEffect(() => {
    if (!request) return;
    if (![...itemSpecs, ...otherSpecs].some((s) => s.id === request.specId)) return;
    if (!useRunAction.getState().take(request.specId)) return;
    setOpenId(request.specId);
    requestAnimationFrame(() => cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }, [request, itemSpecs, otherSpecs]);

  const openSpec = [...itemSpecs, ...otherSpecs].find((s) => s.id === openId) ?? null;
  // An item may say which of the item actions apply to it (a receipt cannot be profiled, only a plan can).
  const allowed = item?.actions;
  const shownItemSpecs = allowed ? itemSpecs.filter((s) => allowed.includes(s.id)) : itemSpecs;
  const onItem = openSpec ? shownItemSpecs.includes(openSpec) : false;
  const toggle = (id: string) => setOpenId((cur) => (cur === id ? null : id));

  return (
    <div className="space-y-2.5">
      {itemSpecs.length > 0 && (
        <div className="space-y-1">
          <div className="text-fg-muted">{item ? `What you can do with this ${noun}` : `With ${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun} (none picked: fill it in by hand)`}</div>
          <Chips specs={shownItemSpecs} openId={openId} onToggle={toggle} />
        </div>
      )}
      {otherSpecs.length > 0 && (
        <div className="space-y-1">
          <div className="text-fg-muted">{otherTitle}</div>
          <Chips specs={otherSpecs} openId={openId} onToggle={toggle} />
        </div>
      )}
      {paletteQuery && (
        <button type="button" onClick={() => openPalette(paletteQuery)} className="inline-flex items-center gap-1 text-[12px] text-fg-muted hover:text-accent cursor-pointer" title="Every action of Deploy & Run in the command palette">
          <Command size={12} /> More actions… <kbd className="border border-border rounded px-1">Ctrl+K</kbd>
        </button>
      )}
      {openSpec && (
        <div ref={cardRef}>
          <CommandCard key={`${openSpec.id}-${onItem ? (item?.key ?? "") : ""}`} spec={openSpec} defaultOpen preset={onItem ? item?.preset : undefined} onOutcome={onOutcome} />
        </div>
      )}
    </div>
  );
}

function Chips({ specs, openId, onToggle }: { specs: ReadonlyArray<CommandSpec>; openId: string | null; onToggle: (id: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {specs.map((s) => {
        const active = s.id === openId;
        return (
          <button
            key={s.id}
            type="button"
            aria-pressed={active}
            data-testid={`action-${s.id}`}
            onClick={() => onToggle(s.id)}
            title={s.summary}
            className={clsx(
              "rounded border px-2 py-1 text-[12px] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
              active ? "border-accent bg-accent/10 text-accent" : "border-border bg-bg-elev/60 text-fg hover:bg-bg-hover/60"
            )}
          >
            {s.title}
            {(s.alpha || s.experimental) && <span className="ml-1 text-[11px] text-warn">{s.experimental ? "exp" : "alpha"}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A list of items to pick from (shown as a dropdown when there are several) and the action bar of the one picked. */
export function ItemActions({
  title,
  note,
  empty,
  items,
  ...bar
}: {
  title: string;
  note?: string;
  empty: string;
  items: ReadonlyArray<ActionItem>;
} & Omit<Parameters<typeof ActionBar>[0], "item">) {
  const [selected, setSelected] = useState<string | null>(null);
  const item = items.find((i) => i.key === selected) ?? items[0] ?? null;
  return (
    <div className="space-y-2">
      <div>
        <div className="label !mb-0">{title}</div>
        {note && <p className="text-fg-muted leading-snug">{note}</p>}
      </div>
      {items.length === 0 ? (
        <div className="text-fg-muted">{empty}</div>
      ) : (
        <select aria-label={title} className="input" value={item?.key ?? ""} onChange={(e) => setSelected(e.target.value)}>
          {groupItems(items).map(([group, list]) => {
            const options = list.map((i) => (
              <option key={i.key} value={i.key}>
                {i.label}
                {i.detail ? ` · ${i.detail}` : ""}
              </option>
            ));
            return group ? (
              <optgroup key={group} label={`${group} (${list.length})`}>
                {options}
              </optgroup>
            ) : (
              options
            );
          })}
        </select>
      )}
      <ActionBar item={item} {...bar} />
    </div>
  );
}
