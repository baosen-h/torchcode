"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { i18n as I18nInstance } from "i18next";
import type { CategoryNames } from "./api";

export type Locale = "zh-CN" | "en" | "ja";
type Value = string | number | undefined | null;
type Translator = (message: string, ...values: Value[]) => string;
type Pattern = { regex: RegExp; indices: number[] };
type TemplateEntry = { chinese: string; english: string; source: Pattern; target: Pattern };

const STORAGE_KEY = "torchcode_language";
const SUPPORTED_LOCALES: readonly Locale[] = ["zh-CN", "en", "ja"];
const listeners = new Set<() => void>();

let preference: Locale | undefined;
let i18nEngine: I18nInstance | null = null;
let i18nInitPromise: Promise<I18nInstance> | null = null;
let englishDict: Record<string, string> | null = null;
let japaneseDict: Record<string, string> | null = null;
let englishPromise: Promise<Record<string, string>> | null = null;
let japanesePromise: Promise<Record<string, string>> | null = null;
let reverseMap: Map<string, string> | null = null;
let templateEntries: TemplateEntry[] | null = null;
let dictVersion = 0;

function notify() {
  for (const listener of listeners) listener();
}

function isLocale(value: string | null): value is Locale {
  return value === "zh-CN" || value === "en" || value === "ja";
}

function browserLocale(): Locale {
  if (preference) return preference;
  if (typeof window === "undefined") return "zh-CN";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLocale(saved)) return saved;
  } catch { /* Keep language switching available without browser storage. */ }
  const nav = navigator.language.toLowerCase();
  if (nav.startsWith("zh")) return "zh-CN";
  if (nav.startsWith("ja")) return "ja";
  return "en";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  function onStorage(event: StorageEvent) {
    if (event.key === STORAGE_KEY) { preference = undefined; listener(); }
  }
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

function ensureI18nEngine(): Promise<I18nInstance> {
  if (i18nEngine) return Promise.resolve(i18nEngine);
  if (!i18nInitPromise) {
    i18nInitPromise = import("i18next").then(async ({ createInstance }) => {
      const inst = createInstance();
      await inst.init({
        lng: browserLocale(),
        fallbackLng: {
          ja: ["en", "zh-CN"],
          en: ["zh-CN"],
          default: ["zh-CN"],
        },
        supportedLngs: [...SUPPORTED_LOCALES],
        resources: {
          "zh-CN": { translation: {} },
          en: { translation: {} },
          ja: { translation: {} },
        },
        nsSeparator: false,
        keySeparator: false,
        interpolation: { escapeValue: false },
      });
      i18nEngine = inst;
      return inst;
    });
  }
  return i18nInitPromise;
}

function loadEnglishDictionary() {
  if (englishDict && i18nEngine) return Promise.resolve(englishDict);
  if (!englishPromise) {
    englishPromise = Promise.all([ensureI18nEngine(), import("./translations")]).then(([inst, module]) => {
      englishDict = module.ENGLISH;
      inst.addResourceBundle("en", "translation", module.ENGLISH, true, true);
      dictVersion += 1;
      notify();
      return module.ENGLISH;
    });
  }
  return englishPromise;
}

function loadJapaneseDictionary() {
  if (japaneseDict && englishDict && i18nEngine) return Promise.resolve(japaneseDict);
  if (!japanesePromise) {
    japanesePromise = Promise.all([ensureI18nEngine(), loadEnglishDictionary(), import("./translations-ja")]).then(([inst, , jaModule]) => {
      japaneseDict = jaModule.JAPANESE;
      inst.addResourceBundle("ja", "translation", jaModule.JAPANESE, true, true);
      dictVersion += 1;
      notify();
      return jaModule.JAPANESE;
    });
  }
  return japanesePromise;
}

function ensureDictionaryFor(locale: Locale) {
  if (locale === "en" && (!englishDict || !i18nEngine)) void loadEnglishDictionary();
  else if (locale === "ja" && (!japaneseDict || !englishDict || !i18nEngine)) void loadJapaneseDictionary();
}

function setLocale(locale: Locale) {
  preference = locale;
  try { localStorage.setItem(STORAGE_KEY, locale); } catch { /* The current session still remembers it. */ }
  ensureDictionaryFor(locale);
  if (i18nEngine) void i18nEngine.changeLanguage(locale);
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
  ensureDictionaryFor(locale);

  if (locale !== "zh-CN") {
    if (i18nEngine && i18nEngine.exists(message, { lng: locale })) {
      const resolved = i18nEngine.t(message, { lng: locale });
      if (resolved && resolved !== message) return interpolate(resolved, values);
    }
    if (!englishDict) return interpolate(message, values);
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
      const source = locale === "zh-CN" ? entry.target : entry.source;
      const match = message.match(source.regex);
      if (!match) continue;
      const captures: string[] = [];
      source.indices.forEach((index, position) => { captures[index] = match[position + 1]; });
      const targetKey = locale === "zh-CN" ? entry.chinese : entry.english;
      const localized = locale === "ja" && i18nEngine?.exists(entry.chinese, { lng: "ja" })
        ? i18nEngine.t(entry.chinese, { lng: "ja" })
        : targetKey;
      return interpolate(localized, captures);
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
  const rawLocale = snapshot.split(":")[0];
  const locale: Locale = isLocale(rawLocale) ? rawLocale : "zh-CN";
  const loadedVersion = Number(snapshot.split(":")[1] || "0");

  useEffect(() => {
    ensureDictionaryFor(locale);
    if (i18nEngine && i18nEngine.language !== locale) {
      void i18nEngine.changeLanguage(locale);
    }
  }, [locale]);

  const t = useCallback<Translator>(
    (message, ...values) => translateFor(locale, message, ...values),
    // Re-create translator when async i18next resource bundles finish loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale, loadedVersion],
  );

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title =
      locale === "en"
        ? "TorchCode · ML Code Practice"
        : locale === "ja"
          ? "TorchCode · ML コード演習"
          : "TorchCode · 机器学习代码练习";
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
