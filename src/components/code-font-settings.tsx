import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslation } from "@/i18n";
import { codeFontStyle } from "@/lib/code-font";
import { listFontFamilies } from "@/lib/font-families";
import { defaultPrefs, normalizeCodeFontFamily } from "@/lib/prefs";
import { isComposingKey } from "@/lib/shortcuts";
import type { AppPrefs } from "@/types/git";

function useFontFamilies(family: string) {
  const [families, setFamilies] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void listFontFamilies().catch(() => []).then(names => {
      if (live) setFamilies(names);
    });
    return () => { live = false; };
  }, []);
  return useMemo(() => {
    const unique = new Map<string, string>();
    for (const name of [...families, family]) {
      if (name && normalizeCodeFontFamily(name) === name) unique.set(name.toLowerCase(), name);
    }
    return [...unique.values()].sort((a, b) => a.localeCompare(b));
  }, [families, family]);
}

function fontOptions(families: string[], search: string): (string | null)[] {
  if (!search) return ["", ...families, null];
  const filter = search.toLowerCase();
  const prefixes: string[] = [];
  const others: string[] = [];
  for (const family of families) {
    const name = family.toLowerCase();
    if (name.startsWith(filter)) prefixes.push(family);
    else if (name.includes(filter)) others.push(family);
  }
  const matches = [...prefixes, ...others];
  return prefixes.some(name => name.toLowerCase() === filter) ? matches : [...matches, null];
}

function FamilyPicker({ family, size, onChoose }: {
  family: string;
  size: number;
  onChoose: (name: string, custom: boolean) => void;
}) {
  const { t } = useTranslation();
  const families = useFontFamilies(family);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const highlighted = useRef<HTMLButtonElement>(null);
  const search = query?.trim() ?? "";
  const options = useMemo(() => fontOptions(families, search), [families, search]);
  const initial = search ? options[0] : family;
  const index = Math.max(0, options.indexOf(active === undefined ? initial : active));
  const selected = options[index];
  const open = query !== null;
  const defaultLabel = t("desktop.settingsDialog.codeFont.default");
  const customLabel = search ? t("desktop.settingsDialog.codeFont.useCustom", { name: search }) : t("desktop.settingsDialog.codeFont.custom");

  useEffect(() => {
    highlighted.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, index, search]);

  function show(value: string | null) {
    setQuery(value);
    setActive(undefined);
  }

  function choose(name: string | null) {
    show(null);
    onChoose(name ?? (search || family), name === null);
  }

  return <div className="grid min-w-0 gap-2">
    <Label htmlFor="code-font-family">{t("desktop.settingsDialog.codeFont.family")}</Label>
    <Popover.Root open={open} onOpenChange={next => show(next ? "" : null)}>
      <Popover.Trigger asChild>
        <Button id="code-font-family" variant="outline" className="min-w-0 justify-between font-normal"
          onKeyDown={event => {
            if (isComposingKey(event.nativeEvent) || event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              show("");
            } else if (event.key.length === 1 && event.key !== " ") {
              event.preventDefault();
              show(event.key);
            }
          }}>
          <span className="truncate">{family || defaultLabel}</span><ChevronDownIcon />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} collisionPadding={8}
          aria-label={t("desktop.settingsDialog.codeFont.family")}
          className="z-50 flex max-h-[min(21rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) flex-col rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
          onOpenAutoFocus={event => {
            event.preventDefault();
            input.current?.focus();
          }}
          onEscapeKeyDown={event => { if (isComposingKey(event)) event.preventDefault(); }}>
          <Input ref={input} role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={open}
            aria-label={t("desktop.settingsDialog.codeFont.search")} placeholder={t("desktop.settingsDialog.codeFont.search")}
            aria-controls={listId} aria-activedescendant={`${listId}-${index}`}
            value={query ?? ""} onChange={event => show(event.target.value)}
            onKeyDown={event => {
              if (isComposingKey(event.nativeEvent)) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const delta = event.key === "ArrowDown" ? 1 : -1;
                setActive(options[(index + delta + options.length) % options.length]);
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(selected);
              } else if (event.key === "Tab") {
                show(null);
              }
            }} />
          <div role="listbox" id={listId} aria-label={t("desktop.settingsDialog.codeFont.family")}
            className="my-1 min-h-0 overflow-y-auto overscroll-contain">
            {options.map((name, i) => (
              <button key={name ?? "custom-option:"} type="button" role="option" tabIndex={-1}
                id={`${listId}-${i}`} aria-selected={index === i} ref={index === i ? highlighted : undefined}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
                onMouseDown={event => event.preventDefault()} onMouseMove={() => setActive(name)} onClick={() => choose(name)}>
                <span className="size-4 shrink-0">{name === family && <CheckIcon className="size-4" />}</span>
                <span className="truncate">{name === null ? customLabel : name || defaultLabel}</span>
              </button>
            ))}
          </div>
          <code className="shrink-0 truncate rounded bg-muted px-2 py-1"
            style={codeFontStyle({ codeFontFamily: selected ?? normalizeCodeFontFamily(search || family), codeFontSize: size })}>
            {t("desktop.settingsDialog.codeFont.sample")}
          </code>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </div>;
}

