import { Notice, Platform, setIcon } from 'obsidian';
import { t } from '../localization';
import { compactGameText } from '../localization/compactGameEditor';
import { bindStarHover, paintStars } from './halfStars';
import { mountEpisodeNotes, type NoteKind } from './episodeNotes';

export interface EditorLayoutOptions {
    /** Use the beta layout (poster rail + header + tabs) */
    beta?: boolean;
    /** Current "my notes" text and a setter, so the notes get their own box instead of a tab */
    getMyNotes?: () => string;
    setMyNotes?: (value: string) => void;
}

/**
 * Rearranges the editor panels into the final layout (identity under the poster,
 * rating first in the centre, source panels on top of the right column, collapsible tags,
 * heart favorite button). Works on any editor; panels that are missing are skipped.
 */
export function arrangeEditorLayout(root: HTMLElement, options: EditorLayoutOptions = {}): void {
    // The updated (compact) editor of upstream has its own layout; only the classic editor is rearranged.
    if (root.classList.contains('lorebase-compact-editor') || root.closest('.lorebase-compact-editor')) return;
    try {
        arrangeClassicEditorLayout(root, options);
    } catch (error) {
        // A layout problem must never stop the editor from opening.
        console.error('Lorebase: editor layout failed', error);
    }
}

function arrangeClassicEditorLayout(root: HTMLElement, options: EditorLayoutOptions): void {
    if (Platform.isMobile) return;
    const left = root.querySelector<HTMLElement>('.lorebase-editmode-column-left');
    const center = root.querySelector<HTMLElement>('.lorebase-editmode-column-center');
    const right = root.querySelector<HTMLElement>('.lorebase-editmode-column-right');
    if (!left || !center || !right) return;

    // Title, year, genres and description go under the poster.
    const poster = left.querySelector<HTMLElement>('.lorebase-editmode-poster-card');
    const titleMeta = center.querySelector<HTMLElement>('.lorebase-editmode-title-meta');
    if (poster && titleMeta) {
        poster.after(titleMeta);
        titleMeta.addClass('is-in-sidebar');
        // The description panel (Description / My notes tabs) stays where the original editor has it.
        // The original "Notes" toggle (opens / closes the description panel) moves onto the poster later.
        const notesToggle = titleMeta.querySelector<HTMLElement>('[data-action="toggle-notes"]');
        if (notesToggle) {
            notesToggle.addClass('lorebase-notes-toggle-parked');
            poster.appendChild(notesToggle);
        }
        titleMeta.querySelector('.lorebase-editmode-title-meta-actions')?.remove();
        // Personal context row above the text, like the updated editor.
        const notesPanel = center.querySelector<HTMLElement>('.lorebase-editmode-notes');
        if (notesPanel) {
            const personal = notesPanel.querySelector<HTMLElement>('.lorebase-notes-personal-context');
            const notesShell = notesPanel.querySelector<HTMLElement>('.lorebase-editmode-notes-shell');
            if (personal && notesShell) notesShell.before(personal);
        }
        let genresBlock: HTMLElement | null = null;
        // One card of "label + value" rows: year, format, director/author, studio, genres.
        const facts = createDiv({ cls: 'lorebase-editmode-panel lorebase-editmode-facts' });
        const metaRow = titleMeta.querySelector<HTMLElement>('.lorebase-editmode-meta-row');
        if (metaRow) facts.appendChild(metaRow);
        // Original title sits right above the description.
        const original = titleMeta.querySelector<HTMLElement>('.lorebase-editmode-original-title');
        if (original) facts.prepend(original);
        const creator = root.querySelector<HTMLInputElement>('[data-field="director"], [data-field="authors"], [data-field="developer"]')?.closest<HTMLElement>('.lorebase-editmode-field');
        if (creator) facts.appendChild(creator);
        const studio = root.querySelector<HTMLInputElement>('[data-field="studios"]')?.closest<HTMLElement>('.lorebase-editmode-field');
        if (studio) facts.appendChild(studio);
        const genres = titleMeta.querySelector<HTMLElement>('.lorebase-editmode-genres-field');
        if (genres) {
            genres.querySelector('.lorebase-editmode-title-meta-actions')?.remove();
            // Genres live in the right column list (grouped there later).
            const wrap = createDiv({ cls: 'lorebase-genres-block' });
            wrap.createEl('h3', { cls: 'lorebase-editmode-panel-title', text: t('genres') });
            wrap.appendChild(genres);
            genresBlock = wrap;
        }
        if (facts.childElementCount > 0) poster.after(facts);
        if (facts.isConnected) facts.after(titleMeta);
        if (genresBlock) right.appendChild(genresBlock);
    }
    mountMyNotes(center, options);
    if (titleMeta) wrapTitle(titleMeta);
    const status = center.querySelector<HTMLElement>('.lorebase-editmode-status-rating');

    // Rating on top, chapters / seasons / episodes right after.
    if (status) center.prepend(status);
    const progress = center.querySelector<HTMLElement>('.lorebase-editmode-anime-parts, .lorebase-editmode-reading-progress');
    if (progress) {
        if (status) status.after(progress);
        else center.prepend(progress);
        // Season status goes above the seasons strip.
        const seasonStatus = progress.querySelector<HTMLElement>('.lorebase-editmode-anime-part-status-field');
        const navigation = progress.querySelector<HTMLElement>('.lorebase-editmode-anime-parts-navigation');
        if (seasonStatus && navigation) navigation.before(seasonStatus);
        // "Mark all watched" joins the add / remove icons.
        const completeAll = progress.querySelector<HTMLButtonElement>('[data-action="complete-all-parts"]');
        const actions = progress.querySelector<HTMLElement>('.lorebase-editmode-anime-part-inline-actions');
        if (completeAll && actions) {
            const label = completeAll.textContent?.replace('\u2713', '').trim() ?? '';
            completeAll.className = 'lorebase-editmode-anime-parts-icon-action';
            completeAll.empty();
            completeAll.setAttribute('aria-label', label);
            completeAll.setAttribute('title', label);
            setIcon(completeAll, 'check-check');
            actions.prepend(completeAll);
        }
        compactPartsHeader(progress);
    }
    // Description / notes right under the status and rating, before the parts.
    const notesAfterStatus = center.querySelector<HTMLElement>('.lorebase-editmode-notes');
    if (notesAfterStatus && status) status.after(notesAfterStatus);

    // Community rating and metadata source on top of the right column.
    const source = right.querySelector<HTMLElement>('.lorebase-source-panel');
    const community = right.querySelector<HTMLElement>('.lorebase-editmode-community-rating');
    if (source) right.prepend(source);
    if (community) right.prepend(community);

    collapseTags(right);
    groupRightColumn(right);
    heartifyFavorite(root);
    moveTitleUnderPoster(root);
    moveDatesUnderPoster(root);
    bindRatingPreview(root);
    try { applyCoverStyle(root, left); } catch (error) { console.error('Lorebase: cover layout failed', error); }
    if (options.beta) {
        applyBetaLayout(root, left, center, right);
    }
}

