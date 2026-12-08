"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RelationshipData } from "./relationships";

export function useContactRelationship(contactId: string) {
 const [data, setData] = useState<RelationshipData | null>(null);
 const [error, setError] = useState("");
 const sequence = useRef(0), pending = useRef(false), last = useRef(0);
 const refresh = useCallback(async () => {
   const request = ++sequence.current; pending.current = true;
   try {
     const response = await fetch(`/api/contacts/${contactId}/relationships`, { cache: "no-store" });
     const payload = await response.json();
     if (!response.ok) throw new Error(payload.error || "Lien conjoint indisponible.");
     if (sequence.current === request) { setData(payload); setError(""); }
   } catch (cause) { if (sequence.current === request) setError(cause instanceof Error ? cause.message : "Lien conjoint indisponible."); }
   finally { if (sequence.current === request) { pending.current = false; last.current = Date.now(); } }
 }, [contactId]);
 useEffect(() => {
   setData(null); void refresh();
   const onFocus = () => { if (document.visibilityState !== "hidden" && !pending.current && Date.now() - last.current > 1500) void refresh(); };
   window.addEventListener("focus", onFocus); document.addEventListener("visibilitychange", onFocus);
   return () => { sequence.current++; pending.current = false; window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); };
 }, [refresh]);
 return { data, error, refresh };
}
