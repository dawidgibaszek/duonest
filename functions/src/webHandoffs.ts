import type { Request, Response } from 'express'
import { DUONEST_PROJECT_ID, DUONEST_WEB_API_KEY } from './firebaseProject'
import { lastFmAppReturnUrl, readLastFmReturn } from './lastFmHandoff'

export function forwardEmailAction(req: Request, res: Response) {
  res.set('Cache-Control', 'no-store')
  const { oobCode } = req.query
  const mode = /^\/verified\/?$/.test(req.path) ? 'verifyEmail'
    : /^\/reset-password\/?$/.test(req.path) ? 'resetPassword'
      : req.query.mode
  if ((mode !== 'verifyEmail' && mode !== 'resetPassword') || typeof oobCode !== 'string' || !oobCode) {
    return res.redirect('/')
  }
  const url = new URL(`https://${DUONEST_PROJECT_ID}.firebaseapp.com/__/auth/action`)
  url.search = new URLSearchParams({ mode, oobCode, apiKey: DUONEST_WEB_API_KEY, lang: 'pl' }).toString()
  return res.redirect(url.href)
}

export function returnFromLastFm(req: Request, res: Response) {
  res.set('Cache-Control', 'no-store')
  const { native, state, token } = req.query
  const result = native === '1' ? readLastFmReturn(state, token) : null
  if (!result) return res.redirect('/')
  const href = lastFmAppReturnUrl(result).replaceAll('&', '&amp;')
  return res.type('html').send(`<!doctype html>
<html lang="pl">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#fce1ee">
<title>Wróć do DuoNest</title>
<style>
  :root { color-scheme: light; font-family: system-ui, sans-serif; }
  body { min-height: 100svh; margin: 0; display: grid; place-items: center; background: #fff1f7; color: #24221f; }
  main { max-width: 24rem; margin: 1rem; padding: 1.5rem; border: 1px solid #e9d4df; border-radius: 24px; background: #ffffff; }
  h1 { margin: 0; font-size: 1.75rem; }
  p { line-height: 1.5; }
  a { display: inline-block; padding: .8rem 1.25rem; border: 1px solid #f4c4de; border-radius: 999px;
      background: #fbd3e7; color: #24221f; font-weight: 650; text-decoration: none; }
  a:active { background: #f4c4de; }
  a:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
</style>
<main>
  <h1>Wróć do DuoNest</h1>
  <p>Dokończ połączenie z Last.fm w aplikacji.</p>
  <a href="${href}">Otwórz DuoNest</a>
</main>
</html>`)
}
