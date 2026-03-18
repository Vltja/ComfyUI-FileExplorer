import { app } from "../../scripts/app.js";

const STYLE_ID = "fe-styles";
const API_BASE = "/file_explorer";

function apiFetch(path, options = {}) {
    return fetch(`${API_BASE}${path}`, options).then(r => {
        if (!r.ok) return r.json().then(d => { throw new Error(d.error || "Request failed"); });
        return r.json();
    });
}

class FileExplorerExtension {
    constructor() {
        this.currentPath = "";
        this.entries = [];
        this.selectedEntry = null;
        this.history = [];
        this.historyIdx = -1;
        this.sortField = "name";
        this.sortAsc = true;
        this.visible = false;
        this.clipboard = null; // { action: "copy"|"cut", path: string }
    }

    async init() {
        // Inject CSS
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = new URL("file_explorer.css", import.meta.url).href;
        link.id = STYLE_ID;
        document.head.appendChild(link);

        // Global click to close context menu
        document.addEventListener("click", (e) => {
            if (this.ctxMenu && !this.ctxMenu.contains(e.target)) {
                this.ctxMenu.classList.remove("visible");
            }
        });
    }

    toggle() {
        this.visible ? this.hide() : this.show();
    }

    show() {
        this.visible = true;
        if (!this.overlay) this.buildDOM();
        this.overlay.classList.remove("hidden");
        this.navigateTo("");
    }

    hide() {
        this.visible = false;
        if (this.overlay) this.overlay.classList.add("hidden");
        if (this.ctxMenu) this.ctxMenu.classList.remove("visible");
    }

    buildDOM() {
        // Overlay
        this.overlay = document.createElement("div");
        this.overlay.className = "fe-overlay hidden";

        // Dialog
        const dialog = document.createElement("div");
        dialog.className = "fe-dialog";

        // Header
        const header = document.createElement("div");
        header.className = "fe-header";
        header.innerHTML = `<h3>File Explorer</h3>`;
        const closeBtn = document.createElement("button");
        closeBtn.className = "fe-tb-btn";
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", () => this.hide());
        header.appendChild(closeBtn);

        // Toolbar
        const toolbar = document.createElement("div");
        toolbar.className = "fe-toolbar";

        // Back / Forward
        this.backBtn = this._tbBtn("←", "Back", () => this.goBack());
        this.fwdBtn = this._tbBtn("→", "Forward", () => this.goForward());
        this.backBtn.style.opacity = "0.4";
        this.fwdBtn.style.opacity = "0.4";
        toolbar.appendChild(this.backBtn);
        toolbar.appendChild(this.fwdBtn);

        // Up button
        toolbar.appendChild(this._tbBtn("↑", "Up", () => this.goUp()));

        // Breadcrumb
        this.breadcrumb = document.createElement("div");
        this.breadcrumb.className = "fe-breadcrumb";
        toolbar.appendChild(this.breadcrumb);

        // Action buttons
        toolbar.appendChild(this._tbBtn("+ New Folder", "New Folder", () => this.showNewFolderModal()));
        toolbar.appendChild(this._tbBtn("⬆ Upload", "Upload", () => this.uploadInput.click()));

        // Hidden file input
        this.uploadInput = document.createElement("input");
        this.uploadInput.type = "file";
        this.uploadInput.multiple = true;
        this.uploadInput.style.display = "none";
        this.uploadInput.addEventListener("change", (e) => this.handleUpload(e.target.files));

        // File list header
        this.listHeader = document.createElement("div");
        this.listHeader.className = "fe-filelist-header";
        this.listHeader.innerHTML = `
            <span data-sort="name">Name</span>
            <span data-sort="size">Size</span>
            <span data-sort="type">Type</span>
            <span data-sort="modified">Modified</span>
        `;
        this.listHeader.querySelectorAll("span").forEach(span => {
            span.addEventListener("click", () => {
                const field = span.dataset.sort;
                if (this.sortField === field) {
                    this.sortAsc = !this.sortAsc;
                } else {
                    this.sortField = field;
                    this.sortAsc = true;
                }
                this.renderEntries();
            });
        });

        // File list container
        this.listWrap = document.createElement("div");
        this.listWrap.className = "fe-filelist-wrap";
        this.listWrap.addEventListener("dragover", (e) => {
            e.preventDefault();
            dialog.classList.add("fe-drop-active");
        });
        this.listWrap.addEventListener("dragleave", () => {
            dialog.classList.remove("fe-drop-active");
        });
        this.listWrap.addEventListener("drop", (e) => {
            e.preventDefault();
            dialog.classList.remove("fe-drop-active");
            if (e.dataTransfer.files.length) this.handleUpload(e.dataTransfer.files);
        });

        // Status bar
        this.statusBar = document.createElement("div");
        this.statusBar.className = "fe-statusbar";

        // Context menu
        this.ctxMenu = document.createElement("div");
        this.ctxMenu.className = "fe-ctx-menu";

        // Assemble
        this.listWrap.appendChild(this.listHeader);
        dialog.appendChild(header);
        dialog.appendChild(toolbar);
        dialog.appendChild(this.listWrap);
        dialog.appendChild(this.statusBar);
        this.overlay.appendChild(dialog);
        this.overlay.appendChild(this.ctxMenu);

        // Close on overlay click
        this.overlay.addEventListener("click", (e) => {
            if (e.target === this.overlay) this.hide();
        });

        // Keyboard
        document.addEventListener("keydown", (e) => {
            if (!this.visible) return;
            if (e.key === "Escape") this.hide();
            if (e.key === "Backspace" && !e.target.closest("input")) this.goUp();
            if (e.key === "Delete" && this.selectedEntry && !e.target.closest("input")) {
                this.confirmDelete(this.selectedEntry);
            }
        });

        document.body.appendChild(this.overlay);
    }

