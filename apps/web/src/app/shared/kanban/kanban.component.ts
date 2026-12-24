import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  contentChild,
  Directive,
  ElementRef,
  inject,
  input,
  output,
  signal,
  TemplateRef,
} from '@angular/core'
import { NgTemplateOutlet } from '@angular/common'
import { BAHT_UI } from '@20baht/angular'

import { I18n } from '../../core/i18n/i18n.service'

/** Tiles a column draws before "Show N more": a column of 1,000 cards stays a page, not 88,000px. */
const PAGE = 50

/** One column of the board; `accent` colours its top edge (a CSS colour, a token). */
export type KanbanColumn = { key: string; label: string; accent?: string }

/** An item on the board: anything with an id. */
export type KanbanItem = { id: number }

/** A move asked for by drag or keyboard: put `id` in `to`, before `before` (null: at the end). */
export type KanbanMove = { id: number; to: string; before: number | null }

/** `<ng-template kanbanTile let-item>`: how one item is drawn inside its tile. */
@Directive({ selector: 'ng-template[kanbanTile]' })
export class KanbanTileDirective {
  readonly template = inject<TemplateRef<{ $implicit: unknown }>>(TemplateRef)
}

/** `<ng-template kanbanFooter let-column>`: what sits under a column's tiles (a quick add). */
@Directive({ selector: 'ng-template[kanbanFooter]' })
export class KanbanFooterDirective {
  readonly template = inject<TemplateRef<{ $implicit: KanbanColumn }>>(TemplateRef)
}

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']

/** A move the keyboard asked for, and what to say of it. */
type Asked = { move: KanbanMove; said: string }

