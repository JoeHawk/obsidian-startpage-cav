import { TFile, TFolder } from "obsidian";
import { t } from "@/i18n";
import SvgUtil from "@/utils/svgutil";
import { createElement, createEmptyState, createGroupTitleRow, createNotesList, createTabContainer } from "./shared";
import { PinnedItem, StartPageContext, StartPageSkin, TabSpec } from "./types";

// VaultCAV skin (Nora's start page): only tabs and lists.
// No header, search, "new note" chips, stats, previews, meta rows, footer, closable tabs or item menus.
// Tab "Fixate": read live from a note Claude writes (settings.cavPinnedNotePath):
//   ## <group title>
//   - [[link]] — short comment
// Lines that are not headings or list items with a [[link]] are ignored. The view re-renders on every vault change.

type FixateEntry =
	| { kind: "group"; label: string }
	| { kind: "item"; file: TFile | null; label: string; comment: string };

const LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/;

// Internal file code at the end of a name, e.g. "Cerere de chemare în judecată _014L02Fa017v2s".
const CODE_SUFFIX = /\s_\d{3}[A-Za-z0-9]*$/;

export function cavDisplayTitle(ctx: StartPageContext, item: PinnedItem): string {
	if (item instanceof TFolder) {
		return item.name.replace(CODE_SUFFIX, "");
	}
	if (item.extension === "md") {
		const titlu = ctx.app.metadataCache.getFileCache(item)?.frontmatter?.titlu;
		if (typeof titlu === "string" && titlu.trim()) {
			return titlu.trim();
		}
	}
	if (item.extension === "base") {
		// Bases are named "<project> - <what>": show only <what>.
		const dash = item.basename.indexOf(" - ");
		if (dash !== -1) {
			return item.basename.slice(dash + 3);
		}
	}
	return item.basename.replace(CODE_SUFFIX, "");
}

export default class CavSkin implements StartPageSkin {
	readonly style = "cav" as const;

	async render(ctx: StartPageContext): Promise<void> {
		const fixate = await this.readFixate(ctx);
		const mainContent = createElement("main", "main-content density-comfortable");
		const grid = createElement("div", "content-grid single-section");

		const tabContainer = createTabContainer(ctx, this.buildTabs(ctx), {
			renderPanel: (tab) =>
				tab.id === "fixate" ? this.renderFixate(ctx, fixate) : createNotesList(ctx, tab.notes, {
					isPinned: false,
					emptyState: createEmptyState(t("cav_empty")),
					renderNote: (note) => this.createItem(ctx, note),
				}),
		});
		tabContainer.classList.add("pinned-notes");

		grid.appendChild(tabContainer);
		mainContent.appendChild(grid);
		ctx.container.appendChild(mainContent);
	}

	private buildTabs(ctx: StartPageContext): TabSpec[] {
		const tabs: TabSpec[] = [
			{ id: "fixate", label: t("cav_tab_pinned"), notes: [], closable: false },
		];
		for (const item of ctx.tabFolderItems || []) {
			tabs.push({
				id: `folder-${item.folderPath}`,
				label: item.folderName,
				notes: item.files,
				closable: false,
				folderPath: item.folderPath,
			});
		}
		return tabs;
	}