    _tbBtn(text, title, handler) {
        const btn = document.createElement("button");
        btn.className = "fe-tb-btn";
        btn.textContent = text;
        btn.title = title;
        btn.addEventListener("click", handler);
        return btn;
    }

    // --- Navigation ---

    async navigateTo(path, addToHistory = true) {
        try {
            const data = await apiFetch(`/list?path=${encodeURIComponent(path)}`);
            this.currentPath = data.path;
            this.entries = data.entries;
            this.selectedEntry = null;
            if (addToHistory) {
                // Trim forward history
                this.history = this.history.slice(0, this.historyIdx + 1);
                this.history.push(path);
                this.historyIdx = this.history.length - 1;
            }
            this.renderBreadcrumb();
            this.renderEntries();
            this.updateNavBtns();
        } catch (err) {
            alert("Error: " + err.message);
        }
    }

    goBack() {
        if (this.historyIdx > 0) {
            this.historyIdx--;
            this.navigateTo(this.history[this.historyIdx], false);
        }
    }

    goForward() {
        if (this.historyIdx < this.history.length - 1) {
            this.historyIdx++;
            this.navigateTo(this.history[this.historyIdx], false);
        }
    }

    goUp() {
        const parts = this.currentPath.split("/").filter(Boolean);
        if (parts.length === 0) return;
        parts.pop();
        this.navigateTo(parts.join("/"));
    }

    updateNavBtns() {
        this.backBtn.style.opacity = this.historyIdx > 0 ? "1" : "0.4";
        this.fwdBtn.style.opacity = this.historyIdx < this.history.length - 1 ? "1" : "0.4";
    }

    // --- Rendering ---

