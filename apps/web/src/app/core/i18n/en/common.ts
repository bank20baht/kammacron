/** Words many pages share. A page's own words live in its own file. */
export const common = {
  save: 'Save',
  saveChanges: 'Save changes',
  cancel: 'Cancel',
  discard: 'Discard',
  copy: 'Copy',
  none: '—',
  loading: 'Loading…',
  retry: 'Try again',
  loadErrorHint: 'The server could not be reached. Try again when it is back.',
  /** The question a draft asks before it is put away (a page left, a dialog closed). */
  draft: {
    title: 'Leave without saving?',
    message: 'The changes you have not saved will be lost.',
    stay: 'Stay',
    discard: 'Discard and leave',
  },
} as const
