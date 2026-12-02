import { TFile, TFolder } from "obsidian";
import { t } from "@/i18n";
import SvgUtil from "@/utils/svgutil";
import { createElement, createEmptyState, createNotesList, createTabContainer } from "./shared";
import { PinnedItem, StartPageContext, StartPageSkin, TabSpec } from "./types";

// VaultCAV skin (Nora's start page): only tabs and lists.
// No header, search, "new note" chips, stats, previews, meta rows, footer, closable tabs or item menus.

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
		const mainContent = createElement("main", "main-content density-comfortable");
		const grid = createElement("div", "content-grid single-section");

		const tabContainer = createTabContainer(ctx, this.buildTabs(ctx), {
			renderPanel: (tab) =>
				createNotesList(ctx, tab.notes, {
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
			{ id: "pinned", label: t("cav_tab_now"), notes: ctx.pinnedNotes || [], closable: false },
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

	private createItem(ctx: StartPageContext, item: PinnedItem | null): HTMLElement | null {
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
		const title = cavDisplayTitle(ctx, item);
		const titleEl = createElement("div", "note-title", title);
		titleEl.setAttribute("title", title);
		titleRow.appendChild(titleEl);

		const main = createElement("div", "note-main");
		main.appendChild(titleRow);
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