    renderBreadcrumb() {
        this.breadcrumb.innerHTML = "";
        const parts = this.currentPath.split("/").filter(Boolean);
        // Root
        const rootBtn = document.createElement("button");
        rootBtn.className = "fe-crumb";
        rootBtn.textContent = "root";
        rootBtn.addEventListener("click", () => this.navigateTo(""));
        this.breadcrumb.appendChild(rootBtn);

        let cumulative = "";
        for (const part of parts) {
            cumulative += (cumulative ? "/" : "") + part;
            const sep = document.createElement("span");
            sep.className = "fe-crumb-sep";
            sep.textContent = "/";
            this.breadcrumb.appendChild(sep);

            const btn = document.createElement("button");
            btn.className = "fe-crumb";
            btn.textContent = part;
            btn.addEventListener("click", () => this.navigateTo(cumulative));
            this.breadcrumb.appendChild(btn);
        }
    }

    renderEntries() {
        // Remove old entries (keep header)
        const old = this.listWrap.querySelectorAll(".fe-entry");
        old.forEach(el => el.remove());

        // Sort
        const sorted = [...this.entries].sort((a, b) => {
            // Dirs first
            if (a.type === "dir" && b.type !== "dir") return -1;
            if (a.type !== "dir" && b.type === "dir") return 1;

            let va, vb;
            switch (this.sortField) {
                case "size": va = a.size; vb = b.size; break;
                case "modified": va = a.modified; vb = b.modified; break;
                default: va = a.name.toLowerCase(); vb = b.name.toLowerCase(); break;
            }
            if (va < vb) return this.sortAsc ? -1 : 1;
            if (va > vb) return this.sortAsc ? 1 : -1;
            return 0;
        });

        for (const entry of sorted) {
            const el = document.createElement("div");
            el.className = "fe-entry";
            el.dataset.name = entry.name;
            el.dataset.type = entry.type;

            const icon = entry.type === "dir" ? "📁" : this._fileIcon(entry.name);
            const size = entry.type === "dir" ? "—" : this._formatSize(entry.size);
            const date = new Date(entry.modified * 1000).toLocaleDateString(undefined, {
                year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
            });

            el.innerHTML = `
                <div class="fe-entry-name"><span class="fe-entry-icon">${icon}</span>${this._esc(entry.name)}</div>
                <div class="fe-entry-size">${size}</div>
                <div class="fe-entry-type">${entry.type}</div>
                <div class="fe-entry-date">${date}</div>
            `;

            el.addEventListener("click", (e) => {
                this.selectEntry(entry, el);
            });
            el.addEventListener("dblclick", () => {
                if (entry.type === "dir") {
                    const newPath = this.currentPath ? this.currentPath + "/" + entry.name : entry.name;
                    this.navigateTo(newPath);
                } else {
                    this.downloadFile(entry.name);
                }
            });
            el.addEventListener("contextmenu", (e) => {
                e.preventDefault();
                this.selectEntry(entry, el);
                this.showContextMenu(e, entry);
            });

            this.listWrap.appendChild(el);
        }

        // Status
        const dirs = this.entries.filter(e => e.type === "dir").length;
        const files = this.entries.filter(e => e.type === "file").length;
        this.statusBar.textContent = `${dirs} folder${dirs !== 1 ? "s" : ""}, ${files} file${files !== 1 ? "s" : ""}`;
    }

    selectEntry(entry, el) {
        this.listWrap.querySelectorAll(".fe-entry.selected").forEach(e => e.classList.remove("selected"));
        el.classList.add("selected");
        this.selectedEntry = entry;
    }

    _fileIcon(name) {
        const ext = name.split(".").pop().toLowerCase();
        const icons = {
            png: "🖼", jpg: "🖼", jpeg: "🖼", gif: "🖼", webp: "🖼", bmp: "🖼", svg: "🖼",
            mp4: "🎬", webm: "🎬", avi: "🎬", mov: "🎬", mkv: "🎬",
            mp3: "🎵", wav: "🎵", ogg: "🎵", flac: "🎵",
            py: "🐍", js: "📜", ts: "📜", json: "📋", yaml: "📋", yml: "📋", toml: "📋",
            txt: "📄", md: "📄", csv: "📊",
            zip: "📦", tar: "📦", gz: "📦", rar: "📦", "7z": "📦",
            safetensors: "🧠", pt: "🧠", bin: "🧠", ckpt: "🧠",
        };
        return icons[ext] || "📄";
    }

