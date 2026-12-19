import { Menu, setIcon } from 'obsidian';
import { t } from '../../localization';
import type { CompanionStatus, MediaItem, SortField, SortOrder, TableViewConfig } from '../../types';
import { COMPANION_STATUSES } from '../../services/media/people';
import { OptionPicker } from './OptionPicker';
import type { OptionColor } from './tagColors';
import { formatIsoForDisplay, HierarchicalDatePicker } from '../../modals/HierarchicalDatePicker';
import {
    CellValue, MIN_COLUMN_WIDTH, TableColumnDef, TableLabels, columnWidth, findCompanion, getCellValue, sortFieldForColumn,
} from './tableColumns';

export interface TableGroup {
    label: string;
    items: MediaItem[];
    progress?: { text: string; title: string } | null;
}

export interface TableViewOptions {
    container: HTMLElement;
    items: MediaItem[];
    groups: TableGroup[] | null;
    columns: TableColumnDef[];
    config: TableViewConfig | undefined;
    statusOptions: Array<{ status: string; label: string }>;
    companionLabels: Record<CompanionStatus, string>;
    halfRatings: boolean;
    currentSort: { field: SortField; order: SortOrder };
    onSortChange: (field: SortField, order: SortOrder) => void;
    isSelected: (item: MediaItem) => boolean;
    onOpen: (item: MediaItem) => void;
    onContextMenu: (item: MediaItem, x: number, y: number) => void;
    onUpdate: (item: MediaItem, updates: Record<string, unknown>) => void;
    onPerson: (item: MediaItem, name: string, change: { status?: CompanionStatus | null; rating?: number | null }) => void;
    onConfigChange: (config: TableViewConfig) => void;
    onOpenColumns: () => void;
    /** Whether chips of this column can be edited in place for this item */
    isListEditable: (item: MediaItem, column: TableColumnDef) => boolean;
    /** Every value already used in this column (for the picker) */
    getListOptions: (column: TableColumnDef) => string[];
    getOptionColor: (column: TableColumnDef, value: string) => OptionColor;
    onOptionColor: (column: TableColumnDef, value: string, color: OptionColor) => void;
    onListChange: (item: MediaItem, column: TableColumnDef, values: string[]) => void;
    /** Whether a date/number/text column can be edited in place for this item */
    isTextEditable: (item: MediaItem, column: TableColumnDef) => boolean;
    onTextChange: (item: MediaItem, column: TableColumnDef, value: string | number | null) => void;
    /** Called right as an in-cell edit commits, so the next render can briefly flash that cell. */
    onCellSaved: (item: MediaItem, column: TableColumnDef) => void;
    /** Whether this cell was the one just edited (drives the save-flash animation on the next render). */
    isJustSaved: (item: MediaItem, column: TableColumnDef) => boolean;
}

/** Groups the user folded; kept for the session so a refresh does not reopen them. */
const collapsedGroups = new Set<string>();

export function buildTableLabels(): TableLabels {
    return {
        name: t('tableColName'), status: t('tableColStatus'), rating: t('tableColRating'), year: t('tableColYear'),
        started: t('tableColStarted'), finished: t('tableColFinished'), tags: t('tableColTags'), genres: t('tableColGenres'),
        favorite: t('tableColFavorite'), community: t('tableColCommunity'), progress: t('tableColProgress'),
        franchise: t('tableColFranchise'), people: t('tableColPeople'), platforms: t('tableColPlatforms'),
        creators: t('tableColCreators'), artists: t('tableColArtists'), personStatus: t('tableColStatus'), personRating: t('tableColScore'),
        episodeTotal: 'Episodes total', episodeCurrent: 'Episodes current',
    };
}

export function formatStars(value: number | null | undefined): string {
    if (!value || value <= 0) return '';
    const whole = Math.floor(value);
    return '\u2605'.repeat(whole) + (value - whole >= 0.5 ? '\u00BD' : '');
}

