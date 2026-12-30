import { Component, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'

import {
  KanbanComponent,
  KanbanTileDirective,
  type KanbanColumn,
  type KanbanItem,
  type KanbanMove,
} from './kanban.component'

type Item = KanbanItem & { title: string }

@Component({
  imports: [KanbanComponent, KanbanTileDirective],
  template: `
    <app-kanban
      label="Cards"
      [columns]="columns"
      [lanes]="lanes()"
      [selected]="selected()"
      [itemName]="name"
      (move)="moves.push($event)"
      (opened)="opened.push($event)"
    >
      <ng-template kanbanTile let-item>{{ item.title }}</ng-template>
    </app-kanban>
  `,
})
class Host {
  readonly columns: KanbanColumn[] = [
    { key: 'a', label: 'A' },
    { key: 'b', label: 'B' },
  ]
  readonly lanes = signal<Record<string, Item[]>>({
    a: [
      { id: 1, title: 'one' },
      { id: 2, title: 'two' },
      { id: 3, title: 'three' },
    ],
    b: [],
  })
  readonly selected = signal<number | null>(null)
  readonly name = (item: KanbanItem) => ('title' in item ? String(item.title) : '')
  readonly moves: KanbanMove[] = []
  readonly opened: number[] = []
}

const press = (el: Element, key: string, altKey = true) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, altKey, bubbles: true }))

describe('KanbanComponent', () => {
  const setup = async () => {
    const fixture = TestBed.createComponent(Host)
    fixture.detectChanges()
    await fixture.whenStable()
    const root = fixture.nativeElement as HTMLElement
    const tile = (id: number): HTMLElement => {
      const el = root.querySelector<HTMLElement>(`[data-item="${String(id)}"]`)
      if (!el) throw new Error(`no tile ${String(id)}`)
      return el
    }
    return { fixture, host: fixture.componentInstance, tile }
  }

  it('draws each lane with the host’s tile, and an empty column’s text', async () => {
    const { fixture } = await setup()
    const text = (fixture.nativeElement as HTMLElement).textContent
    expect(text).toContain('one')
    expect(text).toContain('Drop a card here')
  })

  it('Alt+arrows ask for moves; Enter and a click open', async () => {
    const { host, tile } = await setup()
    press(tile(1), 'ArrowRight')
    press(tile(2), 'ArrowUp')
    press(tile(2), 'ArrowDown')
    press(tile(1), 'ArrowLeft')
    press(tile(3), 'ArrowDown')
    press(tile(1), 'ArrowRight', false)
    expect(host.moves).toEqual([
      { id: 1, to: 'b', before: null },
      { id: 2, to: 'a', before: 1 },
      { id: 2, to: 'a', before: null },
    ])
    press(tile(3), 'Enter', false)
    tile(2).click()
    expect(host.opened).toEqual([3, 2])
  })

  it('keeps every Alt+arrow from the browser, the ones with nowhere to go too', async () => {
    const { host, tile } = await setup()
    // Alt+← is the browser's Back: a tile in the first column must not leave the page
    const stopped = (id: number, key: string, altKey = true) => {
      const event = new KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true })
      tile(id).dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(stopped(1, 'ArrowLeft')).toBe(true)
    expect(stopped(1, 'ArrowUp')).toBe(true)
    expect(stopped(3, 'ArrowDown')).toBe(true)
    expect(stopped(1, 'ArrowLeft', false)).toBe(false)
    expect(stopped(1, 'a')).toBe(false)
    expect(host.moves).toEqual([])
  })

  it('names each tile, and says a keyboard move in words', async () => {
    const { fixture, tile } = await setup()
    const root = fixture.nativeElement as HTMLElement
    expect(tile(2).getAttribute('aria-label')).toBe('two')
    press(tile(2), 'ArrowRight')
    fixture.detectChanges()
    const said = root.querySelector('[aria-live]')
    expect(said?.textContent).toBe('two: moved to B')
    press(tile(1), 'ArrowDown')
    fixture.detectChanges()
    expect(said?.textContent).toBe('one: now 2 of 3 in its column')
  })

  it('keeps the focus on a tile the keyboard moved, in its new column', async () => {
    const { fixture, host, tile } = await setup()
    document.body.append(fixture.nativeElement as HTMLElement)
    tile(1).focus()
    press(tile(1), 'ArrowRight')
    // the host does the move: the tile is taken out of A and drawn in B
    host.lanes.update((lanes) => ({ a: lanes['a']?.slice(1) ?? [], b: [{ id: 1, title: 'one' }] }))
    fixture.detectChanges()
    await fixture.whenStable()
    expect(document.activeElement).toBe(tile(1))
    expect(tile(1).closest('[data-column]')?.getAttribute('data-column')).toBe('b')
    // the server refused: the tile is drawn back where it was, and the focus goes with it
    host.lanes.update((lanes) => ({ a: [{ id: 1, title: 'one' }, ...(lanes['a'] ?? [])], b: [] }))
    fixture.detectChanges()
    await fixture.whenStable()
    expect(document.activeElement).toBe(tile(1))
    // the person goes to another tile: the moved one is followed no more
    tile(3).focus()
    host.lanes.update((lanes) => ({ a: lanes['a']?.slice(1) ?? [], b: [{ id: 1, title: 'one' }] }))
    fixture.detectChanges()
    await fixture.whenStable()
    expect(document.activeElement).toBe(tile(3))
    ;(fixture.nativeElement as HTMLElement).remove()
  })

  it('draws on to the open tile and the moved one, past the first page', async () => {
    const { fixture, host, tile } = await setup()
    const many = Array.from({ length: 120 }, (_, i) => ({ id: i + 10, title: `card ${String(i)}` }))
    host.lanes.set({ a: [{ id: 1, title: 'one' }], b: many })
    host.selected.set(75)
    fixture.detectChanges()
    await fixture.whenStable()
    const root = fixture.nativeElement as HTMLElement
    const drawn = () => root.querySelectorAll('[data-column="b"] [data-item]').length
    // card 75 is the 66th: the second page is drawn for it
    expect(drawn()).toBe(100)
    host.selected.set(null)
    fixture.detectChanges()
    expect(drawn()).toBe(50)
    // moved by the keyboard to the end of B: drawn there, not under "Show more"
    press(tile(1), 'ArrowRight')
    host.lanes.set({ a: [], b: [...many, { id: 1, title: 'one' }] })
    fixture.detectChanges()
    await fixture.whenStable()
    expect(tile(1).closest('[data-column]')?.getAttribute('data-column')).toBe('b')
  })
})