    _formatSize(bytes) {
        if (bytes === 0) return "0 B";
        const k = 1024;
        const sizes = ["B", "KB", "MB", "GB", "TB"];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
    }

    _esc(str) {
        const d = document.createElement("div");
        d.textContent = str;
        return d.innerHTML;
    }

    // --- Context Menu ---

    showContextMenu(e, entry) {
        this.ctxMenu.innerHTML = "";
        const items = [];

        if (entry.type === "dir") {
            items.push({ label: "📂 Open", action: () => {
                const newPath = this.currentPath ? this.currentPath + "/" + entry.name : entry.name;
                this.navigateTo(newPath);
            }});
        } else {
            items.push({ label: "⬇ Download", action: () => this.downloadFile(entry.name) });
        }

        items.push({ sep: true });
        items.push({ label: "📋 Copy", action: () => {
            this.clipboard = { action: "copy", path: this.currentPath ? this.currentPath + "/" + entry.name : entry.name };
        }});
        items.push({ label: "✂ Cut", action: () => {
            this.clipboard = { action: "cut", path: this.currentPath ? this.currentPath + "/" + entry.name : entry.name };
        }});

        if (this.clipboard) {
            items.push({ sep: true });
            items.push({ label: "📋 Paste", action: () => this.pasteEntry(entry.name) });
        }

        items.push({ sep: true });
        items.push({ label: "✏ Rename", action: () => this.showRenameModal(entry) });
        items.push({ label: "🗑 Delete", action: () => this.confirmDelete(entry), danger: true });

        for (const item of items) {
            if (item.sep) {
                const sep = document.createElement("div");
                sep.className = "fe-ctx-sep";
                this.ctxMenu.appendChild(sep);
                continue;
            }
            const btn = document.createElement("button");
            btn.className = "fe-ctx-item";
            btn.textContent = item.label;
            if (item.danger) btn.style.color = "#f44";
            btn.addEventListener("click", () => {
                this.ctxMenu.classList.remove("visible");
                item.action();
            });
            this.ctxMenu.appendChild(btn);
        }

        // Position
        const x = Math.min(e.clientX, window.innerWidth - 180);
        const y = Math.min(e.clientY, window.innerHeight - 250);
        this.ctxMenu.style.left = x + "px";
        this.ctxMenu.style.top = y + "px";
        this.ctxMenu.classList.add("visible");
    }

    // --- File Operations ---

    async handleUpload(files) {
        if (!files || files.length === 0) return;
        const form = new FormData();
        for (const f of files) {
            form.append("files", f);
        }
        try {
            const data = await fetch(`${API_BASE}/upload?path=${encodeURIComponent(this.currentPath)}`, {
                method: "POST",
                body: form,
            }).then(r => r.json());
            if (data.error) throw new Error(data.error);
            this.navigateTo(this.currentPath, false);
        } catch (err) {
            alert("Upload error: " + err.message);
        }
        this.uploadInput.value = "";
    }

    downloadFile(name) {
        const path = this.currentPath ? this.currentPath + "/" + name : name;
        window.open(`${API_BASE}/download?path=${encodeURIComponent(path)}`, "_blank");
    }