function validCustomFamily(value: string) {
  return value.trim() !== "" && normalizeCodeFontFamily(value) === value.trim();
}

export function CodeFontSettings({ prefs, save }: {
  prefs: AppPrefs;
  save: (patch: Partial<AppPrefs>) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const { codeFontFamily: family, codeFontSize: size } = prefs;
  const [custom, setCustom] = useState<string | null>(null);
  const invalid = custom !== null && !validCustomFamily(custom);
  const error = invalid ? t("desktop.settingsDialog.codeFont.invalid") : "";
  const errorId = useId();

  function choose(name: string, isCustom: boolean) {
    setCustom(isCustom ? name : null);
    if (isCustom && !validCustomFamily(name)) return;
    if (name.trim() !== family) void save({ codeFontFamily: name.trim() });
  }

  return <section className="grid gap-4">
    <h3 className="flex items-center gap-3 text-sm font-semibold tracking-wide text-foreground">
      {t("desktop.settingsDialog.codeFont.title")}
      <span className="h-px flex-1 bg-border" />
    </h3>
    <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
      <FamilyPicker family={family} size={size} onChoose={choose} />
      <div className="grid gap-2">
        <Label htmlFor="code-font-size">{t("desktop.settingsDialog.codeFont.size")}</Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button id="code-font-size" variant="outline" className="justify-between font-normal">
              {t("desktop.settingsDialog.codeFont.pixels", { size })}<ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width)">
            {Array.from({ length: 8 }, (_, i) => i + 11).map(value => (
              <DropdownMenuItem key={value} onClick={() => void save({ codeFontSize: value })}>
                <span className="min-w-4">{value === size && <CheckIcon className="size-3.5" />}</span>
                {t("desktop.settingsDialog.codeFont.pixels", { size: value })}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
    {custom !== null && <div className="grid gap-2">
      <Input aria-label={t("desktop.settingsDialog.codeFont.name")} placeholder={t("desktop.settingsDialog.codeFont.name")}
        value={custom} onChange={event => choose(event.target.value, true)}
        ref={input => { input?.setCustomValidity(error); }} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined} />
      {invalid && <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p>}
    </div>}
    <div className="flex min-w-0 items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1"
        style={codeFontStyle({ codeFontFamily: family, codeFontSize: size })}>{t("desktop.settingsDialog.codeFont.sample")}</code>
      <Button variant="outline" size="sm" onClick={() => {
        setCustom(null);
        void save({ codeFontFamily: defaultPrefs.codeFontFamily, codeFontSize: defaultPrefs.codeFontSize });
      }}>{t("desktop.settingsDialog.codeFont.reset")}</Button>
    </div>
  </section>;
}
