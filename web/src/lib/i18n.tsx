"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import type { CategoryNames } from "./api";

export type Locale = "zh-CN" | "en";
type Value = string | number | undefined | null;
type Translator = (message: string, ...values: Value[]) => string;
type Pattern = { regex: RegExp; indices: number[] };
type TemplateEntry = { chinese: string; english: string; source: Pattern; target: Pattern };

const STORAGE_KEY = "torchcode_language";
const listeners = new Set<() => void>();

let preference: Locale | undefined;
let englishDict: Record<string, string> | null = null;
let englishPromise: Promise<Record<string, string>> | null = null;
let reverseMap: Map<string, string> | null = null;
let templateEntries: TemplateEntry[] | null = null;
let dictVersion = 0;

function notify() {
  for (const listener of listeners) listener();
}

function isLocale(value: string | null): value is Locale {
  return value === "zh-CN" || value === "en";
}

function browserLocale(): Locale {
  if (preference) return preference;
  if (typeof window === "undefined") return "zh-CN";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLocale(saved)) return saved;
  } catch { /* Keep language switching available without browser storage. */ }
  return navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  function onStorage(event: StorageEvent) {
    if (event.key === STORAGE_KEY) { preference = undefined; listener(); }
  }
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

function loadEnglishDictionary() {
  if (englishDict) return Promise.resolve(englishDict);
  if (!englishPromise) {
    englishPromise = import("./translations").then((mod) => {
      englishDict = mod.ENGLISH;
      dictVersion += 1;
      notify();
      return mod.ENGLISH;
    });
  }
  return englishPromise;
}

function setLocale(locale: Locale) {
  preference = locale;
  try { localStorage.setItem(STORAGE_KEY, locale); } catch { /* The current session still remembers it. */ }
  if (locale === "en" && !englishDict) void loadEnglishDictionary();
  notify();
}

function interpolate(message: string, values: Value[]) {
  if (!values.length) return message;
  return message.replace(/\{(\d+)\}/g, (placeholder, index) => index in values ? String(values[index] ?? "") : placeholder);
}

