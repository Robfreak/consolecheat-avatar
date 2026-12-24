import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  ExternalLink,
  KeyRound,
  Loader2,
  Moon,
  Search,
  Shield,
  ShoppingBag,
  Sun,
} from "lucide-react";
import { addAvatarBatch, type ItemStatus } from "@/lib/add-to-cart";
import { isFree, loadCatalog, loadRegions, type Avatar, type RegionInfo } from "@/lib/catalog";
import { useI18n, type Lang } from "@/lib/i18n";

const TOKEN_KEY = "avatarlade-token";
const REGION_KEY = "avatarlade-region";
const THEME_KEY = "consolecheat-theme";
const PAGE_SIZE = 24;
const BATCH = 4;
const indexKey = (region: string) => `avatarlade-index-${region}`;

type LogLine = { id: string; name: string; status: ItemStatus; message?: string };
type PriceFilter = "all" | "free" | "paid";
type SortId = "price" | "price-desc" | "name";

function readIndex(region: string): number {
  const raw = sessionStorage.getItem(indexKey(region));
  const value = raw ? Number(raw) : 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function explainError(error: unknown, translate: (key: "workerMissing" | "shortCookie" | "loadError" | "requestFail") => string): string {
  const code = error instanceof Error ? error.message : "";
  if (code === "not_configured") return translate("workerMissing");
  if (code === "invalid_cookie") return translate("shortCookie");
  if (code === "catalog_unavailable" || code === "unknown_region") return translate("loadError");
  return translate("requestFail");
}

function applyTheme(theme: "dark" | "light" | "blue") {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
  const color = theme === "light" ? "#f7f4ee" : theme === "blue" ? "#050a14" : "#07090e";
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute("content", color);
  });
}

const PSN_CHECKOUT_CLIENT = "49f17b2f-bd8d-424b-bf5e-43786fb33be5";

function checkoutUrl(sku: string): string {
  return `https://checkout.playstation.com/add/${encodeURIComponent(sku)}?clientId=${PSN_CHECKOUT_CLIENT}`;
}

function RegionFlag({ code }: { code: string }) {
  return (
    <img
      src={`/flags/${code}.svg`}
      alt=""
      width={20}
      height={15}
      className="h-3.5 w-5 shrink-0 rounded-[2px] object-cover shadow-[0_0_0_1px_var(--color-line)]"
    />
  );
}

function guessRegion(regions: RegionInfo[]): string {
  const locale = navigator.language.toLowerCase();
  const country = locale.split("-")[1];
  if (country && regions.some((region) => region.id === country)) return country;
  if (locale.startsWith("de") && regions.some((region) => region.id === "de")) return "de";
  if (regions.some((region) => region.id === "us")) return "us";
  return regions[0]?.id ?? "us";
}

function AvatarThumb({ avatar }: { avatar: Avatar }) {
  const [broken, setBroken] = useState(false);
  if (!avatar.image || broken) {
    return (
      <div className="well flex aspect-square items-center justify-center font-display text-2xl text-subtle">
        {avatar.name.slice(0, 1)}
      </div>
    );
  }
  return (
    <div className="well flex aspect-square items-center justify-center p-4">
      <img
        src={avatar.image}
        alt={avatar.name}
        loading="lazy"
        className="h-full w-full object-contain transition duration-300 group-hover:scale-105"
        onError={() => setBroken(true)}
      />
    </div>
  );
}

