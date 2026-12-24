import { TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { signal } from '@angular/core'

import { SessionService } from '../../services/session.service'
import { LoginComponent } from './login.component'

/** The page, without its template: what it says after a try, not how it draws. */
const page = (
  login: (token: string) => Promise<boolean>,
  ensure = () => Promise.resolve('unknown'),
) => {
  const session = { login, loginWithCode: login, ensure, problem: signal<string | null>(null) }
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: SessionService, useValue: session }],
  })
  TestBed.overrideComponent(LoginComponent, { set: { template: '' } })
  const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true)
  const component = TestBed.createComponent(LoginComponent).componentInstance as unknown as {
    submit(form: { getData(): { token: string } }): Promise<void>
    retry(): Promise<void>
    error(): string | null
    busy(): boolean
  }
  const submit = (token = 'a-token') => component.submit({ getData: () => ({ token }) })
  return { component, submit, go, session }
}

describe('the token page', () => {
  it('goes on to the board once the token is taken', async () => {
    const { component, submit, go } = page(() => Promise.resolve(true))
    await submit()
    expect(component.error()).toBeNull()
    expect(go).toHaveBeenCalledWith('/board')
  })

  it('says the token is wrong only when the server refused it', async () => {
    const { component, submit, go } = page(() => Promise.resolve(false))
    await submit()
    expect(component.error()).toBe('That token is not this install’s.')
    expect(go).not.toHaveBeenCalled()
  })

  it('says the server cannot be reached when the request never got there', async () => {
    const { component, submit } = page(() => Promise.reject(new TypeError('Failed to fetch')))
    await submit()
    expect(component.error()).toBe('The server cannot be reached.')
    expect(component.busy()).toBe(false)
  })

  it('shows the server’s own message for any other refusal', async () => {
    const refused = Object.assign(new Error('the session answered 403'), {
      status: 403,
      body: { code: 'ORIGIN_NOT_ALLOWED', message: 'cross-origin request refused' },
    })
    const { component, submit } = page(() => Promise.reject(refused))
    await submit()
    expect(component.error()).toBe('cross-origin request refused')
  })

  it('Try again asks about the session, and goes on when it is there after all', async () => {
    const ensure = vi.fn().mockResolvedValue('open')
    const { component, go, session } = page(() => Promise.resolve(false), ensure)
    session.problem.set('The server cannot be reached.')
    await component.retry()
    expect(ensure).toHaveBeenCalledTimes(1)
    expect(session.problem()).toBeNull()
    expect(go).toHaveBeenCalledWith('/board')
  })
})
