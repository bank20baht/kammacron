/** The kanban's defaults, when its host gives none. */
export const kanban = {
  label: 'Board',
  empty: 'Drop a card here',
  more: 'Show {count} more',
  item: '#{id}',
  movedTo: '{item}: moved to {column}',
  movedWithin: '{item}: now {place} of {count} in its column',
} as const
