import { ApplicationRef, resource, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'

import { lastValue, valueOf } from './resource-state'

/** A resource whose loader answers what `answer` holds, or fails when it holds an Error. */
const setup = () => {
  const answer = signal<string | Error>('first')
  const key = signal(1)
  const made = TestBed.runInInjectionContext(() => {
    const read = resource({
      params: () => key(),
      loader: () => {
        const now = answer()
        return now instanceof Error ? Promise.reject(now) : Promise.resolve(now)
      },
    })
    return { read, last: lastValue(read, key) }
  })
  const settle = () => TestBed.inject(ApplicationRef).whenStable()
  return { ...made, answer, key, settle }
}

describe('reading a resource', () => {
  it('never throws: a failed read is "no value", where value() throws', async () => {
    const { read, answer, settle } = setup()
    answer.set(new Error('down'))
    await settle()
    expect(read.error()).toBeTruthy()
    // what a template that reads `value()` runs into, and stops drawing on
    expect(() => read.value()).toThrow()
    expect(valueOf(read)).toBeUndefined()
  })

  it('gives the value once it is there', async () => {
    const { read, settle } = setup()
    expect(valueOf(read)).toBeUndefined()
    await settle()
    expect(valueOf(read)).toBe('first')
  })

  it('keeps the last value through a reload that fails, so the page keeps what it shows', async () => {
    const { read, last, answer, settle } = setup()
    await settle()
    expect(last()).toBe('first')
    answer.set(new Error('down'))
    read.reload()
    await settle()
    expect(read.error()).toBeTruthy()
    expect(last()).toBe('first')
    // and takes the next one that loads
    answer.set('second')
    read.reload()
    await settle()
    expect(last()).toBe('second')
  })

  it('starts from nothing for another key: one record’s page never shows the one before', async () => {
    const { last, answer, key, settle } = setup()
    await settle()
    expect(last()).toBe('first')
    answer.set(new Error('down'))
    key.set(2)
    await settle()
    expect(last()).toBeUndefined()
  })
})
