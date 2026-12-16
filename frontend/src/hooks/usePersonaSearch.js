import { useEffect, useState } from "react";
import { getAllPersonas } from "../lib/api/personas.js";
import { withCurrentSession } from "../lib/http/http.js";

const DEBOUNCE_MS = 300;
const LIMIT = 10;

export default function usePersonaSearch(text, enabled) {
  const q = text?.trim().replace(/\s+/g, " ") ?? "";
  const canSearch = enabled && (q.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 2;
  const [settled, setSettled] = useState(null);

  useEffect(() => {
    setSettled(null);
    if (!canSearch) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { personas } = await withCurrentSession(() =>
          getAllPersonas({ q, limit: LIMIT }, { signal: controller.signal }),
        );
        if (!controller.signal.aborted) {
          setSettled({ q, results: personas.slice(0, LIMIT), error: false });
        }
      } catch (error) {
        if (!controller.signal.aborted && error?.name !== "AbortError") {
          setSettled({ q, results: [], error: true });
        }
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, canSearch]);

  const current = canSearch && settled?.q === q ? settled : null;
  return {
    canSearch,
    loading: canSearch && !current,
    results: current?.results ?? [],
    error: current?.error ?? false,
  };
}