	private async readFixate(ctx: StartPageContext): Promise<FixateEntry[]> {
		const note = ctx.app.vault.getAbstractFileByPath(ctx.settings.cavPinnedNotePath);
		if (!(note instanceof TFile)) {
			return [];
		}
		let text = await ctx.app.vault.cachedRead(note);
		if (text.startsWith("---")) {
			const end = text.indexOf("\n---", 3);
			if (end !== -1) {
				text = text.slice(text.indexOf("\n", end + 1) + 1);
			}
		}
		const entries: FixateEntry[] = [];
		for (const line of text.split(/\r?\n/)) {
			const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line);
			if (heading) {
				entries.push({ kind: "group", label: heading[1] });
				continue;
			}
			const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
			const link = bullet ? LINK.exec(bullet[1]) : null;
			if (!bullet || !link) {
				continue;
			}
			const file = ctx.app.metadataCache.getFirstLinkpathDest(link[1].trim(), note.path);
			const comment = bullet[1].slice(link.index + link[0].length).replace(/^[\s—–:-]+/, "").trim();
			const label = file ? cavDisplayTitle(ctx, file) : (link[2] || link[1]).trim().replace(CODE_SUFFIX, "");
			entries.push({ kind: "item", file, label, comment });
		}
		// Drop group titles with no items under them.
		return entries.filter((e, i) => e.kind === "item" || entries[i + 1]?.kind === "item");
	}

	private renderFixate(ctx: StartPageContext, entries: FixateEntry[]): HTMLElement {
		const list = createElement("div", "notes-list");
		if (!entries.some((e) => e.kind === "item")) {
			list.appendChild(createEmptyState(t("cav_pinned_empty")));
			return list;
		}
		for (const entry of entries) {
			if (entry.kind === "group") {
				list.appendChild(createGroupTitleRow(entry.label));
			} else if (entry.file) {
				const el = this.createItem(ctx, entry.file, entry.comment, entry.label);
				if (el) list.appendChild(el);
			} else {
				// Broken link: shown greyed out and inactive, so Claude's mistake is visible but harmless.
				const el = createElement("div", "note-item is-missing");
				const main = createElement("div", "note-main");
				const row = createElement("div", "note-title-row");
				row.appendChild(createElement("div", "note-title", `${entry.label} ${t("cav_missing")}`));
				main.appendChild(row);
				el.appendChild(main);
				list.appendChild(el);
			}
		}
		return list;
	}

	private createItem(ctx: StartPageContext, item: PinnedItem | null, comment = "", label = ""): HTMLElement | null {
		if (!item) {
			return null;
		}
		const isFolder = item instanceof TFolder;
		const noteItem = createElement("div", `note-item${isFolder ? " is-folder" : ""}`);
		noteItem.setAttribute("data-note-path", item.path);

		const titleRow = createElement("div", "note-title-row");
		// Notes need no icon; documents (PDF, Word…) and folders get one so they read differently.
		if (isFolder || item.extension !== "md") {
			const icon = createElement("span", "note-kind-icon");
			icon.appendChild(isFolder ? SvgUtil.createFolderIcon() : SvgUtil.createFileIcon(item.extension));
			titleRow.appendChild(icon);
		}
		const title = label || cavDisplayTitle(ctx, item);
		const titleEl = createElement("div", "note-title", title);
		titleEl.setAttribute("title", title);
		titleRow.appendChild(titleEl);

		const main = createElement("div", "note-main");
		main.appendChild(titleRow);
		if (comment) {
			main.appendChild(createElement("div", "note-preview cav-comment", comment));
		}
		noteItem.appendChild(main);

		this.bind(ctx, noteItem, item);
		return noteItem;
	}

	private bind(ctx: StartPageContext, noteItem: HTMLElement, item: PinnedItem): void {
		if (!(item instanceof TFile)) {
			return;
		}
		noteItem.setAttribute("role", "button");
		noteItem.setAttribute("tabindex", "0");
		noteItem.addEventListener("click", (event: MouseEvent) => {
			ctx.actions.openNote(item, { event });
		});
		noteItem.addEventListener("keydown", (event: KeyboardEvent) => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				event.stopPropagation();
				ctx.actions.openNote(item);
			}
		});
		noteItem.addEventListener("auxclick", (event: MouseEvent) => {
			if (event.button === 1) {
				event.preventDefault();
				ctx.actions.openNote(item, { newTab: true });
			}
		});
		// No actions menu (pin, reveal in explorer): Nora has no file tree and doesn't manage the page.
		noteItem.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			event.stopPropagation();
		});
	}
}