/** Table layout of a media library: sticky header, resizable columns, in-cell editing of status and scores. */
export class TableView {
    private readonly config: TableViewConfig;
    private tableEl!: HTMLTableElement;
    private readonly colEls = new Map<string, HTMLTableColElement>();

    constructor(private readonly options: TableViewOptions) {
        const saved = options.config;
        this.config = {
            columns: options.columns.map((column) => column.key),
            widths: { ...(saved?.widths ?? {}) },
            wrap: Boolean(saved?.wrap),
        };
        this.render();
    }

    private render(): void {
        const { container, columns } = this.options;
        const wrap = container.createDiv({ cls: 'lorebase-table-wrap' });
        const bar = wrap.createDiv({ cls: 'lorebase-table-bar' });
        const columnsButton = bar.createEl('button', { cls: 'lorebase-btn lorebase-table-bar-btn', attr: { type: 'button' } });
        setIcon(columnsButton.createSpan({ cls: 'lorebase-table-bar-icon' }), 'columns-3');
        columnsButton.createSpan({ text: t('tableColumns') });
        columnsButton.addEventListener('click', () => this.options.onOpenColumns());

        const wrapLabel = bar.createEl('label', { cls: 'lorebase-table-bar-toggle' });
        const wrapBox = wrapLabel.createEl('input', { attr: { type: 'checkbox' } });
        wrapBox.checked = this.config.wrap;
        wrapLabel.createSpan({ text: t('tableWrap') });
        wrapBox.addEventListener('change', () => {
            this.config.wrap = wrapBox.checked;
            scroller.toggleClass('is-wrap', this.config.wrap);
            this.options.onConfigChange(this.snapshot());
        });
        bar.createSpan({ cls: 'lorebase-table-bar-count', text: `${this.options.items.length} ${this.options.items.length === 1 ? 'title' : 'titles'}` });

        const scroller = wrap.createDiv({ cls: 'lorebase-table-scroll' });
        scroller.toggleClass('is-wrap', this.config.wrap);
        this.tableEl = scroller.createEl('table', { cls: 'lorebase-table' });

        const colgroup = this.tableEl.createEl('colgroup');
        for (const column of columns) {
            const col = colgroup.createEl('col');
            // The name column takes whatever width the other columns leave free.
            if (column.kind !== 'name') col.style.width = `${columnWidth(this.config, column)}px`;
            this.colEls.set(column.key, col);
        }
        this.updateTableWidth();

        const headRow = this.tableEl.createEl('thead').createEl('tr');
        for (const column of columns) {
            const th = headRow.createEl('th', { cls: 'lorebase-table-th' });
            const sortField = sortFieldForColumn(column);
            if (sortField) {
                const isActive = this.options.currentSort.field === sortField;
                const sortBtn = th.createEl('button', {
                    cls: `lorebase-table-th-sort ${isActive ? 'is-active' : ''}`,
                    attr: { type: 'button', 'aria-label': t('tableSortBy').replace('{column}', column.label) },
                });
                sortBtn.createSpan({ cls: 'lorebase-table-th-label', text: column.label, attr: { title: column.label } });
                const arrow = sortBtn.createSpan({ cls: 'lorebase-table-th-arrow' });
                setIcon(arrow, isActive && this.options.currentSort.order === 'desc' ? 'arrow-down' : 'arrow-up');
                if (!isActive) arrow.addClass('is-idle');
                sortBtn.addEventListener('click', () => {
                    const nextOrder: SortOrder = isActive && this.options.currentSort.order === 'asc' ? 'desc' : 'asc';
                    this.options.onSortChange(sortField, nextOrder);
                });
            } else {
                const staticBox = th.createDiv({ cls: 'lorebase-table-th-sort is-static' });
                staticBox.createSpan({ cls: 'lorebase-table-th-label', text: column.label, attr: { title: column.label } });
            }
            const handle = th.createDiv({ cls: 'lorebase-table-resize', attr: { 'aria-hidden': 'true' } });
            this.bindResize(handle, column);
        }

        const body = this.tableEl.createEl('tbody');
        if (this.options.groups) {
            for (const group of this.options.groups) {
                const row = body.createEl('tr', { cls: 'lorebase-table-group' });
                const cell = row.createEl('td', { attr: { colspan: String(columns.length) } });
                const caret = cell.createSpan({ cls: 'lorebase-table-group-caret', attr: { 'aria-hidden': 'true' } });
                cell.createSpan({ cls: 'lorebase-table-group-label', text: group.label });
                if (group.progress) cell.createSpan({ cls: 'lorebase-table-group-meta', text: group.progress.text, attr: { title: group.progress.title } });
                cell.createSpan({ cls: 'lorebase-table-group-count', text: String(group.items.length) });
                const rows: HTMLElement[] = [];
                for (const item of group.items) rows.push(this.renderRow(body, item));
                const apply = (): void => {
                    const collapsed = collapsedGroups.has(group.label);
                    setIcon(caret, collapsed ? 'chevron-right' : 'chevron-down');
                    row.toggleClass('is-collapsed', collapsed);
                    row.setAttribute('aria-expanded', String(!collapsed));
                    for (const entry of rows) entry.toggleClass('is-group-collapsed', collapsed);
                };
                row.addClass('is-toggle');
                row.addEventListener('click', () => {
                    if (collapsedGroups.has(group.label)) collapsedGroups.delete(group.label);
                    else collapsedGroups.add(group.label);
                    apply();
                });
                apply();
            }
        } else {
            for (const item of this.options.items) this.renderRow(body, item);
        }
    }

