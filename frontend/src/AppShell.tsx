import { type FocusEvent, type MouseEvent, type PointerEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, CircleDot, Menu, X } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { breadcrumbForRoute, matchNavigation, navigation, type MenuIconName, type NavigationModule } from './navigation'
import './appShell.css'

const mobileQuery = '(max-width: 767px)'
const compactQuery = '(max-width: 1100px)'
const preferenceKey = 'esc-sidebar-mode'
type DesktopMode = 'expanded' | 'compact'

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])
  return matches
}

function readPreference(): DesktopMode | null {
  try {
    const value = window.localStorage.getItem(preferenceKey)
    return value === 'compact' || value === 'expanded' ? value : null
  } catch {
    return null
  }
}

type Props = {
  userEmail: string
  pageClass: string
  title: string
  children: ReactNode
}

export function AppShell({ userEmail, pageClass, title, children }: Props) {
  const { pathname } = useLocation()
  const activeNavigation = matchNavigation(pathname)
  const { module: activeModule, child: activeChild } = activeNavigation
  const mobile = useMedia(mobileQuery)
  const narrow = useMedia(compactQuery)
  const [desktopPreference, setDesktopPreference] = useState(readPreference)
  const compact = !mobile && (desktopPreference ?? (narrow ? 'compact' : 'expanded')) === 'compact'
  const [drawerOpen, setDrawerOpen] = useState(false)
  const drawer = mobile && drawerOpen
  const activeGroup = activeModule?.children ? activeModule.path : null
  const [groupChoice, setGroupChoice] = useState<{ pathname: string; path: string | null }>()
  const expandedGroup = groupChoice?.pathname === pathname ? groupChoice.path : activeGroup
  const [flyout, setFlyout] = useState<{ module: NavigationModule; trigger: HTMLButtonElement; top: number }>()
  const [tooltip, setTooltip] = useState<{ label: string; y: number }>()
  const [menuTooltipDismissed, setMenuTooltipDismissed] = useState(false)
  const navId = useId()
  const mainId = useId()
  const mainRef = useRef<HTMLElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const drawerRef = useRef<HTMLDivElement>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  const focusPage = useRef(false)

  useLayoutEffect(() => {
    setDrawerOpen(false)
    setFlyout(undefined)
    setTooltip(undefined)
    setGroupChoice(undefined)
    if (focusPage.current) {
      focusPage.current = false
      headingRef.current?.focus({ preventScroll: true })
    }
  }, [pathname])

  useLayoutEffect(() => {
    if (!mobile) setDrawerOpen(false)
    if (!compact) {
      setFlyout(undefined)
      setTooltip(undefined)
    }
  }, [mobile, compact])

  useLayoutEffect(() => {
    if (drawer) drawerRef.current?.querySelector('button')?.focus()
  }, [drawer])

  useLayoutEffect(() => {
    if (flyout) panelRef.current?.querySelector('a')?.focus()
  }, [flyout])

  useLayoutEffect(() => {
    if (!mobile || drawer) {
      const sidebar = sidebarRef.current
      const current = sidebar?.querySelector('.esc-nav-current') ?? sidebar?.querySelector('.esc-nav-parent-current')
      if (!current || !sidebar) return
      const row = current.getBoundingClientRect()
      const pane = sidebar.getBoundingClientRect()
      if (row.top < pane.top) sidebar.scrollTop += row.top - pane.top
      else if (row.bottom > pane.bottom) sidebar.scrollTop += row.bottom - pane.bottom
    }
  }, [pathname, drawer, mobile, compact])

  useEffect(() => {
    if (!drawer && !flyout) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (drawer) {
          setDrawerOpen(false)
          toggleRef.current?.focus()
        } else {
          setFlyout(undefined)
          flyout?.trigger.focus()
        }
      }
      if (drawer && event.key === 'Tab') {
        const controls = drawerRef.current?.querySelectorAll<HTMLElement>('button, a[href]')
        if (!controls?.length) return
        const first = controls[0]
        const last = controls[controls.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    function onPointerDown(event: globalThis.PointerEvent) {
      if (!(event.target instanceof Node) || !flyout) return
      if (!panelRef.current?.contains(event.target) && !flyout.trigger.contains(event.target)) {
        if (panelRef.current?.contains(document.activeElement)) flyout.trigger.focus()
        setFlyout(undefined)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [drawer, flyout])

  function closeDrawer() {
    setDrawerOpen(false)
    toggleRef.current?.focus()
  }

  function toggleNavigation() {
    if (mobile) {
      if (drawer) closeDrawer()
      else setDrawerOpen(true)
      return
    }
    const next = compact ? 'expanded' : 'compact'
    setDesktopPreference(next)
    try { window.localStorage.setItem(preferenceKey, next) } catch { /* Preference remains available for this session. */ }
  }

  function chooseDestination(event: MouseEvent<HTMLAnchorElement>, path: string) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    setDrawerOpen(false)
    setFlyout(undefined)
    setTooltip(undefined)
    if (path !== pathname) focusPage.current = true
    else headingRef.current?.focus({ preventScroll: true })
  }

  function toggleGroup(module: NavigationModule, trigger: HTMLButtonElement) {
    if (!compact) {
      setGroupChoice({ pathname, path: expandedGroup === module.path ? null : module.path })
      return
    }
    const top = trigger.getBoundingClientRect().top
    const panelHeight = 56 + (module.children?.length ?? 0) * 44
    setTooltip(undefined)
    setFlyout(flyout?.module.path === module.path ? undefined : {
      module, trigger, top: Math.max(76, Math.min(top, window.innerHeight - panelHeight - 12)),
    })
  }

  function showTooltip(label: string, trigger: HTMLElement) {
    if (!compact || flyout) return
    const rect = trigger.getBoundingClientRect()
    setTooltip({ label, y: rect.top + rect.height / 2 })
  }

  function renderChildren(module: NavigationModule) {
    return module.children?.map((item) => <Link key={item.path} to={item.path}
      className={pathname === item.path ? 'esc-nav-child esc-nav-current' : 'esc-nav-child'}
      aria-current={pathname === item.path ? 'page' : undefined} onClick={(event) => chooseDestination(event, item.path)}>
      <MenuIcon name={item.icon} />{item.label}
    </Link>)
  }

  const userName = userEmail.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
  const breadcrumb = breadcrumbForRoute(pathname, activeNavigation)
  const ancestorPath = breadcrumb?.ancestorPath
  const toggleLabel = mobile ? (drawer ? 'Close navigation' : 'Open navigation') :
    compact ? 'Expand sidebar' : 'Collapse sidebar'

  return <div className={`app-shell esc-app-shell ${pageClass}${compact ? ' esc-shell-compact' : ''}`}>
    <a className="esc-skip-link" href={`#${mainId}`} hidden={drawer}
      onClick={(event) => { event.preventDefault(); mainRef.current?.focus() }}>Skip to content</a>
    <header className="esc-topbar">
      <div className="esc-brand">ESC</div>
      <button ref={toggleRef} type="button" className="esc-menu-toggle"
        aria-label={toggleLabel} aria-expanded={mobile ? drawer : !compact} aria-controls={navId}
        onFocus={() => setMenuTooltipDismissed(false)}
        onPointerEnter={() => setMenuTooltipDismissed(false)}
        onKeyDown={(event) => { if (event.key === 'Escape') setMenuTooltipDismissed(true) }}
        onClick={() => { setMenuTooltipDismissed(true); toggleNavigation() }}>
        <Menu size={21} strokeWidth={1.8} aria-hidden="true" />
        {!menuTooltipDismissed && <span className="esc-menu-tooltip" aria-hidden="true">{toggleLabel}</span>}
      </button>
      <HeaderIdentity name={userName} inactive={drawer} />
    </header>
    <div className="esc-workspace">
      {drawer && <div className="esc-drawer-backdrop" aria-hidden="true" onClick={closeDrawer} />}
      <div ref={drawerRef} className="esc-nav-frame" hidden={mobile && !drawer}
        role={drawer ? 'dialog' : undefined} aria-modal={drawer || undefined} aria-label={drawer ? 'Navigation menu' : undefined}>
        {drawer && <div className="esc-drawer-heading">
          <span>Navigation</span>
          <button type="button" aria-label="Close navigation drawer" onClick={closeDrawer}><X size={20} aria-hidden="true" /></button>
        </div>}
        <nav ref={sidebarRef} id={navId} className="esc-sidebar" aria-label="Main navigation" onScroll={() => setTooltip(undefined)}>
          {navigation.map((module) => {
            const selected = module.path === activeModule?.path
            const open = compact ? flyout?.module.path === module.path : expandedGroup === module.path
            const childId = `${navId}-${module.path.slice(1)}`
            const isParent = !compact && (module.children || pathname !== module.path)
            const itemClass = `esc-nav-item${selected ? isParent ? ' esc-nav-parent-current' : ' esc-nav-current' : ''}`
            const interactions = {
              onPointerEnter: (event: PointerEvent<HTMLElement>) => showTooltip(module.label, event.currentTarget),
              onPointerLeave: () => setTooltip(undefined),
              onFocus: (event: FocusEvent<HTMLElement>) => showTooltip(module.label, event.currentTarget),
              onBlur: () => setTooltip(undefined),
            }
            const itemContent = <>
              <MenuIcon name={module.icon} />
              {!compact && <span>{module.label}</span>}
              {module.children && !compact && <ChevronDown size={16} className="esc-nav-chevron" aria-hidden="true" />}
            </>
            return module.children ? <div key={module.path}>
              <button type="button" className={itemClass} aria-label={module.label}
                aria-expanded={open} aria-controls={(!compact || open) ? childId : undefined}
                {...interactions} onClick={(event) => toggleGroup(module, event.currentTarget)}>{itemContent}</button>
              {!compact && <div id={childId} className="esc-nav-children" hidden={!open}>{open && renderChildren(module)}</div>}
            </div> : <Link key={module.path} to={module.path} className={itemClass} aria-label={module.label}
              aria-current={pathname === module.path ? 'page' : undefined} {...interactions}
              onClick={(event) => chooseDestination(event, module.path)}>{itemContent}</Link>
          })}
        </nav>
      </div>
      {compact && flyout && <div ref={panelRef} id={`${navId}-${flyout.module.path.slice(1)}`}
        className="esc-nav-flyout" style={{ top: flyout.top }} role="group" aria-label={flyout.module.label}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return
          const links = event.currentTarget.querySelectorAll('a')
          const edge = event.shiftKey ? links[0] : links[links.length - 1]
          if (event.target !== edge) return
          const items = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>('.esc-nav-item') ?? [])
          const next = items[items.indexOf(flyout.trigger) + 1]
          const destination = event.shiftKey ? flyout.trigger : next
          if (!destination) return
          event.preventDefault()
          setFlyout(undefined)
          destination.focus()
        }}>
        <div className="esc-flyout-heading">{flyout.module.label}</div>
        {renderChildren(flyout.module)}
      </div>}
      {compact && tooltip && !flyout && <div className="esc-nav-tooltip" style={{ top: tooltip.y }} aria-hidden="true">{tooltip.label}</div>}
      <main ref={mainRef} id={mainId} className="main-content" tabIndex={-1} inert={drawer}>
        <div className="page-heading esc-page-heading">
          <h1 ref={headingRef} tabIndex={-1}>{title}</h1>
          {breadcrumb && <nav className="esc-breadcrumb" aria-label="Breadcrumb">
            <ol role="list">
              <li role="listitem">{ancestorPath
                ? <Link to={ancestorPath} onClick={(event) => chooseDestination(event, ancestorPath)}>{breadcrumb.ancestorLabel}</Link>
                : <span>{breadcrumb.ancestorLabel}</span>}</li>
              <li role="listitem"><ChevronRight aria-hidden="true" /><span aria-current="page">{breadcrumb.currentLabel}</span></li>
            </ol>
          </nav>}
        </div>
        {children}
        <footer><span>Copyright © 2026</span><strong>Employer Services Corporation.</strong><span>All rights reserved.</span></footer>
      </main>
    </div>
  </div>
}

