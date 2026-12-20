"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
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
let dictPromise: Promise<Record<string, string>> | null = null;
let reverseMap: Map<string, string> | null = null;
let templateEntries: TemplateEntry[] | null = null;
let dictVersion = 0;

function notify() {
  for (const listener of listeners) listener();
}

function browserLocale(): Locale {
  if (preference) return preference;
  if (typeof window === "undefined") return "zh-CN";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "zh-CN") return saved;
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
  if (!dictPromise) {
    dictPromise = import("./translations").then((module) => {
      englishDict = module.ENGLISH;
      dictVersion += 1;
      notify();
      return module.ENGLISH;
    });
  }
  return dictPromise;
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
  if (!englishDict) {
    if (locale === "en") void loadEnglishDictionary();
    return interpolate(message, values);
  }
  const exact = locale === "en" ? englishDict[message] : getReverseMap()?.get(message);
  if (exact !== undefined) return interpolate(exact, values);
  if (values.length || (locale === "zh-CN" && (Object.hasOwn(englishDict, message) || HAS_CJK_RE.test(message)))) {
    return interpolate(message, values);
  }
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

const DEFAULT_CATEGORY_NAMES = new Set(["基础算子", "损失函数", "归一化与正则化", "模型结构", "优化与训练", "推理与分词", "训练调试"]);

type LanguageContextValue = { categoryLabel: (category: CategoryNames) => string; locale: Locale; setLocale: (locale: Locale) => void; t: Translator };
const LanguageContext = createContext<LanguageContextValue | null>(null);

function getSnapshot() {
  return `${browserLocale()}:${dictVersion}`;
}

function getServerSnapshot() {
  return "zh-CN:0";
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const locale = (snapshot.startsWith("en:") ? "en" : "zh-CN") as Locale;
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
    document.title = locale === "en" ? "TorchCode · ML Code Practice" : "TorchCode · 机器学习代码练习";
  }, [locale]);
  const categoryLabel = useCallback(({ name, name_zh, name_en }: CategoryNames) => {
    if (locale === "zh-CN") return name_zh || name;
    return name_en || (DEFAULT_CATEGORY_NAMES.has(name) ? t(name) : name);
  }, [locale, t]);
  const value = useMemo(() => ({ locale, setLocale, t, categoryLabel }), [locale, t, categoryLabel]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const value = useContext(LanguageContext);
  if (!value) throw new Error("LanguageProvider is required");
  return value;
}
