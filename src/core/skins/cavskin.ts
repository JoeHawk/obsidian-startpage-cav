import { Notice, TFile, TFolder } from "obsidian";
import { t } from "@/i18n";
import { createElement, createEmptyState, createGroupTitleRow, createTabContainer } from "./shared";
import { DEFAULT_SETTINGS } from "@/types";
import { MyUtil } from "@/utils/myutil";
import { PinnedItem, StartPageContext, StartPageSkin, TabFolderItem, TabSpec } from "./types";

// VaultCAV skin (Nora's start page): only tabs and lists.
// No header, search, "new note" chips, stats, meta rows, footer, closable tabs or item menus.
//
// Tab "Fixate": read live from a note Claude writes (settings.cavPinnedNotePath):
//   ## <group title>
//   - [[link]] — short comment
// Lines that are not headings or list items with a [[link]] are ignored.
//
// Folder tabs are found, not configured: every root folder with files becomes a tab, except
// settings.cavHiddenFolders and dot folders; settings.tabFolderPaths only sets the order (and keeps
// those tabs when empty). A tab's mode comes from its notes (settings.cavTabModes can force one):
//   clienti   — any note with fel: client → gallery of client notes, `imagine` (square) or initials
//   dosare    — any note with fel: dosar → groups Active (by termen) / Închise, plus a second row
//               of tabs, one per client folder (first-level subfolder), when there are two or more
//   documente — every file except Claude's memorie notes, grouped by subfolder
//   tipizate  — forced for Tipizate (default cavTabModes): gallery of templates, WhatsApp-style cards
//               (first-page picture <cavTemplateThumbs>/<file name>.png, made by Claude's script; type
//               badge; title = file name; subtitle = first-level subfolder = area of law, also a row of
//               sub-tabs from two areas up). Only the buttons act: „Folosește” copies the template into
//               <cavInboxFolder> as "<name> <date>" and opens the copy; „Modifică” opens the template itself
//               in its program. Without a picture the card shows a large type badge.
//   research  — forced for Research (default cavTabModes, merged with the saved ones): sub-tabs per
//               first-level subfolder = area of law (same areas as Tipizate), "Toate" grouped by area;
//               each document carries a tag with the kind of source, read from its name (sourceKind).
// Every file that is not a note shows a coloured type badge (PDF, Word, Excel…) instead of an icon.
// Switch „Ultimul an” (right of the tab bar, only on clienti/dosare tabs; settings.cavLastYear, saved):
// dosare and consultanțe show only notes with ultima_activitate in the last 365 days or a termen ahead
// (strict: an open dosar with no movement for a year is hidden too); a client shows if it or any of its
// dosare qualifies; sub-tabs keep only clients with something shown. ultima_activitate is kept current
// by Claude's script !scripts_Dosare/ultima_activitate.py (newest date in the dosar's document names).
// The view re-renders on every vault and metadata change, so tabs, sub-tabs and lists stay current.

export type CavTabMode = "clienti" | "dosare" | "documente" | "tipizate" | "research";

type Entry =
	| { kind: "group"; label: string }
	| { kind: "item"; file: TFile | null; label: string; comment: string; image?: TFile | null; tag?: SourceKind };

const LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/;

// Internal file code at the end of a name, e.g. "Cerere de chemare în judecată _014L02Fa017v2s".
const CODE_SUFFIX = /\s_\d{3}[A-Za-z0-9]*$/;

const collator = new Intl.Collator("ro", { sensitivity: "base", numeric: true });

// Kind of legal source, read from the natural file name Claude gives Research documents (rule in
// !setup_Research): a guide or an article wins over the act it is about ("Legea 123-2024 … articol").
type SourceKind = "legislatie" | "jurisprudenta" | "doctrina" | "ghid";
const SOURCE_ORDER: SourceKind[] = ["legislatie", "jurisprudenta", "doctrina", "ghid"];
const SOURCE_LABEL = {
	legislatie: "cav_kind_legislatie",
	jurisprudenta: "cav_kind_jurisprudenta",
	doctrina: "cav_kind_doctrina",
	ghid: "cav_kind_ghid",
} as const;
function sourceKind(name: string): SourceKind {
	const n = name.toLowerCase();
	if (/\bghid/.test(n)) return "ghid";
	if (/\barticol|juridice\.ro|universul juridic/.test(n)) return "doctrina";
	if (/^(legea|legi |hg |hotărârea guvernului|oug |og |ordinul|ordin |codul|monitorul oficial|directiva|propunere directivă|propunere de directivă|regulamentul|decretul|constituția)/.test(n)) return "legislatie";
	if (/^(decizia|sentința|încheierea|hotărârea|cedo|cjue)/.test(n)) return "jurisprudenta";
	return "doctrina";
}