function HeaderIdentity({ name, inactive }: { name: string; inactive: boolean }) {
  const identityRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLSpanElement>(null)
  const popoverId = useId()
  const [truncated, setTruncated] = useState(false)

  useLayoutEffect(() => {
    const identity = identityRef.current
    const label = labelRef.current
    if (!identity || !label) return
    const measure = () => setTruncated(label.scrollWidth > label.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(identity)
    return () => observer.disconnect()
  }, [name, truncated])

  const words = name.trim().split(/\s+/u)
  const initials = [words[0], words.length > 1 ? words[words.length - 1] : '']
    .map((word) => Array.from(word)[0] ?? '').join('').toUpperCase()
  const identity = <>
    {initials && <span className="esc-user-avatar" aria-hidden="true">{initials}</span>}
    <span ref={labelRef} className="esc-user-name">{name}</span>
  </>

  return <div ref={identityRef} className="esc-header-identity" inert={inactive}>
    {truncated ? <>
      <button type="button" className="esc-user-lockup esc-user-disclosure" aria-label={`Show full username: ${name}`}
        popoverTarget={popoverId}>{identity}</button>
      <div id={popoverId} className="esc-user-popover" popover="auto">{name}</div>
    </> : <div className="esc-user-lockup">{identity}</div>}
  </div>
}

function MenuIcon({ name }: { name: MenuIconName }) {
  if (name === 'circle') return <CircleDot size={18} strokeWidth={1.8} aria-hidden="true" />
  if (name === 'file') return <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" stroke="none" d="M4 2h10l6 6v14H4z" />
    <path fill="var(--sidebar)" fillOpacity=".45" stroke="none" d="M14 2v6h6z" />
  </svg>
  if (name === 'copy') return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M8 16H3V7l5-5h7v5M3 7h5V2" />
    <path d="M14 7h7v15H9V12zM9 12h5V7" />
  </svg>
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M13 5H4v15h15v-8" />
    <path fill="currentColor" stroke="none" d="m9 12 9-9 4 4-9 9-5 1z" />
    <path d="m17 4 4 4" />
  </svg>
}
