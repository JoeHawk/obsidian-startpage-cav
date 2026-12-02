import { TFile, TFolder } from "obsidian";
import { t } from "@/i18n";
import SvgUtil from "@/utils/svgutil";
import { createElement, createEmptyState, createGroupTitleRow, createTabContainer } from "./shared";
import { PinnedItem, StartPageContext, StartPageSkin, TabFolderItem, TabSpec } from "./types";

// VaultCAV skin (Nora's start page): only tabs and lists.
// No header, search, "new note" chips, stats, meta rows, footer, closable tabs or item menus.
//
// Tab "Fixate": read live from a note Claude writes (settings.cavPinnedNotePath):
//   ## <group title>
//   - [[link]] — short comment
// Lines that are not headings or list items with a [[link]] are ignored.
//
// Folder tabs: settings.cavTabModes maps a tab folder to a mode (unlisted folders → "documente"):
//   clienti   — client notes (pentru: nora, fel: client), with their `imagine` thumbnail
//   dosare    — dosar/subject notes (pentru: nora), groups Active (by termen) / Închise
//   documente — every file except Claude's memorie notes, grouped by subfolder
// The view re-renders on every vault change, so all tabs stay current.

export type CavTabMode = "clienti" | "dosare" | "documente";

type Entry =
	| { kind: "group"; label: string }
	| { kind: "item"; file: TFile | null; label: string; comment: string; image?: TFile | null };

const LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/;

// Internal file code at the end of a name, e.g. "Cerere de chemare în judecată _014L02Fa017v2s".
const CODE_SUFFIX = /\s_\d{3}[A-Za-z0-9]*$/;

const collator = new Intl.Collator("ro", { sensitivity: "base", numeric: true });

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
		const panels = new Map<string, Entry[]>();
		panels.set("fixate", await this.readFixate(ctx));
		const tabs: TabSpec[] = [{ id: "fixate", label: t("cav_tab_pinned"), notes: [], closable: false }];
		for (const folder of ctx.tabFolderItems || []) {
			const id = `folder-${folder.folderPath}`;
			panels.set(id, this.folderEntries(ctx, folder));
			tabs.push({ id, label: folder.folderName, notes: [], closable: false, folderPath: folder.folderPath });
		}

		const tabContainer = createTabContainer(ctx, tabs, {
			renderPanel: (tab) =>
				this.renderEntries(ctx, panels.get(tab.id) || [], t(tab.id === "fixate" ? "cav_pinned_empty" : "cav_empty")),
		});
		tabContainer.classList.add("pinned-notes");

		const grid = createElement("div", "content-grid single-section");
		grid.appendChild(tabContainer);
		const mainContent = createElement("main", "main-content density-comfortable");
		mainContent.appendChild(grid);
		ctx.container.appendChild(mainContent);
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

	private folderEntries(ctx: StartPageContext, folder: TabFolderItem): Entry[] {
		const mode = (ctx.settings.cavTabModes[folder.folderPath] as CavTabMode | undefined) ?? "documente";
		if (mode === "clienti") return this.clientEntries(ctx, folder.files);
		if (mode === "dosare") return this.dosarEntries(ctx, folder.files);
		return this.documentEntries(ctx, folder);
	}

	private noraNotes(ctx: StartPageContext, files: TFile[]): TFile[] {
		return files.filter((f) => f.extension === "md" && str(frontmatter(ctx, f).pentru) === "nora");
	}

	private clientEntries(ctx: StartPageContext, files: TFile[]): Entry[] {
		return this.noraNotes(ctx, files)
			.filter((f) => str(frontmatter(ctx, f).fel) === "client")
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

	private dosarEntries(ctx: StartPageContext, files: TFile[]): Entry[] {
		const notes = this.noraNotes(ctx, files).filter((f) => str(frontmatter(ctx, f).fel) !== "client");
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
			const parts = [linkLabel(fm.client)];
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
		// Notes need no icon; documents (PDF, Word…) and bases get one so they read differently.
		if (file && file.extension !== "md") {
			const icon = createElement("span", "note-kind-icon");
			icon.appendChild(SvgUtil.createFileIcon(file.extension));
			titleRow.appendChild(icon);
		}
		// Broken Fixate link: greyed out and inactive, so the mistake is visible but harmless.
		const title = file ? entry.label : `${entry.label} ${t("cav_missing")}`;
		const titleEl = createElement("div", "note-title", title);
		titleEl.setAttribute("title", title);
		titleRow.appendChild(titleEl);

		const main = createElement("div", "note-main");
		main.appendChild(titleRow);
		if (entry.comment) main.appendChild(createElement("div", "note-preview cav-comment", entry.comment));
		noteItem.appendChild(main);

		if (file) this.bind(ctx, noteItem, file);
		return noteItem;
	}

	private bind(ctx: StartPageContext, noteItem: HTMLElement, file: TFile): void {
		noteItem.setAttribute("role", "button");
		noteItem.setAttribute("tabindex", "0");
		noteItem.addEventListener("click", (event: MouseEvent) => {
			ctx.actions.openNote(file, { event });
		});
		noteItem.addEventListener("keydown", (event: KeyboardEvent) => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				event.stopPropagation();
				ctx.actions.openNote(file);
			}
		});
		noteItem.addEventListener("auxclick", (event: MouseEvent) => {
			if (event.button === 1) {
				event.preventDefault();
				ctx.actions.openNote(file, { newTab: true });
			}
		});
		// No actions menu (pin, reveal in explorer): Nora has no file tree and doesn't manage the page.
		noteItem.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			event.stopPropagation();
		});
	}
}