// Kept across re-renders (the page is rebuilt on every vault change): selected tab and sub-tabs.
let activeTabId: string | null = null;
const activeSubTab = new Map<string, string>();
// „Ultimul an”: cutoff (YYYY-MM-DD, today − 365 days) and today, set at each render.
let cutoffDay = "";
let today = "";

// Scroll position of each tab panel, kept across re-renders and tab switches.
const scrollTops = new Map<string, number>();

function initials(label: string): string {
	const words = label.split(/[\s-]+/).filter((w) => /\p{L}/u.test(w));
	return words.slice(0, 2).map((w) => w.match(/\p{L}/u)![0].toUpperCase()).join("") || "?";
}

function hue(label: string): number {
	let h = 0;
	for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) % 360;
	return h;
}

function frontmatter(ctx: StartPageContext, file: TFile): Record<string, unknown> {
	return (ctx.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown>) ?? {};
}

function str(value: unknown): string {
	return value === null || value === undefined ? "" : String(value).trim();
}

// "2026-12-12" → "12.12.2026"; anything else is shown as written.
function formatDate(value: string): string {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
	return m ? `${m[3]}.${m[2]}.${m[1]}` : value;
}

function resolveLink(ctx: StartPageContext, value: unknown, sourcePath: string): TFile | null {
	const text = str(value);
	if (!text) return null;
	const link = LINK.exec(text);
	return ctx.app.metadataCache.getFirstLinkpathDest((link ? link[1] : text).trim(), sourcePath);
}

// Alias or target of a link property, e.g. client: "[[Ahmed _001|Ahmed]]" → "Ahmed".
function linkLabel(value: unknown): string {
	const text = str(value);
	const link = LINK.exec(text);
	if (!link) return text.replace(CODE_SUFFIX, "");
	return (link[2] || link[1]).trim().replace(CODE_SUFFIX, "");
}

export function cavDisplayTitle(ctx: StartPageContext, item: PinnedItem): string {
	if (item instanceof TFolder) {
		return item.name.replace(CODE_SUFFIX, "");
	}
	if (item.extension === "md") {
		const titlu = str(frontmatter(ctx, item).titlu);
		if (titlu) return titlu;
	}
	if (item.extension === "base") {
		// Bases are named "<project> - <what>": show only <what>.
		const dash = item.basename.indexOf(" - ");
		if (dash !== -1) return item.basename.slice(dash + 3);
	}
	return item.basename.replace(CODE_SUFFIX, "");
}

export default class CavSkin implements StartPageSkin {
	readonly style = "cav" as const;

	async render(ctx: StartPageContext): Promise<void> {
		const now = new Date();
		today = now.toLocaleDateString("sv-SE");
		cutoffDay = new Date(now.getTime() - 365 * 86400000).toLocaleDateString("sv-SE");
		const panels = new Map<string, Entry[]>();
		panels.set("fixate", await this.readFixate(ctx));
		const tabs: TabSpec[] = [{ id: "fixate", label: t("cav_tab_pinned"), notes: [], closable: false }];
		const folders = new Map<string, TabFolderItem>();
		for (const folder of this.tabFolders(ctx)) {
			const id = `folder-${folder.folderPath}`;
			folders.set(id, folder);
			tabs.push({ id, label: folder.folderName, notes: [], closable: false, folderPath: folder.folderPath });
		}
		const activeIndex = activeTabId ? tabs.findIndex((tab) => tab.id === activeTabId) : -1;
		if (activeIndex !== -1) ctx.setActiveTab(activeIndex);

		const tabContainer = createTabContainer(ctx, tabs, {
			renderPanel: (tab) => {
				const folder = folders.get(tab.id);
				if (!folder) return this.renderEntries(ctx, panels.get(tab.id) || [], t("cav_pinned_empty"));
				return this.folderPanel(ctx, folder);
			},
			decorateTab: (el, tab) =>
				el.addEventListener("click", () => {
					activeTabId = tab.id;
					showSwitch(tab.id);
				}),
		});
		tabContainer.classList.add("pinned-notes");

		// Switch „Ultimul an”, only on the tabs it filters.
		const filtered = new Set(
			tabs.filter((tab) => folders.has(tab.id) && ["clienti", "dosare"].includes(this.modeOf(ctx, folders.get(tab.id)!))).map((tab) => tab.id),
		);
		const sw = this.lastYearSwitch(ctx);
		tabContainer.querySelector(".tab-bar")?.appendChild(sw);
		const showSwitch = (id: string | undefined) => sw.toggleClass("is-hidden", !id || !filtered.has(id));
		showSwitch(tabs[Math.min(ctx.activeTabIndex, tabs.length - 1)]?.id);

		const grid = createElement("div", "content-grid single-section");
		grid.appendChild(tabContainer);
		const mainContent = createElement("main", "main-content density-comfortable");
		mainContent.appendChild(grid);
		ctx.container.appendChild(mainContent);
		this.keepScroll(tabContainer, tabs);
	}

