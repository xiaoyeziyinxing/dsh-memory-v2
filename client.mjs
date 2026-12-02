/**
 * dsh-memory-v2 · 客户端（只做一件事：会话顶栏的星图入口）
 * DSH 通过 package.json 的 dsh.client 加载本文件；ModuleLoader id 必须等于包名。
 */
window.__ModuleLoader__.load({
  id: 'dsh-memory-v2',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    const React = require('react')
    const { createElement: h, useEffect, useState } = React

    const STAR = '/dsh-memory/v2/star'
    const CSS_TAG = 'dsh-memory-v2/star-btn.css'
    const NS = 'memory-v2'
    const STAR_ID = 'memory-v2-star'

    const CSS = [
      '.dmv2-star-btn{padding:2px 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:20px;cursor:pointer;white-space:nowrap}',
      '.dmv2-star-btn:hover{background:var(--dsw-alias-bg-hover,rgba(127,127,127,.12))}',
      '.dmv2-star-fab{position:fixed;left:8px;top:calc(50% + 52px);transform:translateY(-50%);z-index:60;width:30px;height:30px;padding:0;border-radius:50%;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-secondary,#9aa7b8);font-size:14px;line-height:28px;cursor:pointer;opacity:.5;-webkit-app-region:no-drag}',
      '.dmv2-star-fab:hover{opacity:1}',
      '.dmv2-mask{position:fixed;inset:0;z-index:2000;display:flex;align-items:stretch;justify-content:center;background:rgba(0,0,0,.55);pointer-events:auto;-webkit-app-region:no-drag;padding:calc(var(--dsh-windows-titlebar-height, 40px) + 2px) 0 0}',
      '.dmv2-panel{display:flex;flex-direction:column;width:100%;height:100%;background:#070b18}',
      '.dmv2-head{display:flex;align-items:center;gap:10px;height:36px;padding:0 12px;border-bottom:1px solid #1c2c4a;background:#0b1020;flex:none;color:#e3eeff}',
      '.dmv2-head .t{font-size:13px;flex:none}',
      '.dmv2-head .u{font-size:11px;color:#7d95bd;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;user-select:all}',
      '.dmv2-head .h{font-size:11px;color:#5c7295;flex:none}',
      '.dmv2-close{border:0;border-left:1px solid #1c2c4a;background:#0b1020;color:#e3eeff;font-size:12px;padding:0 16px;cursor:pointer;flex:none}',
      '.dmv2-frame{flex:1;width:100%;border:0;background:#070b18}',
    ].join('')

    function ensureCss() {
      if (document.getElementById(CSS_TAG)) return
      const el = document.createElement('style')
      el.id = CSS_TAG
      el.textContent = CSS
      document.head.appendChild(el)
    }

    const bus = { open: false, subs: new Set(), set(v) { this.open = v; for (const f of this.subs) f(v) } }
    let headerOk = false

    function Overlay() {
      const [open, setOpen] = useState(bus.open)
      useEffect(() => { ensureCss(); const f = (v) => setOpen(v); bus.subs.add(f); return () => bus.subs.delete(f) }, [])
      useEffect(() => {
        if (!open) return
        const onKey = (e) => { if (e.key === 'Escape') bus.set(false) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open])
      if (!open) return headerOk ? null : h('button', { className: 'dmv2-star-fab', title: '心智星图', onClick: () => bus.set(true) }, '✦')
      return h('div', { className: 'dmv2-mask', onClick: (e) => { if (e.target === e.currentTarget) bus.set(false) } },
        h('div', { className: 'dmv2-panel' },
          h('div', { className: 'dmv2-head' },
            h('span', { className: 't' }, '✦ 心智记忆星图 v2'),
            h('span', { className: 'u' }, '浏览器打开：127.0.0.1:端口' + STAR),
            h('span', { className: 'h' }, 'Esc 退出'),
            h('button', { className: 'dmv2-close', onClick: () => bus.set(false) }, '✕ 关闭')),
          h('iframe', {
            className: 'dmv2-frame', src: STAR, title: '心智记忆星图 v2',
            onLoad: (e) => {
              try {
                const w = e.target.contentWindow
                w.addEventListener('keydown', (ev) => {
                  if (ev.key === 'Escape' && !ev.defaultPrevented) bus.set(false)
                }, true)
              } catch {}
            },
          })))
    }

    function HeaderButton() {
      useEffect(() => { ensureCss() }, [])
      return h('button', { className: 'dmv2-star-btn', title: '心智记忆星图 v2', onClick: () => bus.set(true) }, '✦ 星图v2')
    }

    const inject = ['slots']
    function apply(ctx) {
      try {
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register(
          { name: 'shell.overlay', id: STAR_ID, order: 91 }, Overlay,
        ), NS + ': star overlay'), NS + ': star overlay')
      } catch {}
      try {
        ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register(
          { name: 'conversation.session.header.actions', id: STAR_ID, order: 46 }, HeaderButton,
        ), NS + ': star header'), NS + ': star header')
        headerOk = true
      } catch { headerOk = false }
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