const QUICK_ICONS: Record<string, string> = { favorite: 'heart', release: 'calendar-clock', wishlist: 'bookmark', adult: '' };

/**
 * Left sidebar in the style of the updated editor: title, year and runtime over the poster,
 * the type as a badge in the corner and the quick settings as a row of icon buttons.
 */
function applyCoverStyle(root: HTMLElement, left: HTMLElement): void {
    const card = left.querySelector<HTMLElement>('.lorebase-editmode-poster-card');
    const frame = card?.querySelector<HTMLElement>('.lorebase-editmode-poster-frame');
    if (!card || !frame) return;
    root.addClass('lorebase-cover-editor');

    const identity = createDiv({ cls: 'lorebase-game-cover-identity' });
    const titleRow = root.querySelector<HTMLElement>('.lorebase-editmode-title-row');
    if (titleRow) {
        titleRow.removeClass('is-under-poster');
        titleRow.addClass('lorebase-game-cover-title-row');
        titleRow.querySelector<HTMLElement>('input')?.addClass('lorebase-game-cover-title');
        const pencil = titleRow.createEl('button', { cls: 'lorebase-game-cover-pencil', attr: { type: 'button', 'aria-label': compactGameText('editCoverTitle'), title: compactGameText('editCoverTitle') } });
        setIcon(pencil, 'pencil');
        pencil.addEventListener('click', () => (titleRow.querySelector<HTMLElement>('textarea') ?? titleRow.querySelector<HTMLElement>('input'))?.focus());
        identity.appendChild(titleRow);
    }
    const yearInput = root.querySelector<HTMLInputElement>('.lorebase-editmode-facts [data-field="year"]');
    if (yearInput) {
        const field = yearInput.closest<HTMLElement>('.lorebase-editmode-field');
        yearInput.addClass('lorebase-game-cover-year');
        identity.appendChild(yearInput);
        field?.remove();
    }
    const runtime = root.querySelector<HTMLElement>('.lorebase-movie-duration-meta');
    if (runtime) identity.appendChild(runtime);
    const parked = root.querySelector<HTMLButtonElement>('.lorebase-notes-toggle-parked');
    if (parked) {
        parked.removeClass('lorebase-notes-toggle-parked');
        parked.className = 'lorebase-game-cover-notes';
        parked.setAttribute('title', compactGameText('descriptionNotes'));
        // The original swaps this icon for a chevron on every toggle; the poster badge keeps a fixed notebook icon.
        parked.querySelector('[data-role="notes-toggle-icon"]')?.remove();
        const label = parked.querySelector<HTMLElement>('span');
        if (label) label.setText(compactGameText('notesShort'));
        setIcon(parked.createSpan({ attr: { 'aria-hidden': 'true' } }), 'notebook-pen');
        const badgeIcon = parked.lastElementChild;
        if (badgeIcon) parked.prepend(badgeIcon);
        identity.appendChild(parked);
    }
    frame.after(identity);
    const sidebarMeta = left.querySelector<HTMLElement>('.lorebase-editmode-title-meta');
    if (sidebarMeta && Array.from(sidebarMeta.children).every((child) => !child.textContent?.trim() && !child.querySelector('input, textarea, button'))) {
        sidebarMeta.setCssStyles({ display: 'none' });
    }

    // The type dropdown becomes a badge in the poster corner.
    const typeControl = left.querySelector<HTMLElement>('.lorebase-classification-panel [data-field="work-type"]');
    const typePanel = typeControl?.closest<HTMLElement>('.lorebase-classification-panel');
    if (typeControl && typePanel && !typePanel.classList.contains('lorebase-game-cover-type')) {
        typePanel.querySelector('.lorebase-editmode-field-label')?.remove();
        typePanel.className = 'lorebase-classification-panel lorebase-game-cover-type';
        typeControl.querySelector('button')?.addClass('lorebase-card-work-type');
        typeControl.style.setProperty('--lorebase-type-color', 'var(--interactive-accent)');
        card.appendChild(typePanel);
    }

    // Country of origin (anime) becomes a second badge on the poster, next to the type.
    const countryControl = left.querySelector<HTMLElement>('.lorebase-classification-panel [data-field="country"]');
    const countryPanel = countryControl?.closest<HTMLElement>('.lorebase-classification-panel');
    if (countryControl && countryPanel && !countryPanel.classList.contains('lorebase-game-cover-type')) {
        countryPanel.querySelector('.lorebase-editmode-field-label')?.remove();
        countryPanel.className = 'lorebase-classification-panel lorebase-game-cover-type lorebase-anime-cover-country';
        countryControl.querySelector('button')?.addClass('lorebase-card-work-type');
        card.appendChild(countryPanel);
    }

    // Quick settings: icon buttons that forward to the original switches (which stay hidden as the source of truth).
    root.querySelectorAll('.lorebase-editmode-heart-btn').forEach((heart) => heart.remove());
    const quick = left.querySelector<HTMLElement>('.lorebase-editmode-quick-settings');
    const list = quick?.querySelector<HTMLElement>('.lorebase-editmode-toggle-list');
    if (!quick || !list || list.dataset.coverStyled) return;
    list.dataset.coverStyled = 'true';
    const rows = Array.from(list.querySelectorAll<HTMLElement>('.lorebase-editmode-switch-row'));
    const actions = createDiv({ cls: 'lorebase-game-quick-actions' });
    actions.style.setProperty('--quick-columns', String(Math.max(1, rows.length)));
    for (const row of rows) {
        const original = row.querySelector<HTMLButtonElement>('[data-toggle]') ?? row.querySelector<HTMLButtonElement>('button.lorebase-editmode-switch');
        if (!original) continue;
        const key = original.dataset.toggle ?? 'adult';
        const label = row.querySelector('.lorebase-editmode-switch-label')?.textContent?.trim() ?? key;
        const button = actions.createEl('button', {
            cls: 'lorebase-editmode-icon-btn',
            attr: { type: 'button', 'data-toggle-proxy': key, 'aria-label': label, title: label },
        });
        const icon = QUICK_ICONS[key] ?? 'toggle-left';
        if (icon) setIcon(button.createSpan({ attr: { 'aria-hidden': 'true' } }), icon);
        else button.createSpan({ text: '18+', attr: { 'aria-hidden': 'true' } });
        const sync = (): void => {
            const active = original.classList.contains('is-active') || original.getAttribute('aria-pressed') === 'true';
            button.toggleClass('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        };
        button.addEventListener('click', () => { original.click(); sync(); });
        new MutationObserver(sync).observe(original, { attributes: true, attributeFilter: ['class', 'aria-pressed'] });
        sync();
        row.addClass('is-hidden');
    }
    list.after(actions);
    list.addClass('is-hidden');
    // Right under the poster (then priority), like the updated editor.
    card.after(quick);
    const priority = left.querySelector<HTMLElement>('.lorebase-priority-control')?.closest<HTMLElement>('.lorebase-editmode-panel') ?? left.querySelector<HTMLElement>('.lorebase-priority-control');
    if (priority) quick.after(priority);
}

function collapseTags(right: HTMLElement): void {
    const tags = right.querySelector<HTMLElement>('.lorebase-editmode-tags');
    if (!tags || tags.tagName === 'DETAILS') return;
    const title = tags.querySelector('.lorebase-editmode-panel-title')?.textContent ?? '';
    const details = document.createElement('details');
    details.className = `${tags.className} lorebase-editmode-panel-glass lorebase-editmode-advanced`;
    for (const attr of Array.from(tags.attributes)) {
        if (attr.name.startsWith('data-')) details.setAttribute(attr.name, attr.value);
    }
    const summary = details.createEl('summary', { cls: 'lorebase-editmode-panel-title-row lorebase-editmode-collapsible-summary' });
    summary.createEl('h3', { cls: 'lorebase-editmode-panel-title', text: title });
    summary.createSpan({ cls: 'lorebase-editmode-collapsible-caret', text: 'v', attr: { 'aria-hidden': 'true' } });
    for (const child of Array.from(tags.children)) {
        if (child.classList.contains('lorebase-editmode-panel-title-row')) continue;
        details.appendChild(child);
    }
    tags.replaceWith(details);
}

function heartifyFavorite(root: HTMLElement): void {
    const original = root.querySelector<HTMLButtonElement>('[data-toggle="favorite"]');
    if (!original) return;
    const row = original.closest<HTMLElement>('.lorebase-editmode-switch-row');
    const panel = original.closest<HTMLElement>('.lorebase-editmode-quick-settings');
    const posterCard = root.querySelector<HTMLElement>('.lorebase-editmode-poster-card');
    if (!posterCard) return;

    // The original switch stays in the DOM (hidden) as the source of truth; the heart mirrors and forwards clicks.
    const heart = createEl('button', {
        cls: 'lorebase-editmode-heart-btn is-under-poster',
        attr: { type: 'button', 'aria-label': original.getAttribute('aria-label') ?? '', title: original.getAttribute('aria-label') ?? '' },
    });
    setIcon(heart, 'heart');
    const sync = (): void => {
        const active = original.classList.contains('is-active') || original.getAttribute('aria-pressed') === 'true';
        heart.toggleClass('is-active', active);
        heart.setAttribute('aria-pressed', String(active));
    };
    heart.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        original.click();
        sync();
    });
    new MutationObserver(sync).observe(original, { attributes: true, attributeFilter: ['class', 'aria-pressed'] });
    sync();
    // Back on the poster itself, in the top-right corner.
    heart.removeClass('is-under-poster');
    heart.addClass('is-overlay');
    (posterCard.querySelector<HTMLElement>('.lorebase-editmode-poster-frame') ?? posterCard).appendChild(heart);

    row?.addClass('is-hidden');
    if (panel && !panel.querySelector('.lorebase-editmode-switch-row:not(.is-hidden)')) panel.addClass('is-hidden');
}

