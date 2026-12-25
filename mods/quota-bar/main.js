import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, props, run, setShared, shared, spaces, theme, updates, window, settings } from "herdr";
import { collectAllHarnesses, formatReset } from "./collectors.js";

const DATA_KEY = "quota-bar.data";
const LOADING_KEY = "quota-bar.loading";
const NOTIFIED_KEY = "quota-bar.notified";
const POLL_MS = 5 * 60 * 1000;
const STALE_LOADING_MS = 30 * 1000;
const LOW_QUOTA_THRESHOLD = 20;
const LOW_QUOTA_RESET_THRESHOLD = 25;

function sortHarnesses(items) {
  return [...items].sort((a, b) => {
    const aHasPct = typeof a.primaryPct === "number";
    const bHasPct = typeof b.primaryPct === "number";
    if (aHasPct && bHasPct) return a.primaryPct - b.primaryPct;
    if (aHasPct) return -1;
    if (bHasPct) return 1;

    const rank = (item) => {
      if (item.status === "error") return 1;
      if (item.status === "warn") return 2;
      return 3;
    };
    return rank(a) - rank(b);
  });
}

function buildTooltip(item) {
  if (item.groups && item.groups.length > 0) {
    const lines = [item.name];
    for (const g of item.groups) {
      const parts = (g.buckets ?? []).map((b) => {
        const pct = typeof b.remainingPct === "number" ? `${b.remainingPct}%` : "—";
        const reset = b.resetIn ?? formatReset(b.resetTime);
        return reset ? `${b.label}: ${pct} (${reset})` : `${b.label}: ${pct}`;
      });
      if (parts.length > 0) {
        lines.push(`${g.name} — ${parts.join(" · ")}`);
      }
    }
    return lines.join("\n");
  }
  return item.hint ? `${item.name}: ${item.summary}\n${item.hint}` : `${item.name}: ${item.summary}`;
}

function checkLowQuotaAlerts(snapshot) {
  if (checking()) return;
  const prev = shared(NOTIFIED_KEY) ?? {};
  const next = { ...prev };
  let changed = false;

  for (const item of snapshot?.items ?? []) {
    for (const g of item.groups ?? []) {
      for (const b of g.buckets ?? []) {
        if (typeof b.remainingPct !== "number") continue;
        const key = `${item.id}:${b.id ?? b.window ?? b.label}`;
        if (b.remainingPct < LOW_QUOTA_THRESHOLD && !next[key]) {
          next[key] = true;
          changed = true;
          const reset = b.resetIn ?? formatReset(b.resetTime);
          notify({
            title: `${item.name} quota low (${b.remainingPct}%)`,
            body: reset
              ? `${g.name} · ${b.label} resets in ${reset}.`
              : `${g.name} · ${b.label} is below ${LOW_QUOTA_THRESHOLD}%.`,
            level: "warning",
            timeout: 8000,
          });
        } else if (b.remainingPct >= LOW_QUOTA_RESET_THRESHOLD && next[key]) {
          delete next[key];
          changed = true;
        }
      }
    }
  }

  if (changed) {
    setShared(NOTIFIED_KEY, next);
  }
}

function isLoadingActive() {
  const val = shared(LOADING_KEY);
  if (typeof val === "number") return Date.now() - val < STALE_LOADING_MS;
  return val === true;
}

function severityColor(t, pct, status) {
  if (status === "error") return t.blocked;
  if (status === "warn") return t.working;
  if (typeof pct === "number") {
    if (pct < 20) return t.blocked;
    if (pct < 50) return t.working;
    return t.done;
  }
  return t.dim;
}

