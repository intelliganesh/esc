import { type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'

export function canonicalPathname(pathname: string) {
  return pathname.replace(/\/+$/, '') || '/'
}

export function RouteRedirect({ pathname }: { pathname: string }) {
  const { search, hash, state } = useLocation()
  return <Navigate replace to={{ pathname, search, hash }} state={state} />
}

export function CanonicalPath({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const canonical = canonicalPathname(pathname)
  return canonical === pathname ? children : <RouteRedirect pathname={canonical} />
}
