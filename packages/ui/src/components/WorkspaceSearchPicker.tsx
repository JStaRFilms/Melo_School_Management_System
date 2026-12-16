"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { workspaceControlClass, workspaceInputClass } from "./WorkspaceRecords";

type SearchOption = { id: string; searchText: string };
const resultLimit = 50;

export function WorkspaceSearchPicker<Option extends SearchOption>({ label, placeholder, options, selected, onChange, renderOption, disabled }: {
  label: string;
  placeholder: string;
  options: readonly Option[];
  selected?: { id: string; label: string };
  onChange: (option: Option | undefined) => void;
  renderOption: (option: Option) => ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string>();
  const [activeId, setActiveId] = useState<string>();
  const expanded = open && !disabled;
  const words = query ? query.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
  const matches = !expanded ? [] : words.length ? options.filter(option => {
    const text = option.searchText.toLowerCase();
    return words.every(word => text.includes(word));
  }) : options;
  const results = matches.slice(0, resultLimit);
  const active = results.find(option => option.id === activeId);
  const listId = `${id}-options`;
  const optionId = (option: Option) => `${id}-option-${option.id}`;

  function close() {
    setOpen(false);
    setQuery(undefined);
    setActiveId(undefined);
  }

  function choose(option: Option) {
    onChange(option);
    close();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && expanded) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Enter" && expanded) {
      event.preventDefault();
      const option = active ?? (results.length === 1 ? results[0] : undefined);
      if (option) choose(option);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!expanded) setOpen(true);
      const available = expanded ? results : options.slice(0, resultLimit);
      const index = active ? available.indexOf(active) : -1;
      const next = event.key === "ArrowDown" ? Math.min(index + 1, available.length - 1)
        : index < 0 ? available.length - 1 : Math.max(0, index - 1);
      const option = available[next];
      setActiveId(option?.id);
      if (option) requestAnimationFrame(() => document.getElementById(optionId(option))?.scrollIntoView?.({ block: "nearest" }));
    }
  }

  return <div className="relative grid min-w-0 gap-1">
    <label htmlFor={id} className="text-xs font-extrabold">{label}</label>
    <div className="flex gap-2">
      <input id={id} ref={inputRef} role="combobox" aria-autocomplete="list" aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined} aria-activedescendant={active && optionId(active)}
        autoComplete="off" placeholder={placeholder} className={workspaceInputClass} disabled={disabled}
        value={query ?? selected?.label ?? ""} onChange={event => {
          if (selected && query === undefined) onChange(undefined);
          setOpen(true);
          setQuery(event.target.value);
          setActiveId(undefined);
        }} onFocus={event => event.currentTarget.select()} onClick={event => {
          if (!expanded) event.currentTarget.select();
          setOpen(true);
        }} onBlur={close} onKeyDown={handleKey} />
      {selected && <button type="button" className={`${workspaceControlClass} shrink-0`} aria-label={`Clear ${label.toLowerCase()} selection`} disabled={disabled}
        onMouseDown={event => event.preventDefault()} onClick={() => {
        onChange(undefined);
        setQuery(undefined);
        setActiveId(undefined);
        setOpen(true);
        inputRef.current?.focus();
      }}>Clear</button>}
    </div>
    {expanded && <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-lg border border-ui-border bg-ui-surface shadow-lg">
      <ul role="listbox" aria-label={label} id={listId} className="max-h-64 overflow-y-auto overscroll-contain divide-y divide-ui-border">
        {results.map(option => <li key={option.id} id={optionId(option)} role="option" aria-selected={option.id === selected?.id}
          className={`cursor-pointer px-3 py-2 hover:bg-ui-surface-subtle ${option === active ? "bg-ui-surface-subtle outline outline-2 -outline-offset-2 outline-ui-accent-fg" : ""}`}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>{renderOption(option)}</li>)}
      </ul>
      {(!results.length || matches.length > resultLimit) && <p role="status" className="px-3 py-2 text-xs text-ui-fg-muted">
        {!results.length ? (words.length ? "No matches. Try another search." : "No options available.") : `Showing the first ${resultLimit} matches. Type to narrow the list.`}
      </p>}
    </div>}
  </div>;
}