function formatUpdatedAt(ts) {
  if (!ts) return "Not checked yet";
  const secs = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (secs < 10) return "Updated just now";
  if (secs < 60) return `Updated ${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `Updated ${mins}m ago`;
  const d = new Date(ts);
  return `Updated ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

export default class QuotaBar extends View {
  init(_props, cx) {
    const p = props();
    this.isDetail = p?.view === "detail" || Boolean(p?.overlay);
    this.showFooter = p?.footer !== false;
    this.selectedId = p?.harnessId ?? "all";
    this.refreshingLocal = false;
    this.width = 268;

    if (checking()) return;

    if (!this.isDetail) {
      // Clear any stale loading flag left behind by a hot-reload.
      setShared(LOADING_KEY, false);
      this.refresh(cx);
      this.startTimer(cx);
    } else if (!shared(DATA_KEY)) {
      this.refresh(cx);
    }
  }

  startTimer(cx) {
    cx.timer.every(POLL_MS, (cx) => {
      if (window()?.visible === false) return;
      this.refresh(cx);
    });
  }

  refresh(cx, { force = false } = {}) {
    if (isLoadingActive()) return;
    const token = Date.now();
    setShared(LOADING_KEY, token);
    this.refreshingLocal = true;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const snapshot = await collectAllHarnesses({ force });
        setShared(DATA_KEY, snapshot);
        checkLowQuotaAlerts(snapshot);
      } finally {
        if (shared(LOADING_KEY) === token) {
          setShared(LOADING_KEY, false);
        }
        this.refreshingLocal = false;
        cx.notify();
      }
    });
  }

  openDetail(harnessId) {
    openOverlay({
      mod: "quota-bar",
      kind: "popup",
      width: 348,
      height: 440,
      props: { view: "detail", harnessId },
    });
  }

  progressBar(t, pct, color, h = 5) {
    const widthPct = typeof pct === "number" ? Math.max(0, Math.min(100, pct)) : 0;
    return h_flex()
      .w_full()
      .h(h)
      .rounded_full()
      .bg(t.hover)
      .overflow_hidden()
      .when(widthPct > 0, (el) =>
        el.child(div().h_full().w(`${widthPct}%`).rounded_full().bg(color)),
      );
  }

  refreshIcon(loading, size = 14) {
    if (loading) {
      return svg("mods/workspace-chrome/spinner.svg").size(size).flex_none().spin(900);
    }
    return svg("mods/quota-bar/refresh.svg").size(size).flex_none();
  }

  renderIcon(t, item, size = 14) {
    const tinted = item.tint === true || item.id === "cursor" || item.id === "copilot" || item.id === "gemini" || item.id === "opencode";
    if (tinted) {
      return svg(item.icon).size(size).flex_none().text_color(t.foreground);
    }
    return image(item.icon).size(size).rounded(3).flex_none();
  }

  renderChip(t, item) {
    const loading = isLoadingActive();
    const color = severityColor(t, item.primaryPct, item.status);
    const hasPct = typeof item.primaryPct === "number";
    const needsAttention = item.status === "warn" || item.status === "error";
    const label = hasPct ? `${item.primaryPct}%` : needsAttention ? "!" : null;
    const tooltip = buildTooltip(item);

    return h_flex()
      .id(`quota-chip-${item.id}`)
      .h(22)
      .px(label ? 6 : 4)
      .gap(label ? 4 : 0)
      .flex_none()
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .tooltip(tooltip)
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => this.openDetail(item.id))
      .child(
        div()
          .relative()
          .size(14)
          .flex_none()
          .items_center()
          .justify_center()
          .child(this.renderIcon(t, item, 13))
          .child(
            div()
              .absolute()
              .bottom(-1)
              .right(-1)
              .size(5)
              .rounded_full()
              .bg(color)
              .border(1)
              .border_color(t.chrome),
          ),
      )
      .when(Boolean(label) || loading, (el) =>
        el.child(
          div()
            .text_size(11)
            .font_medium()
            .text_color(hasPct ? color : needsAttention ? color : t.dim)
            .when(loading && !hasPct, (inner) => inner.child("…"))
            .when(!(loading && !hasPct) && Boolean(label), (inner) => inner.child(label)),
        ),
      );
  }

  estimateChipWidth(item) {
    if (typeof item.primaryPct === "number") return 52;
    if (item.status === "warn" || item.status === "error") return 34;
    return 24;
  }

  partitionChips(items, availWidth) {
    const gap = 2;
    const overflowBtnW = 28;
    const totalAll = items.reduce(
      (sum, item, idx) => sum + this.estimateChipWidth(item) + (idx > 0 ? gap : 0),
      0,
    );
    if (totalAll <= availWidth) {
      return { visible: items, hiddenCount: 0 };
    }

    const budget = Math.max(0, availWidth - overflowBtnW);
    const visible = [];
    let used = 0;
    for (const item of items) {
      const w = this.estimateChipWidth(item) + (visible.length > 0 ? gap : 0);
      if (used + w > budget) break;
      visible.push(item);
      used += w;
    }
    return { visible, hiddenCount: items.length - visible.length };
  }

  renderStrip(t) {
    const data = shared(DATA_KEY);
    const items = sortHarnesses(data?.items ?? []);
    const loading = isLoadingActive();
    const zoom = Number(settings()?.zoom) || 1;
    const narrow = this.width < 130;

    const handleSizeChange = (size, cx) => {
      const logicalW = (size?.width ?? 268 * zoom) / zoom;
      if (Math.abs(logicalW - this.width) > 1.5) {
        this.width = logicalW;
        cx.notify();
      }
    };

    const machine = spaces().find((s) => s.active)?.machine ?? null;
    const machineLabel = machine ?? "This computer";
    const openMachines = () =>
      openOverlay({
        mod: "sheet-side",
        kind: "popup",
        width: 220,
        height: 320,
        props: { menu: "machines" },
      });

    const { app, mode } = updates();
    const hasUpdate = Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading)));

    const machineBtn = h_flex()
      .id("quota-machines-btn")
      .size(24)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_color(t.muted)
      .cursor_pointer()
      .tooltip(machineLabel)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(openMachines)
      .child(svg(`mods/workspace-chrome/${machine ? "server" : "monitor"}.svg`).size(14).flex_none());

    const settingsBtn = h_flex()
      .id("quota-settings-btn")
      .relative()
      .size(24)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_color(t.dim)
      .cursor_pointer()
      .tooltip("Settings")
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => run("app.settings"))
      .child(svg("mods/workspace-chrome/settings.svg").size(14).flex_none())
      .when(hasUpdate, (el) =>
        el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)),
      );

    if (narrow) {
      return h_flex()
        .id("quota-strip-root")
        .size_full()
        .bg(t.chrome)
        .border_t(1)
        .border_color(t.border)
        .items_center()
        .justify_center()
        .gap(2)
        .on_size_change(handleSizeChange)
        .child(
          h_flex()
            .id("quota-strip-narrow")
            .size(22)
            .items_center()
            .justify_center()
            .rounded(6)
            .cursor_pointer()
            .tooltip("Harness Quotas")
            .hover((s) => s.bg(t.hover))
            .on_click(() => this.openDetail("all"))
            .child(div().text_size(11).font_semibold().text_color(t.muted).child("%")),
        )
        .when(this.showFooter, (el) => el.child(settingsBtn));
    }

    const leftReserved = this.showFooter ? 30 : 0;
    const rightReserved = this.showFooter ? 50 : 24;
    const availForChips = Math.max(0, this.width - 12 - 4 - leftReserved - rightReserved - 6);
    const { visible: visibleItems, hiddenCount } = this.partitionChips(items, availForChips);

    return h_flex()
      .id("quota-strip-root")
      .size_full()
      .px(6)
      .gap(4)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .items_center()
      .justify_between()
      .on_size_change(handleSizeChange)
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .items_center()
          .overflow_hidden()
          .when(this.showFooter, (el) => el.child(machineBtn))
          .when(this.showFooter, (el) =>
            el.child(div().w(1).h(14).mx(1).flex_none().bg(t.border)),
          )
          .when(items.length === 0 && loading, (el) =>
            el.child(
              h_flex()
                .px(4)
                .gap(6)
                .items_center()
                .text_color(t.dim)
                .child(this.refreshIcon(true, 12))
                .child(div().text_size(11).child("Quotas…")),
            ),
          )
          .when(items.length === 0 && !loading, (el) =>
            el.child(
              div()
                .id("quota-strip-empty")
                .px(4)
                .text_size(11)
                .text_color(t.dim)
                .cursor_pointer()
                .on_click(() => this.openDetail("all"))
                .child("No harnesses"),
            ),
          )
          .children(visibleItems.map((item) => this.renderChip(t, item)))
          .when(hiddenCount > 0, (el) =>
            el.child(
              h_flex()
                .id("quota-overflow-btn")
                .size(22)
                .flex_none()
                .items_center()
                .justify_center()
                .rounded(6)
                .text_color(t.muted)
                .cursor_pointer()
                .tooltip(`View all quotas (+${hiddenCount} more)`)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click(() => this.openDetail("all"))
                .child(svg("mods/quota-bar/more.svg").size(14).flex_none()),
            ),
          ),
      )
      .child(
        h_flex()
          .flex_none()
          .gap(1)
          .items_center()
          .child(
            h_flex()
              .id("quota-refresh-btn")
              .size(24)
              .flex_none()
              .items_center()
              .justify_center()
              .rounded(6)
              .text_color(loading ? t.accent : t.dim)
              .cursor_pointer()
              .tooltip("Refresh quotas")
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => this.refresh(cx, { force: true }))
              .child(this.refreshIcon(loading, 13)),
          )
          .when(this.showFooter, (el) => el.child(settingsBtn)),
      );
  }

  renderBucket(t, b) {
    const color = severityColor(t, b.remainingPct, "ok");
    const resetText = b.resetIn ?? formatReset(b.resetTime);

    return v_flex()
      .w_full()
      .gap(4)
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .child(div().text_size(11.5).text_color(t.muted).child(b.label))
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .when(Boolean(resetText), (el) =>
                el.child(
                  h_flex()
                    .gap(3)
                    .items_center()
                    .text_color(t.dim)
                    .child(svg("mods/workspace-chrome/clock.svg").size(10.5).flex_none())
                    .child(div().text_size(10.5).child(resetText)),
                ),
              )
              .child(
                div()
                  .text_size(11.5)
                  .font_semibold()
                  .text_color(color)
                  .child(b.remainingPct !== null ? `${b.remainingPct}%` : "—"),
              ),
          ),
      )
      .child(this.progressBar(t, b.remainingPct, color, 6));
  }

  renderHarnessCard(t, item) {
    const statusColor = severityColor(t, item.primaryPct, item.status);

    return v_flex()
      .w_full()
      .p(10)
      .gap(8)
      .rounded(8)
      .bg(t.surface)
      .border(1)
      .border_color(t.border)
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(this.renderIcon(t, item, 18))
              .child(
                div()
                  .text_size(12.5)
                  .font_semibold()
                  .text_color(t.foreground)
                  .child(item.name),
              ),
          )
          .child(
            h_flex()
              .gap(5)
              .items_center()
              .child(div().size(6).rounded_full().bg(statusColor))
              .child(
                div()
                  .text_size(11)
                  .text_color(item.status === "error" ? t.blocked : t.muted)
                  .child(
                    typeof item.primaryPct === "number"
                      ? `${item.primaryPct}% min`
                      : item.summary,
                  ),
              ),
          ),
      )
      .when(item.groups && item.groups.length > 0, (el) =>
        el.child(
          v_flex()
            .w_full()
            .gap(10)
            .children(
              item.groups.map((g) =>
                v_flex()
                  .w_full()
                  .gap(6)
                  .child(
                    div()
                      .text_size(11)
                      .font_semibold()
                      .text_color(t.foreground)
                      .child(g.name),
                  )
                  .children(g.buckets.map((b) => this.renderBucket(t, b))),
              ),
            ),
        ),
      )
      .when(item.meta && item.meta.length > 0, (el) =>
        el.child(
          v_flex()
            .w_full()
            .gap(3)
            .children(
              item.meta.map((m) =>
                h_flex()
                  .w_full()
                  .items_center()
                  .justify_between()
                  .child(div().text_size(11).text_color(t.dim).child(m.label))
                  .child(
                    div()
                      .text_size(11)
                      .text_color(t.muted)
                      .truncate()
                      .child(m.value),
                  ),
              ),
            ),
        ),
      )
      .when(Boolean(item.error), (el) =>
        el.child(
          div()
            .text_size(11)
            .text_color(t.blocked)
            .child(item.error),
        ),
      )
      .when(Boolean(item.hint), (el) =>
        el.child(
          div()
            .text_size(10.5)
            .text_color(t.dim)
            .child(item.hint),
        ),
      );
  }

  renderDetail(t) {
    const data = shared(DATA_KEY);
    const items = sortHarnesses(data?.items ?? []);
    const loading = isLoadingActive();
    const overlay = props()?.overlay;

    const visibleItems =
      this.selectedId === "all"
        ? items
        : items.filter((i) => i.id === this.selectedId);

    const tabs = [{ id: "all", label: "All" }, ...items.map((i) => ({ id: i.id, label: i.short }))];

    return v_flex()
      .id("quota-detail-popup")
      .size_full()
      .bg(t.popover)
      .text_color(t.foreground)
      .py(12)
      .gap(10)
      .child(
        h_flex()
          .w_full()
          .px(12)
          .items_center()
          .justify_between()
          .child(
            div()
              .text_size(13)
              .font_semibold()
              .child("Harness Quotas"),
          )
          .child(
            h_flex()
              .gap(4)
              .items_center()
              .child(
                h_flex()
                  .id("quota-detail-refresh")
                  .size(24)
                  .items_center()
                  .justify_center()
                  .rounded(6)
                  .text_color(loading ? t.accent : t.dim)
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .cursor_pointer()
                  .tooltip("Refresh now")
                  .on_click((_e, cx) => this.refresh(cx, { force: true }))
                  .child(this.refreshIcon(loading, 13)),
              )
              .when(Boolean(overlay), (el) =>
                el.child(
                  h_flex()
                    .id("quota-detail-close")
                    .size(24)
                    .flex_none()
                    .items_center()
                    .justify_center()
                    .rounded(6)
                    .text_color(t.dim)
                    .hover((s) => s.bg(t.hover).text_color(t.foreground))
                    .cursor_pointer()
                    .on_click(() => closeOverlay(overlay))
                    .child(svg("mods/workspace-chrome/x.svg").size(13).flex_none()),
                ),
              ),
          ),
      )
      .when(items.length > 1, (el) =>
        el.child(
          h_flex()
            .w_full()
            .px(12)
            .gap(4)
            .flex_wrap()
            .children(
              tabs.map((tab) => {
                const active = this.selectedId === tab.id;
                return h_flex()
                  .id(`quota-tab-${tab.id}`)
                  .px(8)
                  .py(3)
                  .rounded(6)
                  .cursor_pointer()
                  .bg(active ? t.selected : t.surface)
                  .border(1)
                  .border_color(active ? t.accent : t.border)
                  .text_size(10.5)
                  .font_medium()
                  .text_color(active ? t.foreground : t.muted)
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click((_e, cx) => {
                    this.selectedId = tab.id;
                    cx.notify();
                  })
                  .child(tab.label);
              }),
            ),
        ),
      )
      .child(
        v_flex()
          .w_full()
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .child(
            v_flex()
              .w_full()
              .pl(12)
              .pr(14)
              .pb(2)
              .gap(8)
              .when(visibleItems.length === 0 && loading, (el) =>
                el.child(
                  h_flex()
                    .py(20)
                    .justify_center()
                    .gap(8)
                    .items_center()
                    .text_color(t.dim)
                    .child(this.refreshIcon(true, 13))
                    .child(div().text_size(12).child("Checking installed harnesses...")),
                ),
              )
              .when(visibleItems.length === 0 && !loading, (el) =>
                el.child(
                  div()
                    .py(20)
                    .text_size(12)
                    .text_color(t.dim)
                    .child("No installed harnesses found."),
                ),
              )
              .children(visibleItems.map((item) => this.renderHarnessCard(t, item))),
          ),
      )
      .child(
        div()
          .w_full()
          .px(12)
          .child(
            h_flex()
              .w_full()
              .pt(6)
              .border_t(1)
              .border_color(t.border)
              .items_center()
              .justify_between()
              .child(
                div()
                  .text_size(10.5)
                  .text_color(t.dim)
                  .child(formatUpdatedAt(data?.updatedAt)),
              )
              .child(
                div()
                  .text_size(10.5)
                  .text_color(t.dim)
                  .child("Auto-refresh: 5m"),
              ),
          ),
      );
  }

  render() {
    const t = theme();
    return this.isDetail ? this.renderDetail(t) : this.renderStrip(t);
  }
}