/**
 * A board of columns: drag a tile to another column or before another tile, or move the focused
 * tile with the keyboard (Alt+←/→ to the column beside, Alt+↑/↓ within its column). Enter or a
 * click opens it. The host owns the items and says where they are (`lanes`); this only asks for
 * moves.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'following = null', '(focusin)': 'focused($event)' },
  imports: [BAHT_UI, NgTemplateOutlet],
  selector: 'app-kanban',
  styleUrl: './kanban.component.css',
  templateUrl: './kanban.component.html',
})
export class KanbanComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef)
  protected readonly t = inject(I18n).t

  readonly columns = input.required<readonly KanbanColumn[]>()
  /** The items of each column, in order. */
  readonly lanes = input.required<Record<string, readonly KanbanItem[]>>()
  readonly selected = input<number | null>(null)
  /** The board's name for assistive tech; the catalog's `kanban.label` when unset. */
  readonly label = input<string>()
  /** What an empty column says; the catalog's `kanban.empty` when unset. */
  readonly emptyText = input<string>()
  /** A tile's name for assistive tech and for what is said after a move; `#id` when unset. */
  readonly itemName = input<(item: KanbanItem) => string>()

  readonly move = output<KanbanMove>()
  readonly opened = output<number>()

  protected readonly tile = contentChild(KanbanTileDirective)
  protected readonly footer = contentChild(KanbanFooterDirective)
  private dragged: number | null = null
  /** How many tiles each column shows; a column not listed shows `PAGE`. */
  private readonly shown = signal<Record<string, number>>({})
  protected readonly Math = Math
  protected readonly limit = (column: string) => this.shown()[column] ?? PAGE
  protected showMore(column: string): void {
    this.shown.update((s) => ({ ...s, [column]: this.limit(column) + PAGE }))
  }
  /** The tile the keyboard moved last: it stays drawn wherever it landed. */
  private readonly moved = signal<number | null>(null)
  /**
   * How many of a column's tiles are drawn: its pages, and on to the tile that is open and the
   * one the keyboard just moved, so neither is ever under "Show more" with the focus lost on it.
   */
  protected drawn(column: string, lane: readonly KanbanItem[]): number {
    const kept = [this.selected(), this.moved()].map((id) => lane.findIndex((i) => i.id === id))
    return Math.max(this.limit(column), Math.ceil((Math.max(...kept) + 1) / PAGE) * PAGE)
  }
  protected readonly name = (item: KanbanItem) =>
    this.itemName()?.(item) ?? this.t('kanban.item', { id: item.id })
  /** The last keyboard move in words, for a screen reader: the tile's new place is not seen. */
  protected readonly said = signal('')
  /**
   * The tile the keyboard moved, until the focus goes somewhere else: a move takes the tile out
   * of one column and draws it in another (and back, when the server refuses), and each time the
   * focus would be left on nothing.
   */
  protected following: number | null = null

  constructor() {
    afterRenderEffect(() => {
      // each redraw of the lanes, and of how many tiles a column draws
      this.lanes()
      this.moved()
      const id = this.following
      if (id === null) return
      const active = document.activeElement
      const tile = this.host.nativeElement.querySelector<HTMLElement>(`[data-item="${String(id)}"]`)
      if (active === tile) return
      // the person went elsewhere: the tile is theirs to come back to
      if (active !== null && active !== document.body) this.following = null
      else tile?.focus()
    })
  }

  /** Focus landed in the board: on another tile or control, the moved tile is followed no more. */
  protected focused(event: FocusEvent): void {
    const tile = event.target instanceof Element ? event.target.closest('[data-item]') : null
    if (tile?.getAttribute('data-item') !== String(this.following)) this.following = null
  }

  /** The tile being dragged and the column under it, so both can show it while the drag lasts. */
  protected readonly dragging = signal<number | null>(null)
  protected readonly over = signal<string | null>(null)

  protected dragStart(event: DragEvent, id: number): void {
    this.dragged = id
    this.dragging.set(id)
    event.dataTransfer?.setData('text/plain', String(id))
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  }

  protected drop(event: DragEvent, to: string, before: number | null): void {
    event.preventDefault()
    event.stopPropagation()
    const id = this.dragged ?? Number(event.dataTransfer?.getData('text/plain'))
    this.dragEnd()
    if (!Number.isInteger(id) || id <= 0 || id === before) return
    this.move.emit({ id, to, before })
  }

  protected dragOver(event: DragEvent, column: string): void {
    event.preventDefault()
    this.over.set(column)
  }

  protected dragEnd(): void {
    this.dragged = null
    this.dragging.set(null)
    this.over.set(null)
  }

  /** Alt+arrows move the focused tile; focus follows it as the host redraws. */
  protected key(event: KeyboardEvent, column: string, id: number): void {
    if (event.key === 'Enter') {
      this.opened.emit(id)
      return
    }
    if (!event.altKey || !ARROWS.includes(event.key)) return
    // every one of them, the ones with nowhere to go too: Alt+← is the browser's Back, and a
    // tile in the first column must not leave the page
    event.preventDefault()
    const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp'
    const next =
      event.key === 'ArrowLeft' || event.key === 'ArrowRight'
        ? this.across(column, id, back ? -1 : 1)
        : this.along(column, id, back ? -1 : 1)
    if (!next) return
    this.following = id
    this.moved.set(id)
    this.said.set(next.said)
    this.move.emit(next.move)
  }

  /** To the end of the column beside; null at the board's edge. */
  private across(column: string, id: number, step: -1 | 1): Asked | null {
    const columns = this.columns()
    const from = columns.findIndex((c) => c.key === column)
    const to = from < 0 ? undefined : columns[from + step]
    const item = this.lanes()[column]?.find((i) => i.id === id)
    if (!to || !item) return null
    return {
      move: { id, to: to.key, before: null },
      said: this.t('kanban.movedTo', { item: this.name(item), column: to.label }),
    }
  }

  /** One place up or down its own column; null at the column's end. */
  private along(column: string, id: number, step: -1 | 1): Asked | null {
    const lane = this.lanes()[column] ?? []
    const at = lane.findIndex((i) => i.id === id)
    const item = lane[at]
    const place = at + step
    if (!item || place < 0 || place >= lane.length) return null
    // before the tile that ends up under it: the one above, or the one after the next
    const before = lane[step < 0 ? place : place + 1]?.id ?? null
    return {
      move: { id, to: column, before },
      said: this.t('kanban.movedWithin', {
        item: this.name(item),
        place: place + 1,
        count: lane.length,
      }),
    }
  }
}
