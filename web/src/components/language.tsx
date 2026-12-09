"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { translator, type Language, type Message } from "@/lib/translations";

const LANGUAGE_KEY = "tidedeal:language";
let unsavedLanguage: Language | undefined;

function readLanguage(): Language {
  if (unsavedLanguage) return unsavedLanguage;
  try { return localStorage.getItem(LANGUAGE_KEY) === "ko" ? "ko" : "en"; }
  catch { return "en"; }
}

function subscribeLanguage(listener: () => void) {
  window.addEventListener(LANGUAGE_KEY, listener);
  return () => window.removeEventListener(LANGUAGE_KEY, listener);
}

function changeLanguage(language: Language) {
  try {
    localStorage.setItem(LANGUAGE_KEY, language);
    unsavedLanguage = undefined;
  } catch {
    unsavedLanguage = language;
  }
  window.dispatchEvent(new Event(LANGUAGE_KEY));
}

const defaultLanguage = (): Language => "en";

export function useAppLanguage(title: Message) {
  const language = useSyncExternalStore(subscribeLanguage, readLanguage, defaultLanguage);
  const t = useMemo(() => translator(language), [language]);
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t(title);
  }, [language, t, title]);
  return { language, t };
}

export function LanguageButton({ language }: { language: Language }) {
  const alternate = language === "en" ? "ko" : "en";
  return <Button type="button" variant="outline" size="sm" className="px-2.5" onClick={() => changeLanguage(alternate)}
    aria-label={translator(language)(language === "en" ? "Switch to Korean" : "Switch to English")}>
    <Languages size={15} aria-hidden="true" /><span lang={alternate}>{alternate === "ko" ? "한국어" : "English"}</span>
  </Button>;
}