function patternFor(message: string): Pattern {
  const indices: number[] = [];
  const pattern = message.split(/(\{\d+\})/).map((part) => {
    const match = part.match(/^\{(\d+)\}$/);
    if (match) { indices.push(Number(match[1])); return "([\\s\\S]*?)"; }
    return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("");
  return { regex: new RegExp(`^${pattern}$`), indices };
}

function getReverseMap() {
  if (!englishDict) return null;
  if (!reverseMap) {
    reverseMap = new Map(Object.entries(englishDict).map(([chinese, english]) => [english, chinese]));
  }
  return reverseMap;
}

const HAS_CJK_RE = /[\u4e00-\u9fff]/;

function hasLiteralTemplateText(template: string): boolean {
  return template.replace(/\{\d+\}/g, "").trim().length > 0;
}

function getTemplates() {
  if (!englishDict) return null;
  if (!templateEntries) {
    templateEntries = Object.entries(englishDict)
      .filter(
        ([key, value]) =>
          /\{\d+\}/.test(key) &&
          key !== "{0}：{1}" &&
          hasLiteralTemplateText(key) &&
          hasLiteralTemplateText(value),
      )
      .map(([chinese, english]) => ({
        chinese,
        english,
        source: patternFor(chinese),
        target: patternFor(english),
      }));
  }
  return templateEntries;
}

export function translateFor(locale: Locale, message: string, ...values: Value[]): string {
  if (!message) return message;
  if (message.startsWith("Value error, ")) return translateFor(locale, message.slice(13));
  if (locale === "en") {
    if (!englishDict) {
      void loadEnglishDictionary();
      return interpolate(message, values);
    }
    if (Object.hasOwn(englishDict, message)) {
      const resolved = englishDict[message];
      if (resolved && resolved !== message) return interpolate(resolved, values);
    }
  } else {
    if (!englishDict) return interpolate(message, values);
    const reverse = getReverseMap()?.get(message);
    if (reverse !== undefined) return interpolate(reverse, values);
    if (values.length || Object.hasOwn(englishDict, message) || HAS_CJK_RE.test(message)) {
      return interpolate(message, values);
    }
  }

  if (values.length) return interpolate(message, values);
  if (message.includes("\n")) return message.split("\n").map((line) => translateFor(locale, line)).join("\n");

  const templates = getTemplates();
  if (templates) {
    for (const entry of templates) {
      const source = locale === "en" ? entry.source : entry.target;
      const match = message.match(source.regex);
      if (!match) continue;
      const captures: string[] = [];
      source.indices.forEach((index, position) => { captures[index] = match[position + 1]; });
      return interpolate(locale === "en" ? entry.english : entry.chinese, captures);
    }
  }
  return message;
}

export function translate(message: string, ...values: Value[]) {
  return translateFor(browserLocale(), message, ...values);
}

type LanguageContextValue = { categoryLabel: (category: CategoryNames) => string; locale: Locale; setLocale: (locale: Locale) => void; t: Translator };
const LanguageContext = createContext<LanguageContextValue | null>(null);

function getSnapshot() {
  return `${browserLocale()}:${dictVersion}`;
}

function getServerSnapshot() {
  return "zh-CN:0";
}

const ROUTE_TITLES: Record<string, [string, string]> = {
  "/": ["总览", "Overview"],
  "/problems": ["题库", "Problems"],
  "/study-plans": ["题集", "Study Plans"],
  "/projects": ["项目库", "Projects"],
  "/documents": ["文档书架", "Document Bookshelf"],
  "/wishlist": ["许愿池", "Wish Pool"],
  "/environments": ["运行环境", "Environments"],
  "/categories": ["分类管理", "Categories"],
  "/lounge": ["Torch Café 聊天室", "Torch Café Lounge"],
  "/visual-assets": ["视觉资产", "Visual Assets"],
  "/architecture": ["网站架构", "Architecture"],
  "/architecture/database": ["数据库设计", "Database Design"],
  "/architecture/quality": ["质量实测", "Quality Report"],
  "/architecture/standards": ["标准与透明流程", "Standards"],
  "/me": ["我的账号", "Account"],
  "/login": ["登录", "Sign in"],
};

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const rawLocale = snapshot.split(":")[0];
  const locale: Locale = isLocale(rawLocale) ? rawLocale : "zh-CN";
  const loadedVersion = Number(snapshot.split(":")[1] || "0");

  useEffect(() => {
    if (locale === "en" && !englishDict) void loadEnglishDictionary();
  }, [locale]);

  const t = useCallback<Translator>(
    (message, ...values) => translateFor(locale, message, ...values),
    // Re-create translator when async English dictionary finishes loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale, loadedVersion],
  );

  useEffect(() => {
    document.documentElement.lang = locale;
    const syncTitle = () => {
      const mapped = pathname ? ROUTE_TITLES[pathname] : undefined;
      if (mapped) {
        const expected = `${locale === "en" ? mapped[1] : mapped[0]} · TorchCode`;
        if (document.title !== expected) document.title = expected;
        return;
      }
      const suffix = " · TorchCode";
      if (document.title.endsWith(suffix)) {
        const prefix = document.title.slice(0, -suffix.length);
        const translated = translateFor(locale, prefix);
        if (translated && translated !== prefix) {
          const expected = `${translated}${suffix}`;
          if (document.title !== expected) document.title = expected;
        }
      }
    };
    syncTitle();
    const observer = new MutationObserver(syncTitle);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [locale, loadedVersion, pathname]);

  const categoryLabel = useCallback(({ name, name_zh, name_en }: CategoryNames) => {
    if (locale === "zh-CN") return name_zh || name;
    if (name_en) return name_en;
    return t(name_zh || name);
  }, [locale, t]);

  const value = useMemo(() => ({ locale, setLocale, t, categoryLabel }), [locale, t, categoryLabel]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const value = useContext(LanguageContext);
  if (!value) throw new Error("LanguageProvider is required");
  return value;
}