    private snapshot(): TableViewConfig {
        return { columns: [...this.config.columns], widths: { ...this.config.widths }, wrap: this.config.wrap };
    }

    private updateTableWidth(): void {
        const total = this.options.columns.reduce((sum, column) => sum + columnWidth(this.config, column), 0);
        this.tableEl.style.width = '100%';
        this.tableEl.style.minWidth = `${total}px`;
    }

    private bindResize(handle: HTMLElement, column: TableColumnDef): void {
        handle.addEventListener('click', (event) => event.stopPropagation());
        handle.addEventListener('pointerdown', (event: PointerEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const startX = event.clientX;
            const startWidth = columnWidth(this.config, column);
            handle.addClass('is-active');
            const move = (moveEvent: PointerEvent): void => {
                const next = Math.max(MIN_COLUMN_WIDTH, Math.round(startWidth + moveEvent.clientX - startX));
                this.config.widths[column.key] = next;
                const col = this.colEls.get(column.key);
                if (col && column.kind !== 'name') col.style.width = `${next}px`;
                this.updateTableWidth();
            };
            const stop = (): void => {
                document.removeEventListener('pointermove', move);
                document.removeEventListener('pointerup', stop);
                document.removeEventListener('pointercancel', stop);
                handle.removeClass('is-active');
                this.options.onConfigChange(this.snapshot());
            };
            document.addEventListener('pointermove', move);
            document.addEventListener('pointerup', stop);
            document.addEventListener('pointercancel', stop);
        });
    }