/**
 * Beta layout: poster rail on the left; on the right the identity header followed by tabs
 * (Tracking / Advanced / Related) holding the same panels, so nothing is lost or re-bound.
 */
function applyBetaLayout(root: HTMLElement, left: HTMLElement, center: HTMLElement, right: HTMLElement): void {
    const grid = root.querySelector<HTMLElement>('.lorebase-editmode-grid');
    if (!grid) return;
    grid.addClass('is-beta');
    root.querySelector('.lorebase-editmode-breadcrumb')?.appendText(' · beta');

    const titleMeta = left.querySelector<HTMLElement>('.lorebase-editmode-title-meta');
    if (titleMeta) {
        titleMeta.removeClass('is-in-sidebar');
        center.prepend(titleMeta);
    }

    const pick = (container: HTMLElement, selectors: string[]): HTMLElement[] =>
        selectors.map((selector) => container.querySelector<HTMLElement>(selector)).filter((el): el is HTMLElement => !!el);
    const find = (selectors: string[]): HTMLElement[] =>
        selectors.flatMap((selector) => {
            const el = root.querySelector<HTMLElement>(selector);
            return el ? [el] : [];
        });

    const panes: Array<{ label: string; panels: HTMLElement[] }> = [
        {
            label: t('editTracking'),
            panels: find(['.lorebase-editmode-anime-parts', '.lorebase-editmode-reading-progress', '.lorebase-editmode-progress', '.lorebase-editmode-status-rating']),
        },
        {
            label: t('editAdvanced'),
            panels: find(['.lorebase-editmode-advanced:not(.lorebase-editmode-tags)', '.lorebase-editmode-tags', '.lorebase-editmode-companions', '.lorebase-editmode-my-notes']),
        },
        {
            label: t('editRelatedMedia'),
            panels: find(['.lorebase-editmode-related', '.lorebase-editmode-community-rating', '.lorebase-source-panel', '.lorebase-editmode-timestamps']),
        },
    ];
    void pick;

    const tabBar = createDiv({ cls: 'lorebase-beta-tabs', attr: { role: 'tablist' } });
    const stack = createDiv({ cls: 'lorebase-beta-panes' });
    const buttons: HTMLButtonElement[] = [];
    const paneEls: HTMLElement[] = [];
    panes.forEach((pane, index) => {
        const button = tabBar.createEl('button', { cls: 'lorebase-beta-tab', text: pane.label, attr: { type: 'button', role: 'tab' } });
        const el = stack.createDiv({ cls: 'lorebase-beta-pane' });
        for (const panel of pane.panels) el.appendChild(panel);
        buttons.push(button);
        paneEls.push(el);
        button.addEventListener('click', () => select(index));
    });
    const select = (active: number): void => {
        buttons.forEach((button, i) => {
            button.toggleClass('is-active', i === active);
            button.setAttribute('aria-selected', String(i === active));
        });
        paneEls.forEach((el, i) => el.toggleClass('is-active', i === active));
    };
    select(0);
    center.appendChild(tabBar);
    center.appendChild(stack);
    right.addClass('is-empty-rail');
}