	// Each tab panel is one scroll area (cav.css); its position survives re-renders and tab switches.
	private keepScroll(tabContainer: HTMLElement, tabs: TabSpec[]): void {
		const panels = Array.from(tabContainer.querySelectorAll<HTMLElement>(".tab-panel"));
		panels.forEach((panel, i) =>
			panel.addEventListener("scroll", () => scrollTops.set(tabs[i].id, panel.scrollTop), { passive: true }),
		);
		const restore = () =>
			panels.forEach((panel, i) => {
				if (panel.classList.contains("active")) panel.scrollTop = scrollTops.get(tabs[i].id) ?? 0;
			});
		requestAnimationFrame(restore);
		tabContainer
			.querySelectorAll(".tab-item")
			.forEach((el) => el.addEventListener("click", () => requestAnimationFrame(restore)));
	}

	private lastYearSwitch(ctx: StartPageContext): HTMLElement {
		const wrap = createElement("div", "cav-lastyear");
		wrap.appendChild(createElement("span", "cav-lastyear-label", t("cav_last_year")));
		const toggle = createElement("div", `checkbox-container${ctx.settings.cavLastYear ? " is-enabled" : ""}`);
		toggle.setAttribute("role", "switch");
		toggle.setAttribute("aria-checked", String(ctx.settings.cavLastYear));
		toggle.appendChild(document.createElement("input")).setAttribute("type", "checkbox");
		wrap.addEventListener("click", (event) => {
			event.preventDefault();
			ctx.settings.cavLastYear = !ctx.settings.cavLastYear;
			void ctx.plugin.saveSettings();
			MyUtil.refreshStartPage(ctx.app);
		});
		wrap.appendChild(toggle);
		return wrap;
	}

	private lastYear(ctx: StartPageContext): boolean {
		return !!ctx.settings.cavLastYear;
	}

	// Active in the last 365 days, or with a termen ahead.
	private isRecent(ctx: StartPageContext, f: TFile): boolean {
		const fm = frontmatter(ctx, f);
		const last = str(fm.ultima_activitate).slice(0, 10);
		const termen = str(fm.termen).slice(0, 10);
		return (!!last && last >= cutoffDay) || (!!termen && termen >= today);
	}

	// First-level folder names (= client folders) that hold a recent dosar or consultanță note.
	private recentClientFolders(ctx: StartPageContext): Set<string> {
		const names = new Set<string>();
		for (const f of ctx.app.vault.getMarkdownFiles()) {
			const fm = frontmatter(ctx, f);
			if (str(fm.pentru) !== "nora" || str(fm.fel) !== "dosar" || !this.isRecent(ctx, f)) continue;
			const parts = f.path.split("/");
			if (parts.length > 2) names.add(parts[1]);
		}
		return names;
	}

	private emptyText(ctx: StartPageContext): string {
		return t(this.lastYear(ctx) ? "cav_empty_year" : "cav_empty");
	}

	// ---- Fixate ----