    private renderRow(body: HTMLElement, item: MediaItem): HTMLElement {
        const row = body.createEl('tr', { cls: 'lorebase-table-row', attr: { 'data-lorebase-file-path': item.filePath } });
        if (this.options.isSelected(item)) row.addClass('is-selected');
        row.addEventListener('click', () => this.options.onOpen(item));
        row.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            this.options.onContextMenu(item, event.clientX, event.clientY);
        });
        for (const column of this.options.columns) {
            const cell = row.createEl('td', { cls: `lorebase-table-cell is-${column.kind}` });
            this.renderCell(cell, item, column);
            if (this.options.isJustSaved(item, column)) cell.addClass('lorebase-cell-just-saved');
        }
        return row;
    }

    private renderCell(cell: HTMLElement, item: MediaItem, column: TableColumnDef): void {
        const value = getCellValue(item, column);
        switch (column.kind) {
            case 'name': {
                const wrap = cell.createDiv({ cls: 'lorebase-table-name' });
                if (item.imageUrl) {
                    const img = wrap.createEl('img', { cls: 'lorebase-table-thumb', attr: { src: item.imageUrl, alt: '', loading: 'lazy' } });
                    img.addEventListener('error', () => img.remove());
                }
                wrap.createSpan({ cls: 'lorebase-table-name-text', text: item.displayName });
                return;
            }
            case 'status': {
                const status = String(value ?? '');
                const label = this.options.statusOptions.find((option) => option.status === status)?.label ?? status;
                this.renderStatusPill(cell, status, label, (event) => this.pickStatus(event, item, column));
                return;
            }
            case 'personStatus': {
                const status = typeof value === 'string' ? value : '';
                this.renderStatusPill(cell, status, status ? this.options.companionLabels[status as CompanionStatus] ?? status : '', (event) => this.pickPersonStatus(event, item, column.person ?? '', column));
                return;
            }
            case 'rating':
                this.renderScore(cell, typeof value === 'number' ? value : null, (event) => this.pickRating(event, item, column));
                return;
            case 'personRating':
                this.renderScore(cell, typeof value === 'number' ? value : null, (event) => this.pickPersonRating(event, item, column.person ?? '', column), true);
                return;
            case 'boolean': {
                const checked = value === true;
                const box = cell.createSpan({ cls: `lorebase-table-check${checked ? ' is-checked' : ''}`, text: checked ? '\u2713' : '' });
                if (column.key === 'b:favorite') {
                    box.addClass('is-clickable');
                    // The whole cell is clickable, not just the checkmark glyph (which is empty/zero-width when unchecked).
                    cell.addClass('is-editable');
                    cell.addEventListener('click', (event) => {
                        event.stopPropagation();
                        this.options.onUpdate(item, { favorite: !item.favorite });
                        this.options.onCellSaved(item, column);
                    });
                }
                return;
            }
            case 'list':
                this.renderChips(cell, value, column, item);
                return;
            default:
                this.renderText(cell, value, column, item);
        }
    }

    private renderText(cell: HTMLElement, value: CellValue, column: TableColumnDef, item: MediaItem): void {
        if (Array.isArray(value)) { this.renderChips(cell, value, column, item); return; }
        if (typeof value === 'boolean') { cell.setText(value ? '\u2713' : ''); return; }
        const editable = (column.kind === 'date' || column.kind === 'number' || column.kind === 'text')
            && this.options.isTextEditable(item, column);
        if (value !== null && value !== undefined && value !== '') {
            const text = column.kind === 'date' ? (formatIsoForDisplay(String(value)) || String(value)) : String(value);
            cell.createSpan({ cls: 'lorebase-table-text', text });
        }
        if (!editable) return;
        cell.addClass('is-editable');
        cell.addEventListener('click', (event) => {
            event.stopPropagation();
            this.editTextCell(cell, item, column, value);
        });
    }

    /** Swaps a text/number/date cell for an input, committing on Enter/blur and cancelling on Escape. */
    private editTextCell(cell: HTMLElement, item: MediaItem, column: TableColumnDef, value: CellValue): void {
        if (cell.querySelector('input')) return;
        cell.empty();
        const isDate = column.kind === 'date';
        const initialIso = value === null || value === undefined ? '' : String(value);

        let cancelled = false;
        let datePicker: HierarchicalDatePicker | null = null;
        const cancel = (): void => {
            if (cancelled) return;
            cancelled = true;
            datePicker?.destroy();
            this.renderCell(cell, item, column);
        };

        let input: HTMLInputElement;
        if (isDate) {
            // Same calendar popover used by every other editor, instead of the native date picker.
            const control = cell.createDiv({ cls: 'lorebase-editmode-date-control lorebase-table-date-control' });
            const trigger = control.createEl('button', {
                cls: 'lorebase-editmode-date-control-icon',
                attr: { type: 'button', 'aria-label': t('tableOpenCalendar') },
            });
            setIcon(trigger, 'calendar-days');
            trigger.addEventListener('click', (event) => event.stopPropagation());
            // Keep focus in the input when the icon is pressed: a blur here would tear the picker down before its click runs.
            trigger.addEventListener('mousedown', (event) => event.preventDefault());
            control.addEventListener('click', (event) => event.stopPropagation());
            input = control.createEl('input', { cls: 'lorebase-table-edit-input is-date', attr: { type: 'text' } });

            let currentIso = initialIso;
            datePicker = new HierarchicalDatePicker(
                input,
                trigger,
                () => currentIso,
                (iso) => {
                    currentIso = iso;
                    if (cancelled) return;
                    this.options.onTextChange(item, column, iso === '' ? null : iso);
                    this.options.onCellSaved(item, column);
                }
            );
            datePicker.syncInput(initialIso);
            // Leave the editor when pressing outside the cell and the calendar popover.
            const onOutsidePress = (event: PointerEvent): void => {
                if (!cell.isConnected) { document.removeEventListener('pointerdown', onOutsidePress, true); datePicker?.destroy(); return; }
                const target = event.target as Node | null;
                if (target && (cell.contains(target) || (target as HTMLElement).closest?.('.lorebase-date-picker-popover'))) return;
                document.removeEventListener('pointerdown', onOutsidePress, true);
                cancel();
            };
            window.setTimeout(() => document.addEventListener('pointerdown', onOutsidePress, true), 0);
        } else {
            const inputType = column.kind === 'number' ? 'number' : 'text';
            input = cell.createEl('input', {
                cls: 'lorebase-table-edit-input',
                attr: { type: inputType, value: initialIso },
            });
            let committed = false;
            const commit = (): void => {
                if (cancelled || committed) return;
                committed = true;
                const raw = input.value.trim();
                const next: string | number | null = raw === '' ? null : (column.kind === 'number' ? Number(raw) : raw);
                this.options.onTextChange(item, column, next);
                this.options.onCellSaved(item, column);
            };
            input.addEventListener('blur', commit);
        }

        input.addEventListener('keydown', (event) => {
            event.stopPropagation();
            if (event.key === 'Enter' && !isDate) { event.preventDefault(); input.blur(); }
            else if (event.key === 'Escape') { event.preventDefault(); cancel(); }
        });
        input.addEventListener('click', (event) => event.stopPropagation());
        window.setTimeout(() => input.focus(), 0);
    }

    private renderChips(cell: HTMLElement, value: CellValue, column: TableColumnDef, item: MediaItem): void {
        const values = Array.isArray(value) ? value.map(String) : (value === null || value === '' ? [] : [String(value)]);
        const wrap = cell.createDiv({ cls: 'lorebase-table-chips' });
        for (const entry of values) {
            wrap.createSpan({ cls: `lorebase-table-chip is-c-${this.options.getOptionColor(column, entry)}`, text: entry });
        }
        if (!this.options.isListEditable(item, column)) return;
        cell.addClass('is-editable');
        cell.addEventListener('click', (event) => {
            event.stopPropagation();
            new OptionPicker({
                anchor: cell,
                selected: values,
                options: this.options.getListOptions(column),
                getColor: (entry) => this.options.getOptionColor(column, entry),
                onColor: (entry, color) => this.options.onOptionColor(column, entry, color),
                onChange: (next) => {
                    this.options.onListChange(item, column, next);
                    this.options.onCellSaved(item, column);
                },
                placeholder: t('tableOptionHint'),
                createLabel: t('tableCreateOption'),
                creatable: true,
            }).open();
        });
    }

    private renderStatusPill(cell: HTMLElement, status: string, label: string, onClick: (event: MouseEvent) => void): void {
        cell.createSpan({
            cls: `lorebase-table-pill lorebase-table-clickable${status ? ` is-status-${status}` : ' is-empty'}`,
            text: label || '\u2014',
        });
        // The whole cell is clickable, not just the pill, so you don't have to aim at a short label (or a lone "\u2014").
        cell.addClass('is-editable');
        cell.addEventListener('click', (event) => { event.stopPropagation(); onClick(event); });
    }

    private renderScore(cell: HTMLElement, value: number | null, onClick: (event: MouseEvent) => void, person = false): void {
        const span = cell.createSpan({ cls: `lorebase-table-score lorebase-table-clickable${person ? ' is-person' : ''}`, text: formatStars(value) || '\u2014' });
        if (value === null) span.addClass('is-empty');
        // The whole cell is clickable, not just the score text, so you don't have to aim at a short label (or a lone "\u2014").
        cell.addClass('is-editable');
        cell.addEventListener('click', (event) => { event.stopPropagation(); onClick(event); });
    }

    private pickStatus(event: MouseEvent, item: MediaItem, column: TableColumnDef): void {
        const menu = new Menu();
        for (const option of this.options.statusOptions) {
            menu.addItem((menuItem) => menuItem.setTitle(option.label).setChecked(item.status === option.status)
                .onClick(() => {
                    this.options.onUpdate(item, { status: option.status });
                    this.options.onCellSaved(item, column);
                }));
        }
        menu.showAtMouseEvent(event);
    }

    private ratingSteps(): number[] {
        const steps: number[] = [];
        if (this.options.halfRatings) for (let step = 10; step >= 1; step--) steps.push(step / 2);
        else for (let value = 5; value >= 1; value--) steps.push(value);
        return steps;
    }

    private pickRating(event: MouseEvent, item: MediaItem, column: TableColumnDef): void {
        const menu = new Menu();
        for (const value of this.ratingSteps()) {
            menu.addItem((menuItem) => menuItem.setTitle(`${value} \u2605`).setChecked(item.userRating === value)
                .onClick(() => {
                    this.options.onUpdate(item, { userRating: value });
                    this.options.onCellSaved(item, column);
                }));
        }
        menu.addItem((menuItem) => menuItem.setTitle(t('contextClear')).onClick(() => {
            this.options.onUpdate(item, { userRating: null });
            this.options.onCellSaved(item, column);
        }));
        menu.showAtMouseEvent(event);
    }

    private pickPersonStatus(event: MouseEvent, item: MediaItem, name: string, column: TableColumnDef): void {
        if (!name) return;
        const current = findCompanion(item, name)?.status ?? null;
        const menu = new Menu();
        for (const status of COMPANION_STATUSES) {
            menu.addItem((menuItem) => menuItem.setTitle(this.options.companionLabels[status]).setChecked(current === status)
                .onClick(() => {
                    this.options.onPerson(item, name, { status });
                    this.options.onCellSaved(item, column);
                }));
        }
        menu.addItem((menuItem) => menuItem.setTitle(t('contextClear')).onClick(() => {
            this.options.onPerson(item, name, { status: null });
            this.options.onCellSaved(item, column);
        }));
        menu.showAtMouseEvent(event);
    }

    private pickPersonRating(event: MouseEvent, item: MediaItem, name: string, column: TableColumnDef): void {
        if (!name) return;
        const current = findCompanion(item, name)?.rating ?? null;
        const menu = new Menu();
        for (let step = 10; step >= 1; step--) {
            const value = step / 2;
            menu.addItem((menuItem) => menuItem.setTitle(`${value} \u2605`).setChecked(current === value)
                .onClick(() => {
                    this.options.onPerson(item, name, { rating: value });
                    this.options.onCellSaved(item, column);
                }));
        }
        menu.addItem((menuItem) => menuItem.setTitle(t('contextClear')).onClick(() => {
            this.options.onPerson(item, name, { rating: null });
            this.options.onCellSaved(item, column);
        }));
        menu.showAtMouseEvent(event);
    }
}