/** "My notes" as its own panel in the centre column, instead of a tab on the description. */
function mountMyNotes(center: HTMLElement, options: EditorLayoutOptions): void {
    if (center.querySelector('.lorebase-editmode-notes')) {
        // The original notes panel already has the "My notes" tab: no separate box.
        if (!mergeRelatedIntoSimilar(center)) collapseRelated(center);
        return;
    }
    if (!options.setMyNotes || center.querySelector('.lorebase-editmode-my-notes')) return;
    const panel = createDiv({ cls: 'lorebase-editmode-panel lorebase-editmode-panel-glass lorebase-editmode-my-notes is-collapsed' });
    const root = center.closest<HTMLElement>('.lorebase-editmode-view') ?? center;
    const kind: NoteKind = root.querySelector('.lorebase-editmode-reading-progress')
        ? 'chapters'
        : root.querySelector('.lorebase-editmode-anime-parts') ? 'episodes' : 'none';
    let current = options.getMyNotes?.() ?? '';
    const handle = mountEpisodeNotes(panel, {
        kind,
        getValue: () => current,
        setValue: (value) => { current = value; options.setMyNotes?.(value); },
    });
    // The modals fill this hidden field once the section has been read from the file; it forwards the text to the list.
    const bridge = panel.createEl('textarea', { cls: 'lorebase-hidden-bridge', attr: { 'data-field': 'my-notes', 'aria-hidden': 'true', tabindex: '-1' } });
    const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    if (descriptor?.get && descriptor.set) {
        const { get, set } = descriptor;
        Object.defineProperty(bridge, 'value', {
            configurable: true,
            get() { return get.call(bridge) as string; },
            set(next: string) { set.call(bridge, next); current = next; handle.load(next); },
        });
    }
    // Notes go right above Related media.
    const related = center.querySelector('.lorebase-editmode-related');
    if (related) related.before(panel);
    else center.appendChild(panel);
    if (!mergeRelatedIntoSimilar(center)) collapseRelated(center);
}