	private async readFixate(ctx: StartPageContext): Promise<Entry[]> {
		const note = ctx.app.vault.getAbstractFileByPath(ctx.settings.cavPinnedNotePath);
		if (!(note instanceof TFile)) return [];
		let text = await ctx.app.vault.cachedRead(note);
		if (text.startsWith("---")) {
			const end = text.indexOf("\n---", 3);
			if (end !== -1) text = text.slice(text.indexOf("\n", end + 1) + 1);
		}
		const entries: Entry[] = [];
		for (const line of text.split(/\r?\n/)) {
			const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line);
			if (heading) {
				entries.push({ kind: "group", label: heading[1] });
				continue;
			}
			const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
			const link = bullet ? LINK.exec(bullet[1]) : null;
			if (!bullet || !link) continue;
			const file = ctx.app.metadataCache.getFirstLinkpathDest(link[1].trim(), note.path);
			const comment = bullet[1].slice(link.index + link[0].length).replace(/^[\s—–:-]+/, "").trim();
			const label = file ? cavDisplayTitle(ctx, file) : (link[2] || link[1]).trim().replace(CODE_SUFFIX, "");
			entries.push({ kind: "item", file, label, comment });
		}
		return entries;
	}

	// ---- Folder tabs ----

	// Root folders with files (or listed in tabFolderPaths), minus hidden ones; listed ones first, in that order.
	private tabFolders(ctx: StartPageContext): TabFolderItem[] {
		const hidden = new Set(ctx.settings.cavHiddenFolders || []);
		const order = ctx.settings.tabFolderPaths || [];
		const buckets = new Map<string, TFile[]>();
		for (const f of ctx.app.vault.getFiles()) {
			// Sync conflict copies are Claude's to resolve; Nora never sees them.
			if (f.name.includes(".sync-conflict-")) continue;
			const slash = f.path.indexOf("/");
			if (slash === -1) continue;
			const top = f.path.slice(0, slash);
			buckets.set(top, [...(buckets.get(top) || []), f]);
		}
		const folders: TabFolderItem[] = [];
		for (const child of ctx.app.vault.getRoot().children) {
			if (!(child instanceof TFolder) || child.name.startsWith(".") || hidden.has(child.name)) continue;
			const files = buckets.get(child.name) || [];
			if (!files.length && !order.includes(child.name)) continue;
			folders.push({ folderPath: child.name, folderName: child.name, files });
		}
		const rank = (f: TabFolderItem) => (order.includes(f.folderPath) ? order.indexOf(f.folderPath) : order.length);
		return folders.sort((a, b) => rank(a) - rank(b) || collator.compare(a.folderName, b.folderName));
	}

	private modeOf(ctx: StartPageContext, folder: TabFolderItem): CavTabMode {
		// Saved settings override the built-in defaults per folder, so new defaults reach existing installs.
		const modes = { ...DEFAULT_SETTINGS.cavTabModes, ...(ctx.settings.cavTabModes || {}) };
		const forced = modes[folder.folderPath] as CavTabMode | undefined;
		if (forced) return forced;
		let dosare = false;
		for (const f of this.noraNotes(ctx, folder.files)) {
			const fel = str(frontmatter(ctx, f).fel);
			if (fel === "client") return "clienti";
			if (fel === "dosar") dosare = true;
		}
		return dosare ? "dosare" : "documente";
	}

	private folderPanel(ctx: StartPageContext, folder: TabFolderItem): HTMLElement {
		const mode = this.modeOf(ctx, folder);
		if (mode === "clienti") return this.renderGallery(ctx, this.clientEntries(ctx, folder.files), this.emptyText(ctx));
		if (mode === "dosare") return this.dosarPanel(ctx, folder);
		if (mode === "tipizate") return this.renderTemplates(ctx, folder);
		if (mode === "research") return this.researchPanel(ctx, folder);
		return this.renderEntries(ctx, this.documentEntries(ctx, folder), t("cav_empty"));
	}

	// Dosare / Consultanță: "Toate" + one sub-tab per client folder that holds dosar notes.
	private dosarPanel(ctx: StartPageContext, folder: TabFolderItem): HTMLElement {
		const byClient = new Map<string, TFile[]>();
		for (const f of folder.files) {
			const rest = f.path.slice(folder.folderPath.length + 1);
			const slash = rest.indexOf("/");
			if (slash === -1) continue;
			const sub = rest.slice(0, slash);
			byClient.set(sub, [...(byClient.get(sub) || []), f]);
		}
		const shown = (n: TFile) => str(frontmatter(ctx, n).fel) !== "client" && (!this.lastYear(ctx) || this.isRecent(ctx, n));
		const clients = [...byClient.keys()]
			.filter((sub) => this.noraNotes(ctx, byClient.get(sub)!).some(shown))
			.map((sub) => ({ id: sub, label: sub.replace(CODE_SUFFIX, "") }))
			.sort((a, b) => collator.compare(a.label, b.label));
		const all = () => this.renderEntries(ctx, this.dosarEntries(ctx, folder.files, true), this.emptyText(ctx));
		if (clients.length < 2) return all();

		return this.subTabs(folder.folderPath, [
			{ id: "", label: t("cav_sub_all"), render: all },
			...clients.map((c) => ({
				id: c.id,
				label: c.label,
				render: () => this.renderEntries(ctx, this.dosarEntries(ctx, byClient.get(c.id)!, false), this.emptyText(ctx)),
			})),
		]);
	}

	// Second row of tabs (chips); the choice is kept per tab folder across re-renders.
	private subTabs(key: string, options: { id: string; label: string; render: () => HTMLElement }[]): HTMLElement {
		let current = activeSubTab.get(key) ?? "";
		if (!options.some((o) => o.id === current)) current = "";
		const wrap = createElement("div", "cav-subtabs");
		const bar = createElement("div", "cav-subtab-bar");
		const chips: HTMLElement[] = [];
		const panels: HTMLElement[] = [];
		options.forEach((option) => {
			const chip = createElement("div", `cav-subtab${option.id === current ? " active" : ""}`, option.label);
			chip.setAttribute("role", "tab");
			const panel = createElement("div", `cav-subpanel${option.id === current ? " active" : ""}`);
			panel.appendChild(option.render());
			chip.addEventListener("click", () => {
				activeSubTab.set(key, option.id);
				const panel = wrap.closest<HTMLElement>(".tab-panel");
				if (panel) panel.scrollTop = 0;
				chips.forEach((c, i) => {
					c.toggleClass("active", c === chip);
					panels[i].toggleClass("active", c === chip);
				});
			});
			chips.push(chip);
			panels.push(panel);
			bar.appendChild(chip);
		});
		wrap.appendChild(bar);
		panels.forEach((panel) => wrap.appendChild(panel));
		return wrap;
	}

	private noraNotes(ctx: StartPageContext, files: TFile[]): TFile[] {
		return files.filter((f) => f.extension === "md" && str(frontmatter(ctx, f).pentru) === "nora");
	}

	private clientEntries(ctx: StartPageContext, files: TFile[]): Entry[] {
		const recent = this.lastYear(ctx) ? this.recentClientFolders(ctx) : null;
		return this.noraNotes(ctx, files)
			.filter((f) => str(frontmatter(ctx, f).fel) === "client")
			.filter((f) => !recent || this.isRecent(ctx, f) || recent.has(f.parent?.name ?? ""))
			.map((f) => {
				const fm = frontmatter(ctx, f);
				const active = Number(fm.dosare_active) || 0;
				return {
					kind: "item" as const,
					file: f,
					label: cavDisplayTitle(ctx, f),
					comment: active > 0 ? t(active === 1 ? "cav_one_active" : "cav_n_active", String(active)) : "",
					image: resolveLink(ctx, fm.imagine, f.path),
				};
			})
			.sort((a, b) => collator.compare(a.label, b.label));
	}

	private dosarEntries(ctx: StartPageContext, files: TFile[], showClient: boolean): Entry[] {
		const notes = this.noraNotes(ctx, files).filter(
			(f) => str(frontmatter(ctx, f).fel) !== "client" && (!this.lastYear(ctx) || this.isRecent(ctx, f)),
		);
		const isClosed = (f: TFile) => str(frontmatter(ctx, f).stare).toLowerCase().startsWith("închis");
		const termen = (f: TFile) => str(frontmatter(ctx, f).termen);

		const active = notes.filter((f) => !isClosed(f)).sort((a, b) => {
			const ta = termen(a), tb = termen(b);
			if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
			if (!ta !== !tb) return ta ? -1 : 1; // with a termen first
			return collator.compare(cavDisplayTitle(ctx, a), cavDisplayTitle(ctx, b));
		});
		const closed = notes.filter(isClosed).sort((a, b) =>
			str(frontmatter(ctx, b).ultima_activitate).localeCompare(str(frontmatter(ctx, a).ultima_activitate)),
		);

		const item = (f: TFile, closedItem: boolean): Entry => {
			const fm = frontmatter(ctx, f);
			const parts = showClient ? [linkLabel(fm.client)] : [];
			if (closedItem) {
				parts.push(str(fm.stadiu));
			} else {
				if (termen(f)) parts.push(t("cav_termen", formatDate(termen(f))));
				parts.push(str(fm.ce_urmeaza) || str(fm.stadiu));
			}
			return { kind: "item", file: f, label: cavDisplayTitle(ctx, f), comment: parts.filter(Boolean).join(" · ") };
		};

		const entries: Entry[] = [];
		if (active.length) entries.push({ kind: "group", label: t("cav_group_active") }, ...active.map((f) => item(f, false)));
		if (closed.length) entries.push({ kind: "group", label: t("cav_group_closed") }, ...closed.map((f) => item(f, true)));
		return entries;
	}

	private documentEntries(ctx: StartPageContext, folder: TabFolderItem): Entry[] {
		const files = folder.files.filter((f) => !(f.extension === "md" && str(frontmatter(ctx, f).pentru) === "memorie"));
		const groups = new Map<string, TFile[]>();
		for (const f of files) {
			const parent = f.parent?.path ?? "";
			const rel = parent === folder.folderPath ? "" : parent.slice(folder.folderPath.length + 1);
			const label = rel.split("/").map((p) => p.replace(CODE_SUFFIX, "")).join(" › ");
			groups.set(label, [...(groups.get(label) || []), f]);
		}
		const entries: Entry[] = [];
		for (const label of [...groups.keys()].sort(collator.compare)) {
			if (label) entries.push({ kind: "group", label });
			const items = groups.get(label)!.map((f) => ({ kind: "item" as const, file: f, label: cavDisplayTitle(ctx, f), comment: "" }));
			entries.push(...items.sort((a, b) => collator.compare(a.label, b.label)));
		}
		return entries;
	}

	// ---- Research ----

	// Sub-tabs per area (first-level subfolder); "Toate" groups by area; within an area: by kind, then name.
	private researchPanel(ctx: StartPageContext, folder: TabFolderItem): HTMLElement {
		const items = folder.files
			.filter((f) => !f.name.startsWith("~$") && !(f.extension === "md" && str(frontmatter(ctx, f).pentru) === "memorie"))
			.map((f) => {
				const rest = f.path.slice(folder.folderPath.length + 1);
				const slash = rest.indexOf("/");
				const label = cavDisplayTitle(ctx, f);
				const tag = f.extension === "md" ? undefined : sourceKind(label);
				return { area: slash === -1 ? "" : rest.slice(0, slash), entry: { kind: "item" as const, file: f, label, comment: "", tag } };
			})
			.sort(
				(a, b) =>
					(a.entry.tag ? SOURCE_ORDER.indexOf(a.entry.tag) : 9) - (b.entry.tag ? SOURCE_ORDER.indexOf(b.entry.tag) : 9) ||
					collator.compare(a.entry.label, b.entry.label),
			);
		const areas = [...new Set(items.map((i) => i.area).filter(Boolean))].sort(collator.compare);
		const byArea = (area: string): Entry[] => items.filter((i) => i.area === area).map((i) => i.entry);
		const all = (): HTMLElement => {
			const entries: Entry[] = [...byArea("")];
			for (const area of areas) entries.push({ kind: "group", label: area }, ...byArea(area));
			return this.renderEntries(ctx, entries, t("cav_empty"));
		};
		if (areas.length < 2) return all();
		return this.subTabs(folder.folderPath, [
			{ id: "", label: t("cav_sub_all"), render: all },
			...areas.map((area) => ({ id: area, label: area, render: () => this.renderEntries(ctx, byArea(area), t("cav_empty")) })),
		]);
	}

	// ---- Rendering ----

	private renderEntries(ctx: StartPageContext, all: Entry[], emptyText: string): HTMLElement {
		// Drop group titles with no items under them.
		const entries = all.filter((e, i) => e.kind === "item" || all[i + 1]?.kind === "item");
		const list = createElement("div", "notes-list");
		if (!entries.length) {
			list.appendChild(createEmptyState(emptyText));
			return list;
		}
		for (const entry of entries) {
			if (entry.kind === "group") {
				list.appendChild(createGroupTitleRow(entry.label));
			} else {
				list.appendChild(this.createItem(ctx, entry));
			}
		}
		return list;
	}

	// ---- Tipizate ----

	private renderTemplates(ctx: StartPageContext, folder: TabFolderItem): HTMLElement {
		const items = folder.files
			.filter((f) => f.extension !== "md" && !f.name.startsWith("~$"))
			.map((f) => {
				const rest = f.path.slice(folder.folderPath.length + 1);
				const slash = rest.indexOf("/");
				return { file: f, area: slash === -1 ? "" : rest.slice(0, slash), title: f.basename.replace(CODE_SUFFIX, "") };
			})
			.sort((a, b) => collator.compare(a.area, b.area) || collator.compare(a.title, b.title));
		if (!items.length) {
			const list = createElement("div", "notes-list");
			list.appendChild(createEmptyState(t("cav_empty")));
			return list;
		}
		const areas = [...new Set(items.map((i) => i.area).filter(Boolean))];
		if (areas.length < 2) return this.templateGrid(ctx, items);
		return this.subTabs(folder.folderPath, [
			{ id: "", label: t("cav_sub_all"), render: () => this.templateGrid(ctx, items) },
			...areas.map((area) => ({ id: area, label: area, render: () => this.templateGrid(ctx, items.filter((i) => i.area === area)) })),
		]);
	}

	private templateGrid(ctx: StartPageContext, items: { file: TFile; area: string; title: string }[]): HTMLElement {
		const grid = createElement("div", "cav-templates");
		for (const { file, area, title } of items) {
			const card = createElement("div", "cav-tpl");
			const ext = file.extension.toLowerCase();
			const pic = createElement("div", "cav-tpl-pic");
			const thumb = ctx.app.vault.getAbstractFileByPath(`${ctx.settings.cavTemplateThumbs}/${file.name}.png`);
			if (thumb instanceof TFile) {
				const img = document.createElement("img");
				img.loading = "lazy";
				img.alt = "";
				img.src = ctx.app.vault.getResourcePath(thumb);
				pic.appendChild(img);
			} else {
				pic.addClass("is-empty");
				pic.appendChild(this.typeBadge(ext, true));
			}
			card.appendChild(pic);

			const body = createElement("div", "cav-tpl-body");
			const head = createElement("div", "cav-tpl-head");
			head.appendChild(this.typeBadge(ext, false));
			const titleEl = createElement("div", "cav-tpl-title", title);
			titleEl.setAttribute("title", title);
			head.appendChild(titleEl);
			body.appendChild(head);
			if (area) body.appendChild(createElement("div", "cav-tpl-area", area));
			// Only the buttons act: „Folosește” works on a copy; „Modifică” opens the template itself in its
			// program, and whatever is saved there becomes the template (picture refreshed by thumbs.py).
			const actions = createElement("div", "cav-tpl-actions");
			const edit = createElement("button", "cav-tpl-edit", t("cav_edit"));
			edit.addEventListener("click", (event) => {
				event.stopPropagation();
				void this.openExternally(ctx, file.path);
			});
			const use = createElement("button", "cav-tpl-use mod-cta", t("cav_use"));
			use.addEventListener("click", (event) => {
				event.stopPropagation();
				void this.useTemplate(ctx, file);
			});
			actions.appendChild(edit);
			actions.appendChild(use);
			body.appendChild(actions);
			card.appendChild(body);
			card.addEventListener("contextmenu", (event) => {
				event.preventDefault();
				event.stopPropagation();
			});
			grid.appendChild(card);
		}
		return grid;
	}

	private typeBadge(ext: string, large: boolean): HTMLElement {
		const kind = ext === "pdf" ? "pdf" : ["doc", "docx", "odt", "rtf"].includes(ext) ? "word" : ["xls", "xlsx", "ods", "csv"].includes(ext) ? "excel" : "other";
		return createElement("span", `cav-badge cav-badge-${kind}${large ? " is-large" : ""}`, ext.toUpperCase());
	}

	private async useTemplate(ctx: StartPageContext, file: TFile): Promise<void> {
		const vault = ctx.app.vault;
		const dest = ctx.settings.cavInboxFolder;
		try {
			if (!vault.getAbstractFileByPath(dest)) await vault.createFolder(dest);
			const base = `${dest}/${file.basename.replace(CODE_SUFFIX, "")} ${new Date().toLocaleDateString("sv-SE")}`;
			let path = `${base}.${file.extension}`;
			for (let i = 2; vault.getAbstractFileByPath(path); i++) path = `${base} (${i}).${file.extension}`;
			const copy = await vault.copy(file, path);
			new Notice(t("cav_used", copy.name));
			await this.openExternally(ctx, copy.path);
		} catch (error) {
			new Notice(t("cav_use_failed", String(error)));
		}
	}

	private async openExternally(ctx: StartPageContext, path: string): Promise<void> {
		const app = ctx.app as unknown as { openWithDefaultApp?: (p: string) => Promise<void> };
		if (app.openWithDefaultApp) await app.openWithDefaultApp(path);
	}

	// Clienți: cards with a square image (ID photo or logo, prepared by Claude) or coloured initials.
	private renderGallery(ctx: StartPageContext, entries: Entry[], emptyText: string): HTMLElement {
		const items = entries.filter((e): e is Extract<Entry, { kind: "item" }> => e.kind === "item");
		if (!items.length) {
			const list = createElement("div", "notes-list");
			list.appendChild(createEmptyState(emptyText));
			return list;
		}
		const grid = createElement("div", "cav-gallery");
		for (const entry of items) {
			const card = createElement("div", "note-item cav-card");
			if (entry.file) card.setAttribute("data-note-path", entry.file.path);
			const pic = createElement("div", "cav-card-img");
			if (entry.image) {
				const img = document.createElement("img");
				img.loading = "lazy";
				img.alt = "";
				img.src = ctx.app.vault.getResourcePath(entry.image);
				pic.appendChild(img);
			} else {
				const h = hue(entry.label);
				pic.addClass("cav-initials");
				pic.setText(initials(entry.label));
				pic.style.background = `hsl(${h}, 35%, 88%)`;
				pic.style.color = `hsl(${h}, 45%, 30%)`;
			}
			card.appendChild(pic);
			const body = createElement("div", "cav-card-body");
			body.appendChild(createElement("div", "cav-card-title", entry.label));
			if (entry.comment) body.appendChild(createElement("div", "cav-card-comment", entry.comment));
			card.appendChild(body);
			if (entry.file) this.bind(ctx, card, entry.file);
			grid.appendChild(card);
		}
		return grid;
	}

	private createItem(ctx: StartPageContext, entry: Extract<Entry, { kind: "item" }>): HTMLElement {
		const file = entry.file;
		const noteItem = createElement("div", `note-item${file ? "" : " is-missing"}`);
		if (file) noteItem.setAttribute("data-note-path", file.path);

		if (entry.image) {
			const thumb = createElement("div", "cav-thumb");
			const img = document.createElement("img");
			img.loading = "lazy";
			img.alt = "";
			img.src = ctx.app.vault.getResourcePath(entry.image);
			thumb.appendChild(img);
			noteItem.appendChild(thumb);
		}

		const titleRow = createElement("div", "note-title-row");
		// Notes need no icon; documents (PDF, Word…) and bases get a coloured type badge, as on the Tipizate cards.
		if (file && file.extension !== "md") titleRow.appendChild(this.typeBadge(file.extension.toLowerCase(), false));
		// Broken Fixate link: greyed out and inactive, so the mistake is visible but harmless.
		const title = file ? entry.label : `${entry.label} ${t("cav_missing")}`;
		const titleEl = createElement("div", "note-title", title);
		titleEl.setAttribute("title", title);
		titleRow.appendChild(titleEl);
		if (entry.tag) titleRow.appendChild(createElement("span", `cav-tag cav-tag-${entry.tag}`, t(SOURCE_LABEL[entry.tag])));

		const main = createElement("div", "note-main");
		main.appendChild(titleRow);
		if (entry.comment) main.appendChild(createElement("div", "note-preview cav-comment", entry.comment));
		noteItem.appendChild(main);

		if (file) this.bind(ctx, noteItem, file);
		return noteItem;
	}

	// Files Obsidian can't show (Word, Excel…) go straight to their program: through openNote they would
	// leave an empty tab behind, which the plugin turns into a second start page.
	private open(ctx: StartPageContext, file: TFile, options: { newTab?: boolean; event?: MouseEvent } = {}): void {
		const registry = (ctx.app as unknown as { viewRegistry?: { isExtensionRegistered?: (ext: string) => boolean } }).viewRegistry;
		const viewable = registry?.isExtensionRegistered ? registry.isExtensionRegistered(file.extension) : ["md", "pdf", "canvas", "base", "png", "jpg", "jpeg"].includes(file.extension);
		if (viewable) ctx.actions.openNote(file, options);
		else void this.openExternally(ctx, file.path);
	}

	private bind(ctx: StartPageContext, noteItem: HTMLElement, file: TFile): void {
		noteItem.setAttribute("role", "button");
		noteItem.setAttribute("tabindex", "0");
		noteItem.addEventListener("click", (event: MouseEvent) => {
			this.open(ctx, file, { event });
		});
		noteItem.addEventListener("keydown", (event: KeyboardEvent) => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				event.stopPropagation();
				this.open(ctx, file);
			}
		});
		noteItem.addEventListener("auxclick", (event: MouseEvent) => {
			if (event.button === 1) {
				event.preventDefault();
				this.open(ctx, file, { newTab: true });
			}
		});
		// No actions menu (pin, reveal in explorer): Nora has no file tree and doesn't manage the page.
		noteItem.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			event.stopPropagation();
		});
	}
}