export function AvatarTool() {
  const { lang, setLang, t, country, languages } = useI18n();
  const [draft, setDraft] = useState("");
  const [token, setToken] = useState("");
  const [regions, setRegions] = useState<RegionInfo[]>([]);
  const [region, setRegion] = useState("us");
  const [catalog, setCatalog] = useState<Avatar[]>([]);
  const [catalogState, setCatalogState] = useState<"loading" | "ready" | "error">("loading");
  const [query, setQuery] = useState("");
  const [priceFilter, setPriceFilter] = useState<PriceFilter>("all");
  const [platform, setPlatform] = useState("all");
  const [sort, setSort] = useState<SortId>("price");
  const [page, setPage] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [added, setAdded] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [failed, setFailed] = useState(0);
  const [log, setLog] = useState<LogLine[]>([]);
  const [busySku, setBusySku] = useState<string | null>(null);
  const [openSku, setOpenSku] = useState<string | null>(null);
  const [copiedSku, setCopiedSku] = useState<string | null>(null);
  const [theme, setTheme] = useState<"dark" | "light" | "blue">("dark");
  const [regionOpen, setRegionOpen] = useState(false);
  const stopRef = useRef(false);
  const regionBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const current = document.documentElement.dataset.theme;
    setTheme(current === "light" || current === "blue" ? current : "dark");
  }, []);

  useEffect(() => {
    if (!regionOpen) return;
    function onPointer(event: PointerEvent) {
      if (!regionBox.current?.contains(event.target as Node)) setRegionOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setRegionOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [regionOpen]);

  const freeList = useMemo(() => catalog.filter(isFree), [catalog]);
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const avatar of catalog) map.set(avatar.sku, avatar.name);
    return map;
  }, [catalog]);
  const platforms = useMemo(() => {
    const set = new Set<string>();
    for (const avatar of catalog) {
      for (const name of avatar.platforms) set.add(name);
    }
    return [...set].sort();
  }, [catalog]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = catalog.filter((avatar) => {
      if (priceFilter === "free" && !isFree(avatar)) return false;
      if (priceFilter === "paid" && isFree(avatar)) return false;
      if (platform !== "all" && !avatar.platforms.includes(platform)) return false;
      if (needle && !avatar.name.toLowerCase().includes(needle)) return false;
      return true;
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      const ap = a.price ?? Number.MAX_SAFE_INTEGER;
      const bp = b.price ?? Number.MAX_SAFE_INTEGER;
      return sort === "price-desc" ? bp - ap : ap - bp;
    });
    return sorted;
  }, [catalog, query, priceFilter, platform, sort]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageItems = visible.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  useEffect(() => {
    const saved = sessionStorage.getItem(TOKEN_KEY);
    if (saved) setToken(saved);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadRegions()
      .then((list) => {
        if (cancelled) return;
        const sorted = [...list].sort((a, b) => a.label.localeCompare(b.label));
        setRegions(sorted);
        const saved = sessionStorage.getItem(REGION_KEY);
        const next = saved && sorted.some((item) => item.id === saved) ? saved : guessRegion(sorted);
        setRegion(next);
        setCursor(readIndex(next));
      })
      .catch(() => {
        if (!cancelled) setCatalogState("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!regions.some((item) => item.id === region)) return;
    let cancelled = false;
    setCatalogState("loading");
    setPage(0);
    loadCatalog(region)
      .then((list) => {
        if (cancelled) return;
        setCatalog(list);
        setCatalogState("ready");
      })
      .catch(() => {
        if (!cancelled) {
          setCatalog([]);
          setCatalogState("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [region, regions]);

  useEffect(() => {
    setPage(0);
  }, [query, priceFilter, platform, sort]);

  function changeRegion(next: string) {
    if (running) return;
    setRegion(next);
    sessionStorage.setItem(REGION_KEY, next);
    setCursor(readIndex(next));
    setNotice(null);
    setLog([]);
  }

  function saveToken() {
    const value = draft.trim();
    if (value.length < 20) {
      setNotice(t("shortCookie"));
      return;
    }
    sessionStorage.setItem(TOKEN_KEY, value);
    setToken(value);
    setDraft("");
    setNotice(null);
  }

  function clearToken() {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken("");
    setDraft("");
  }

  function pushLog(sku: string, status: ItemStatus, message?: string) {
    const name = names.get(sku) ?? sku;
    setLog((current) => [{ id: `${sku}-${current.length}`, name, status, message }, ...current].slice(0, 8));
    if (status === "added") setAdded((count) => count + 1);
    if (status === "skipped") setSkipped((count) => count + 1);
    if (status === "failed") setFailed((count) => count + 1);
  }

  function resetProgress() {
    if (running) return;
    sessionStorage.removeItem(indexKey(region));
    setCursor(0);
    setAdded(0);
    setSkipped(0);
    setFailed(0);
    setLog([]);
    setNotice(null);
  }

  async function runFree() {
    if (!token) {
      setNotice(t("needCookie"));
      return;
    }
    stopRef.current = false;
    setRunning(true);
    setNotice(null);
    let index = cursor;
    try {
      while (index < freeList.length && !stopRef.current) {
        const slice = freeList.slice(index, index + BATCH);
        const result = await addAvatarBatch({
          token,
          region,
          skus: slice.map((avatar) => avatar.sku),
        });
        for (const item of result.results) pushLog(item.sku, item.status, item.message);
        const step = result.results.length > 0 ? result.results.length : slice.length;
        index += step;
        setCursor(index);
        sessionStorage.setItem(indexKey(region), String(index));
        if (result.authFailed) {
          setNotice(t("authFail"));
          break;
        }
        if (result.cartFull) {
          setNotice(t("cartFull"));
          break;
        }
        if (result.results.length === 0) break;
      }
      if (!stopRef.current && index >= freeList.length) setNotice(t("doneFree"));
    } catch (error) {
      setNotice(explainError(error, t));
    } finally {
      setRunning(false);
    }
  }

  async function addSingle(avatar: Avatar) {
    if (!token || running) {
      setNotice(t("needCookie"));
      return;
    }
    setBusySku(avatar.sku);
    setNotice(null);
    try {
      const result = await addAvatarBatch({ token, region, skus: [avatar.sku] });
      const item = result.results[0];
      if (item) pushLog(item.sku, item.status, item.message);
      if (result.authFailed) setNotice(t("authFail"));
      if (result.cartFull) setNotice(t("cartFull"));
    } catch (error) {
      setNotice(explainError(error, t));
    } finally {
      setBusySku(null);
    }
  }

  async function copyAvatarId(sku: string) {
    try {
      await navigator.clipboard.writeText(sku);
      setCopiedSku(sku);
    } catch {
      setCopiedSku(null);
    }
  }

  const freeTotal = freeList.length;
  const percent = freeTotal === 0 ? 0 : Math.round((cursor / freeTotal) * 100);
  const connected = token.length > 0;
  const from = visible.length === 0 ? 0 : safePage * PAGE_SIZE + 1;
  const to = Math.min(visible.length, (safePage + 1) * PAGE_SIZE);
  const ready = catalogState === "ready";
  const help = t("cookieHelp").split("pdccws_p");
  const selectedRegion = regions.find((entry) => entry.id === region);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/80 shadow-[inset_0_2px_0_var(--color-accent)] backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <a href="https://avatar.consolecheat.com/" className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg bg-accent text-accent-fg">
              <ShoppingBag className="size-4" aria-hidden="true" />
            </span>
            <span>
              <span className="block font-display text-lg leading-none font-medium tracking-tight">consolecheat</span>
              <span className="mt-1 block text-sm text-subtle">{t("unofficial")}</span>
            </span>
          </a>
          <div className="flex items-center gap-2 sm:gap-3">
            <a href="/Guides" className="inline-flex min-h-10 items-center rounded-lg border border-line px-3 text-sm text-steel">
              {t("guides")}
            </a>
            <a
              href="https://consolecheat.com/"
              className="hidden min-h-10 items-center gap-1.5 rounded-lg border border-line px-3 text-sm text-steel md:inline-flex"
            >
              {t("moreTools")}
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
            <p className="hidden text-sm text-muted lg:block">{connected ? t("connected") : t("disconnected")}</p>
            <div className="flex rounded-lg border border-line bg-bg p-0.5" role="group" aria-label={t("theme")}>
              <button
                type="button"
                aria-pressed={theme === "dark"}
                onClick={() => {
                  applyTheme("dark");
                  setTheme("dark");
                }}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-md px-2.5 text-sm ${theme === "dark" ? "bg-accent text-accent-fg" : "text-muted"}`}
              >
                <Moon className="size-3.5" aria-hidden="true" />
                <span className="max-sm:sr-only">{t("themeDark")}</span>
              </button>
              <button
                type="button"
                aria-pressed={theme === "light"}
                onClick={() => {
                  applyTheme("light");
                  setTheme("light");
                }}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-md px-2.5 text-sm ${theme === "light" ? "bg-accent text-accent-fg" : "text-muted"}`}
              >
                <Sun className="size-3.5" aria-hidden="true" />
                <span className="max-sm:sr-only">{t("themeLight")}</span>
              </button>
              <button
                type="button"
                aria-pressed={theme === "blue"}
                onClick={() => {
                  applyTheme("blue");
                  setTheme("blue");
                }}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-md px-2.5 text-sm ${theme === "blue" ? "bg-accent text-accent-fg" : "text-muted"}`}
              >
                <span className="size-3.5 rounded-full bg-[#5cefff]" aria-hidden="true" />
                <span className="max-sm:sr-only">{t("themeBlue")}</span>
              </button>
            </div>
            <label className="sr-only" htmlFor="language">
              {t("language")}
            </label>
            <select
              id="language"
              value={lang}
              onChange={(event) => setLang(event.target.value as Lang)}
              className="min-h-11 max-w-40 rounded-lg border border-line bg-bg px-2 text-sm sm:max-w-52"
            >
              {languages.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-8 sm:py-12">
        <section className="max-w-2xl">
          <p className="flex items-center gap-3 text-xs font-medium tracking-[0.18em] text-steel uppercase">
            <span className="h-px w-8 bg-steel" aria-hidden="true" />
            {t("eyebrow")}
          </p>
          <h1 className="mt-3 max-w-xl font-display text-4xl leading-[1.05] font-medium tracking-tight sm:text-6xl">{t("title")}</h1>
          <p className="mt-4 max-w-xl text-lg leading-relaxed text-muted">{t("lede")}</p>
          <ul className="mt-6 flex flex-wrap gap-2">
            {(["featureRegions", "featureFree", "featurePaid"] as const).map((key) => (
              <li key={key} className="rounded-full border border-line bg-surface/80 px-3 py-1.5 text-sm text-muted">
                {t(key)}
              </li>
            ))}
          </ul>
          <a
            href="https://consolecheat.com/"
            className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm text-steel md:hidden"
          >
            {t("moreTools")}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </section>

        <section className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="panel rounded-2xl p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-medium">{t("cookieTitle")}</h2>
                <p className="mt-1 text-sm text-muted">
                  {help[0]}
                  <span className="text-fg">pdccws_p</span>
                  {help[1] ?? ""}
                </p>
              </div>
              <KeyRound className="mt-1 size-4 shrink-0 text-subtle" aria-hidden="true" />
            </div>
            <label className="mt-4 block text-sm font-medium" htmlFor="cookie">
              {t("cookieLabel")}
            </label>
            <textarea
              id="cookie"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              spellCheck={false}
              autoComplete="off"
              rows={4}
              placeholder={t("cookiePlaceholder")}
              className="mt-2 w-full resize-y rounded-lg border border-line bg-bg px-3 py-3 text-sm text-fg outline-none focus:border-muted"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={saveToken} className="min-h-11 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg">
                {t("saveCookie")}
              </button>
              {connected ? (
                <button type="button" onClick={clearToken} className="min-h-11 rounded-lg border border-line px-4 text-sm text-muted">
                  {t("disconnect")}
                </button>
              ) : null}
            </div>
            <label className="mt-5 block text-sm font-medium" htmlFor="region">
              {t("regionLabel")}
            </label>
            <div className="relative mt-2" ref={regionBox}>
              <button
                type="button"
                id="region"
                disabled={running || regions.length === 0}
                aria-expanded={regionOpen}
                aria-haspopup="listbox"
                onClick={() => setRegionOpen((open) => !open)}
                className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-line bg-bg px-3 text-left text-sm disabled:opacity-40"
              >
                <RegionFlag code={region} />
                <span className="min-w-0 flex-1 truncate">
                  {selectedRegion
                    ? `${country(selectedRegion.id, selectedRegion.label)} · ${selectedRegion.locale} · ${selectedRegion.free.toLocaleString()} ${t("priceFree").toLowerCase()} / ${selectedRegion.count.toLocaleString()}`
                    : country(region, region.toUpperCase())}
                </span>
                <ChevronDown className={`size-4 shrink-0 text-subtle transition ${regionOpen ? "rotate-180" : ""}`} aria-hidden="true" />
              </button>
              {regionOpen ? (
                <ul
                  role="listbox"
                  aria-labelledby="region"
                  className="absolute z-40 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-surface py-1 shadow-[0_18px_40px_-24px_rgba(0,0,0,0.7)]"
                >
                  {regions.map((entry) => {
                    const active = entry.id === region;
                    return (
                      <li key={entry.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            changeRegion(entry.id);
                            setRegionOpen(false);
                          }}
                          className={`flex min-h-10 w-full items-center gap-2 px-3 text-left text-sm ${active ? "bg-accent text-accent-fg" : "hover:bg-raised"}`}
                        >
                          <RegionFlag code={entry.id} />
                          <span className="min-w-0 flex-1 truncate">
                            {country(entry.id, entry.label)} · {entry.locale} · {entry.free.toLocaleString()} {t("priceFree").toLowerCase()} /{" "}
                            {entry.count.toLocaleString()}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
            <p className="mt-2 text-sm text-subtle">{t("missingStores")}</p>
            <p className="mt-3 text-sm leading-relaxed text-muted">{t("checkoutHint")}</p>
            <a href="/Guides" className="mt-2 inline-flex text-sm text-steel">
              {t("guides")}
            </a>
          </div>

          <div className="panel rounded-2xl p-4 sm:p-5">
            <h2 className="font-display text-xl font-medium">{t("cartTitle")}</h2>
            <p className="mt-1 text-sm text-muted tabular-nums">
              {Math.min(cursor, freeTotal).toLocaleString()} / {freeTotal.toLocaleString()} {t("tried")}
            </p>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-bg">
              <div className="h-full rounded-full bg-steel" style={{ width: `${percent}%` }} />
            </div>
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-bg px-2 py-3">
                <dt className="text-xs text-subtle">{t("statAdded")}</dt>
                <dd className="mt-1 font-display text-2xl tabular-nums text-ok">{added}</dd>
              </div>
              <div className="rounded-xl bg-bg px-2 py-3">
                <dt className="text-xs text-subtle">{t("statSkipped")}</dt>
                <dd className="mt-1 font-display text-2xl tabular-nums">{skipped}</dd>
              </div>
              <div className="rounded-xl bg-bg px-2 py-3">
                <dt className="text-xs text-subtle">{t("statFailed")}</dt>
                <dd className="mt-1 font-display text-2xl tabular-nums text-bad">{failed}</dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              {running ? (
                <button
                  type="button"
                  onClick={() => {
                    stopRef.current = true;
                  }}
                  className="min-h-11 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg"
                >
                  {t("stop")}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!ready || freeTotal === 0 || cursor >= freeTotal}
                  onClick={() => void runFree()}
                  className="min-h-11 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-40"
                >
                  {cursor > 0 && cursor < freeTotal ? t("resume") : t("addFree")}
                </button>
              )}
              <button
                type="button"
                disabled={running || cursor === 0}
                onClick={resetProgress}
                className="min-h-11 rounded-lg border border-line px-4 text-sm disabled:opacity-40"
              >
                {t("reset")}
              </button>
              <a
                href="https://checkout.playstation.com/cart"
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line px-4 text-sm"
              >
                {t("openCart")}
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            </div>
            {running ? (
              <p className="mt-3 flex items-center gap-2 text-sm text-muted">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                {t("working")}
              </p>
            ) : null}
            {notice ? <p className="mt-3 text-sm text-fg">{notice}</p> : null}
            {log.length > 0 ? (
              <ul className="mt-4 flex flex-col gap-1 text-sm">
                {log.map((line) => (
                  <li key={line.id} className="truncate">
                    <span className={line.status === "added" ? "text-ok" : line.status === "failed" ? "text-bad" : "text-muted"}>
                      {line.status === "added" ? t("statAdded") : line.status === "skipped" ? t("statSkipped") : t("statFailed")}
                    </span>
                    <span className="text-muted"> · {line.name}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>

        <section>
          <div className="flex flex-col gap-3">
            <div>
              <h2 className="font-display text-2xl font-medium">{t("catalogTitle")}</h2>
              <p className="text-sm text-muted">
                {t("showing")} {from.toLocaleString()}–{to.toLocaleString()} {t("of")} {visible.length.toLocaleString()}
              </p>
            </div>
            <div className="flex flex-col gap-2 rounded-2xl border border-line bg-surface/70 p-2 lg:flex-row lg:items-center">
              <label className="relative block w-full lg:max-w-xs">
                <span className="sr-only">{t("searchLabel")}</span>
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("searchPlaceholder")}
                  className="min-h-11 w-full rounded-lg border border-line bg-surface pr-3 pl-10 text-sm outline-none focus:border-muted"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["all", "priceAll"],
                    ["free", "priceFree"],
                    ["paid", "pricePaid"],
                  ] as const
                ).map(([id, key]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPriceFilter(id)}
                    className={`min-h-10 rounded-lg px-3 text-sm ${priceFilter === id ? "bg-accent text-accent-fg" : "text-muted"}`}
                    aria-pressed={priceFilter === id}
                  >
                    {t(key)}
                  </button>
                ))}
              </div>
              <select
                value={platform}
                onChange={(event) => setPlatform(event.target.value)}
                aria-label={t("platformAll")}
                className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm"
              >
                <option value="all">{t("platformAll")}</option>
                {platforms.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value as SortId)}
                aria-label={t("sortPrice")}
                className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm"
              >
                <option value="price">{t("sortPrice")}</option>
                <option value="price-desc">{t("sortPriceDesc")}</option>
                <option value="name">{t("sortName")}</option>
              </select>
            </div>
          </div>

          {catalogState === "loading" ? <p className="mt-6 text-sm text-muted">{t("loading")}</p> : null}
          {catalogState === "error" ? <p className="mt-6 text-sm text-bad">{t("loadError")}</p> : null}
          {ready && visible.length === 0 ? <p className="mt-6 text-sm text-muted">{t("empty")}</p> : null}
          {ready && visible.length > 0 ? (
            <>
              <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {pageItems.map((avatar) => {
                  const free = isFree(avatar);
                  return (
                    <li key={avatar.sku} className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface transition-colors hover:border-muted">
                      <button
                        type="button"
                        onClick={() => setOpenSku((current) => (current === avatar.sku ? null : avatar.sku))}
                        aria-expanded={openSku === avatar.sku}
                        className="block w-full text-left"
                      >
                        <AvatarThumb avatar={avatar} />
                      </button>
                      <div className="flex flex-1 flex-col gap-3 p-3">
                        <button
                          type="button"
                          onClick={() => setOpenSku((current) => (current === avatar.sku ? null : avatar.sku))}
                          className="text-left"
                        >
                          <p className="line-clamp-2 min-h-10 text-sm leading-snug font-medium">{avatar.name}</p>
                          <p className="mt-2 text-sm">
                            <span className={`inline-flex rounded-full px-2 py-0.5 text-xs ${free ? "bg-ok/15 text-ok" : "bg-raised text-fg"}`}>
                              {free ? t("freeWord") : avatar.display || t("unavailable")}
                            </span>
                            {avatar.platforms[0] ? <span className="text-subtle"> · {avatar.platforms.join(", ")}</span> : null}
                          </p>
                        </button>
                        {openSku === avatar.sku ? (
                          <div className="rounded-lg border border-line bg-bg p-2">
                            <p className="text-xs text-subtle">{t("avatarId")}</p>
                            <p className="mt-1 break-all font-mono text-xs select-all">{avatar.sku}</p>
                            <button
                              type="button"
                              onClick={() => void copyAvatarId(avatar.sku)}
                              className="mt-2 min-h-11 rounded-lg border border-line px-3 text-sm"
                            >
                              {copiedSku === avatar.sku ? t("copied") : t("copyId")}
                            </button>
                          </div>
                        ) : null}
                        <div className="mt-auto flex flex-col gap-2">
                          <button
                            type="button"
                            disabled={!connected || running || busySku === avatar.sku}
                            onClick={() => void addSingle(avatar)}
                            className="min-h-10 rounded-lg bg-raised text-sm transition-colors hover:bg-accent hover:text-accent-fg disabled:opacity-40"
                          >
                            {busySku === avatar.sku ? t("adding") : t("addOne")}
                          </button>
                          <a
                            href={checkoutUrl(avatar.sku)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-line px-3 text-sm text-steel"
                          >
                            {t("checkout")}
                            <ExternalLink className="size-3.5" aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-4 flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                  className="min-h-11 rounded-lg border border-line px-4 text-sm disabled:opacity-40"
                >
                  {t("prev")}
                </button>
                <p className="text-sm text-muted tabular-nums">
                  {t("page")} {safePage + 1} / {pageCount}
                </p>
                <button
                  type="button"
                  disabled={safePage >= pageCount - 1}
                  onClick={() => setPage((current) => current + 1)}
                  className="min-h-11 rounded-lg border border-line px-4 text-sm disabled:opacity-40"
                >
                  {t("next")}
                </button>
              </div>
            </>
          ) : null}
        </section>

        <section className="panel rounded-2xl p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <Shield className="mt-1 size-4 shrink-0 text-subtle" aria-hidden="true" />
            <div>
              <h2 className="font-display text-xl font-medium">{t("safetyTitle")}</h2>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">{t("safetyBody")}</p>
            </div>
          </div>
          <ol className="mt-5 grid gap-3 text-sm leading-relaxed text-muted sm:grid-cols-2">
            {(
              [
                ["tip1", "ok"],
                ["tip2", "ok"],
                ["tip3", "warn"],
                ["tip4", "warn"],
              ] as const
            ).map(([key, tone]) => (
              <li key={key} className="flex gap-3">
                {tone === "ok" ? (
                  <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden="true" />
                ) : (
                  <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
                )}
                {t(key)}
              </li>
            ))}
          </ol>
          <p className="mt-4 text-sm text-subtle">{t("domain")}</p>
        </section>
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-display text-lg">consolecheat</p>
            <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">{t("moreToolsBody")}</p>
          </div>
          <a href="https://consolecheat.com/" className="inline-flex min-h-11 items-center gap-2 text-sm text-steel">
            {t("moreTools")}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </div>
      </footer>
    </div>
  );
}