/**
 * "Related" (links to titles of your library) lives inside "Similar titles", above the online suggestions:
 * one panel for everything that is alike. Falls back to the standalone panel when similar titles are off.
 */
function mergeRelatedIntoSimilar(center: HTMLElement): boolean {
    const related = center.querySelector<HTMLElement>('.lorebase-editmode-related');
    const similar = center.querySelector<HTMLElement>('details.lorebase-recommendations');
    if (!related || !similar) return false;
    related.addClass('is-merged');
    const place = (): void => {
        if (similar.hidden) {
            related.removeClass('is-merged');
            if (related.parentElement !== similar.parentElement || related.previousElementSibling !== similar) similar.after(related);
            collapseRelated(center);
        } else {
            related.addClass('is-merged');
            related.removeClass('is-collapsible', 'is-collapsed');
            const summary = similar.querySelector(':scope > summary');
            if (related.parentElement !== similar) summary?.after(related);
        }
    };
    new MutationObserver(place).observe(similar, { attributes: true, attributeFilter: ['hidden'] });
    place();
    return true;
}

/** Related media becomes a collapsible panel, closed whenever the editor opens. */
function collapseRelated(center: HTMLElement): void {
    const related = center.querySelector<HTMLElement>('.lorebase-editmode-related');
    const titleRow = related?.querySelector<HTMLElement>('.lorebase-editmode-panel-title-row');
    if (!related || !titleRow || related.hasClass('is-collapsible')) return;
    related.addClass('is-collapsible', 'is-collapsed');
    const heading = titleRow.querySelector<HTMLElement>('.lorebase-editmode-panel-title');
    const caret = createSpan({ cls: 'lorebase-editmode-collapsible-caret lorebase-related-caret', attr: { 'aria-hidden': 'true' } });
    setIcon(caret, 'chevron-down');
    heading?.after(caret);
    titleRow.addClass('lorebase-related-head');
    titleRow.setAttribute('role', 'button');
    titleRow.setAttribute('tabindex', '0');
    titleRow.setAttribute('aria-expanded', 'false');
    const toggle = (): void => {
        const collapsed = related.hasClass('is-collapsed');
        related.toggleClass('is-collapsed', !collapsed);
        titleRow.setAttribute('aria-expanded', String(collapsed));
    };
    titleRow.addEventListener('click', (event) => {
        if ((event.target as HTMLElement).closest('button')) return;
        toggle();
    });
    titleRow.addEventListener('keydown', (event) => {
        if (event.target !== titleRow || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        toggle();
    });
}

/**
 * Swaps the single-line title box for an auto-growing one so long titles wrap instead of being cut.
 * The original input stays in the DOM (hidden) as the source of truth: its value setter mirrors to
 * the visible area, and typing in the area is forwarded as a normal `input` event.
 */
function wrapTitle(titleMeta: HTMLElement): void {
    const input = titleMeta.querySelector<HTMLInputElement>('.lorebase-editmode-title-input');
    if (!input || input.dataset.wrapped === 'true') return;
    input.dataset.wrapped = 'true';
    const area = createEl('textarea', { cls: 'lorebase-editmode-title-input lorebase-editmode-title-area', attr: { rows: '1', 'aria-label': input.getAttribute('aria-label') ?? '' } });
    const resize = (): void => {
        area.setCssStyles({ height: 'auto' });
        area.setCssStyles({ height: `${area.scrollHeight}px` });
    };
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (descriptor?.get && descriptor.set) {
        const { get, set } = descriptor;
        Object.defineProperty(input, 'value', {
            configurable: true,
            get() { return get.call(input) as string; },
            set(next: string) { set.call(input, next); area.value = next; window.requestAnimationFrame(resize); },
        });
    }
    area.value = input.value;
    area.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
    area.addEventListener('input', () => {
        const flat = area.value.replace(/\n/g, ' ');
        if (flat !== area.value) area.value = flat;
        input.value = flat;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        resize();
    });
    input.after(area);
    input.addClass('is-hidden');
    window.requestAnimationFrame(resize);
    window.setTimeout(resize, 150);
}

/** Start / finish dates live under the poster, where there is room, instead of a mostly empty column. */
function moveDatesUnderPoster(root: HTMLElement): void {
    const facts = root.querySelector<HTMLElement>('.lorebase-editmode-facts');
    const card = root.querySelector<HTMLElement>('.lorebase-editmode-poster-card');
    const dates = root.querySelector<HTMLElement>('.lorebase-editmode-status-rating .lorebase-editmode-play-dates');
    if (!dates) return;
    // Start / finish dates are rows of the facts card (year, director, ...).
    const disclosure = dates.closest<HTMLElement>('details.lorebase-tracking-dates');
    (facts ?? card)?.appendChild(dates);
    // The "Dates" toggle next to "Detailed rating" has nothing left to open once the dates live in the sidebar.
    disclosure?.remove();
    root.querySelectorAll('[data-action="toggle-tracking-dates"]').forEach((button) => button.remove());
}

/** Hovering the personal rating stars previews the value (and half stars) before clicking. */
function bindRatingPreview(root: HTMLElement): void {
    const stars = root.querySelector<HTMLElement>('.lorebase-editmode-status-rating [data-role="stars"]');
    const valueEl = root.querySelector<HTMLElement>('.lorebase-editmode-status-rating [data-role="rating-value"]');
    if (!stars || !valueEl) return;
    let snapshot: { classes: string[]; text: string } | null = null;
    const take = (): void => {
        snapshot = {
            classes: Array.from(stars.querySelectorAll<HTMLElement>('.lorebase-editmode-star')).map((star) => star.className),
            text: valueEl.textContent ?? '',
        };
    };
    const restore = (): void => {
        if (!snapshot) return;
        stars.querySelectorAll<HTMLElement>('.lorebase-editmode-star').forEach((star, index) => {
            star.className = snapshot?.classes[index] ?? star.className;
        });
        valueEl.setText(snapshot.text);
        snapshot = null;
    };
    bindStarHover(stars, (value) => {
        if (!snapshot) take();
        paintStars(stars, value);
        valueEl.setText(`${value.toFixed(1)} / 5.0`);
    }, restore);
    // A click changes the real value: forget the old snapshot so leaving the row does not undo it.
    stars.addEventListener('click', () => { snapshot = null; });
}

/** The title sits centred right below the poster, in the poster's own card. */
function moveTitleUnderPoster(root: HTMLElement): void {
    const frame = root.querySelector<HTMLElement>('.lorebase-editmode-poster-card .lorebase-editmode-poster-frame');
    const titleRow = root.querySelector<HTMLElement>('.lorebase-editmode-title-meta .lorebase-editmode-title-row');
    if (frame && titleRow) {
        titleRow.addClass('is-under-poster');
        frame.after(titleRow);
    }
}

/** Total + actions live in the parts header; the "Total / Active part" strip is hidden. */
function compactPartsHeader(progress: HTMLElement): void {
    const titleRow = progress.querySelector<HTMLElement>('.lorebase-editmode-panel-title-row');
    if (!titleRow) return;
    const heading = titleRow.querySelector<HTMLElement>('.lorebase-editmode-panel-title');
    const total = progress.querySelector<HTMLElement>('[data-role="progress-total"]');
    if (heading && total) {
        total.addClass('lorebase-parts-total');
        heading.after(total);
    }
    const tools = titleRow.createDiv({ cls: 'lorebase-parts-title-actions' });
    const refresh = titleRow.querySelector<HTMLElement>('[data-action="refresh-parts"]');
    if (refresh) tools.appendChild(refresh);
    for (const action of ['complete-all-parts', 'add-part', 'remove-part']) {
        const button = progress.querySelector<HTMLElement>(`[data-action="${action}"]`);
        if (button) tools.appendChild(button);
    }
    progress.querySelector('.lorebase-editmode-anime-part-inline-actions')?.addClass('is-empty');
    confirmPartRemoval(progress);
    addPartChip(progress);
    totalInLabel(progress);
}

/** Removing a season needs a second press (the first one arms the button). */
function confirmPartRemoval(progress: HTMLElement): void {
    const remove = progress.querySelector<HTMLButtonElement>('[data-action="remove-part"]');
    if (!remove) return;
    let armed = false;
    remove.addEventListener('click', (event) => {
        if (armed) {
            armed = false;
            remove.removeClass('is-armed');
            return;
        }
        event.stopImmediatePropagation();
        armed = true;
        remove.addClass('is-armed');
        new Notice(t('epNoteDeleteConfirm'), 1800);
        window.setTimeout(() => { armed = false; remove.removeClass('is-armed'); }, 2500);
    }, true);
}

/** The "+" that adds a season sits right after the last season chip. */
function addPartChip(progress: HTMLElement): void {
    const strip = progress.querySelector<HTMLElement>('[data-role="part-strip"]');
    const add = progress.querySelector<HTMLButtonElement>('[data-action="add-part"]');
    if (!strip || !add) return;
    add.addClass('lorebase-part-add-chip');
    const place = (): void => {
        if (strip.lastElementChild !== add) strip.appendChild(add);
    };
    new MutationObserver(place).observe(strip, { childList: true });
    place();
}

/** "Episodes (55)": the gray number is the whole series' total (sum of every part), while the stepper edits this part. */
function totalInLabel(progress: HTMLElement): void {
    const field = progress.querySelector<HTMLElement>('.lorebase-editmode-anime-episodes-field');
    const label = field?.querySelector<HTMLElement>('.lorebase-editmode-field-label');
    const overall = progress.querySelector<HTMLElement>('[data-role="progress-total"]');
    if (!field || !label || !overall) return;
    const hint = label.createSpan({ cls: 'lorebase-ep-total-paren' });
    const paint = (): void => {
        const match = /\/\s*(\d+)/.exec(overall.textContent ?? '');
        hint.setText(match ? ` (${match[1]})` : '');
    };
    new MutationObserver(paint).observe(overall, { childList: true, characterData: true, subtree: true });
    paint();
}

/** Right column: one card for community + source, one flat list for the collapsible / secondary blocks. */
function groupRightColumn(right: HTMLElement): void {
    if (right.querySelector('.lorebase-right-card')) return;
    const make = (selectors: string[], cls: string): HTMLElement | null => {
        const items = selectors.flatMap((selector) => {
            const el = right.querySelector<HTMLElement>(selector);
            return el ? [el] : [];
        });
        if (items.length === 0) return null;
        const card = createDiv({ cls: `lorebase-editmode-panel lorebase-right-card ${cls}` });
        for (const item of items) {
            item.addClass('is-flat');
            card.appendChild(item);
        }
        return card;
    };
    const top = make(['.lorebase-editmode-community-rating', '.lorebase-companion-people-block', '.lorebase-source-panel'], 'is-source');
    const list = make([
        '.lorebase-genres-block',
        '.lorebase-editmode-advanced:not(.lorebase-editmode-tags)',
        '.lorebase-editmode-tags',
        '.lorebase-editmode-companions',
        '.lorebase-editmode-timestamps',
    ], 'is-list');
    if (list) right.prepend(list);
    if (top) right.prepend(top);
}

