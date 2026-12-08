"use client";
import { useEffect, useState } from "react";

// Persist only identifiers, scoped to the workspace; names and addresses never enter storage.
export function usePrintSelection(scope: string) {
  const key = `forbes:postal-selection:v1:${scope}`;
  const [ids, setIds] = useState<string[]>([]);
  const [loadedKey, setLoadedKey] = useState("");
  useEffect(() => {
    try {
      const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
      setIds(Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string"))].slice(0, 1500) : []);
    } catch { setIds([]); }
    setLoadedKey(key);
  }, [key]);
  useEffect(() => {
    if (loadedKey !== key) return;
    try { sessionStorage.setItem(key, JSON.stringify(ids)); } catch { /* Selection still works in memory. */ }
  }, [ids, key, loadedKey]);
  return { printIds: ids, setPrintIds: setIds };
}