    async confirmDelete(entry) {
        if (!confirm(`Delete "${entry.name}"?${entry.type === "dir" ? " This will delete all contents." : ""}`)) return;
        try {
            const path = this.currentPath ? this.currentPath + "/" + entry.name : entry.name;
            await apiFetch("/delete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ path }),
            });
            this.selectedEntry = null;
            this.navigateTo(this.currentPath, false);
        } catch (err) {
            alert("Delete error: " + err.message);
        }
    }

    async pasteEntry(targetName) {
        if (!this.clipboard) return;
        const srcPath = this.clipboard.path;
        const srcName = srcPath.split("/").pop();
        const dstPath = this.currentPath ? this.currentPath + "/" + srcName : srcName;

        try {
            if (this.clipboard.action === "copy") {
                await apiFetch("/copy", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ src: srcPath, dst: dstPath }),
                });
            } else {
                await apiFetch("/move", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ src: srcPath, dst: dstPath }),
                });
                this.clipboard = null;
            }
            this.navigateTo(this.currentPath, false);
        } catch (err) {
            alert("Paste error: " + err.message);
        }
    }

    async showNewFolderModal() {
        const name = await this._promptModal("New Folder", "Folder name:");
        if (!name) return;
        try {
            await apiFetch("/mkdir", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ dir: this.currentPath, name }),
            });
            this.navigateTo(this.currentPath, false);
        } catch (err) {
            alert("Error: " + err.message);
        }
    }

    async showRenameModal(entry) {
        const newName = await this._promptModal("Rename", "New name:", entry.name);
        if (!newName || newName === entry.name) return;
        const srcPath = this.currentPath ? this.currentPath + "/" + entry.name : entry.name;
        const dstPath = this.currentPath ? this.currentPath + "/" + newName : newName;
        try {
            await apiFetch("/move", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ src: srcPath, dst: dstPath }),
            });
            this.selectedEntry = null;
            this.navigateTo(this.currentPath, false);
        } catch (err) {
            alert("Rename error: " + err.message);
        }
    }

    _promptModal(title, label, defaultValue = "") {
        return new Promise((resolve) => {
            const overlay = document.createElement("div");
            overlay.className = "fe-modal-overlay";
            const modal = document.createElement("div");
            modal.className = "fe-modal";
            modal.innerHTML = `<h4>${this._esc(title)}</h4><label style="font-size:12px;color:#aaa;margin-bottom:6px;display:block">${this._esc(label)}</label>`;
            const input = document.createElement("input");
            input.type = "text";
            input.value = defaultValue;
            modal.appendChild(input);
            const actions = document.createElement("div");
            actions.className = "fe-modal-actions";

            const cancelBtn = document.createElement("button");
            cancelBtn.className = "fe-modal-btn";
            cancelBtn.textContent = "Cancel";
            cancelBtn.addEventListener("click", () => { document.body.removeChild(overlay); resolve(null); });

            const okBtn = document.createElement("button");
            okBtn.className = "fe-modal-btn primary";
            okBtn.textContent = "OK";
            okBtn.addEventListener("click", () => {
                const val = input.value.trim();
                document.body.removeChild(overlay);
                resolve(val || null);
            });

            input.addEventListener("keydown", (e) => {
                if (e.key === "Enter") okBtn.click();
                if (e.key === "Escape") cancelBtn.click();
            });

            actions.appendChild(cancelBtn);
            actions.appendChild(okBtn);
            modal.appendChild(actions);
            overlay.appendChild(modal);
            overlay.addEventListener("click", (e) => {
                if (e.target === overlay) { document.body.removeChild(overlay); resolve(null); }
            });
            document.body.appendChild(overlay);
            input.focus();
            input.select();
        });
    }
}

const FOLDER_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M20 6h-8l-2-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V8h16v10z"/></svg>`;

const ext = new FileExplorerExtension();
app.registerExtension({
    name: "ComfyUI.FileExplorer",
    actionBarButtons: [
        {
            icon: "icon-[mdi--folder-open-outline] size-4",
            tooltip: "File Explorer",
            onClick: () => ext.toggle(),
        },
    ],
    async setup() {
        await ext.init();
        // Replace iconify icon with inline SVG so it always renders
        const replaceIcon = () => {
            const btn = document.querySelector('button[aria-label="File Explorer"]');
            if (btn) {
                btn.innerHTML = FOLDER_SVG;
                return;
            }
            requestAnimationFrame(replaceIcon);
        };
        requestAnimationFrame(replaceIcon);
    },
});
