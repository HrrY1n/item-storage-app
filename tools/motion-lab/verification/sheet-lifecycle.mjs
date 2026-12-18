const fixture = '/tools/motion-lab/test/fixtures/sheet.html'
async function load(page, controlled = false) {
  await page.goto(fixture + (controlled ? '?controlled' : ''), { waitSelector: '#fixture' })
  await page.until("typeof window.fixture?.render === 'function'")
}
async function closedOnce(page, check) {
  await page.until('!document.querySelector("dialog[open]")', { timeoutMs: 1200 })
  await page.ev('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
  const result = await page.ev('fixture.snapshot()')
  check('关闭回调仅一次，弹层和滚动锁均释放', !result.dialog && result.exits === 1 && result.overflow === '', result)
}

// Exercise real transitions. A cancellation test must not pass when the
// transition was never created, and an unrelated paused animation must survive.
async function exitCase(page, check, mode) {
  await load(page)
  await page.ev('fixture.render(true)')
  await page.until('!!document.querySelector("dialog[open] .modal-sheet-panel")')
  await page.waitAnimationsIdle()
  const start = await page.ev(`(() => {
    const panel = document.querySelector('.modal-sheet-panel')
    if ('${mode}' === 'unrelated') {
      window.unrelated = panel.animate([{opacity: 1}, {opacity: 1}], {duration: 5000})
      window.unrelated.pause()
    }
    getComputedStyle(panel).transform
    fixture.render(false)
    getComputedStyle(panel).transform
    const animation = panel.getAnimations().find(a => a.transitionProperty === 'transform')
    if (!animation) throw Error('Missing exit transform')
    window.exitMotion = animation
    window.oldPanel = panel
    if ('${mode}' === 'paused') animation.pause()
    else if ('${mode}' === 'reopen') fixture.render(true)
    else animation.cancel()
    return { duration: animation.effect.getComputedTiming().duration, ...fixture.snapshot() }
  })()`)
  check('退出过渡已建立，保留当前面板与滚动锁',
    start.duration === 260 && start.dialog && start.exits === 0 && start.overflow === 'hidden', start)
  if (mode === 'paused') {
    await page.ev('exitMotion.ready.then(() => { window.pausedAt = performance.now(); return true })')
    // Explicit deadline test: cross the 460 ms watchdog and its 120 ms follow-up.
    await page.until('performance.now() - pausedAt > 580')
    const paused = await page.ev('({...fixture.snapshot(), state:exitMotion.playState, elapsed:performance.now()-pausedAt})')
    check('超过退出保护期限后暂停仍有效', paused.dialog && !paused.exits && paused.overflow === 'hidden' &&
      paused.state === 'paused', paused)
    await page.ev('exitMotion.play()')
  } else if (mode === 'reopen') {
    await page.waitAnimationsIdle()
    const active = await page.ev(`({...fixture.snapshot(), same: oldPanel === document.querySelector('.modal-sheet-panel'),
      interactive: !oldPanel.inert && oldPanel.closest('.modal-sheet')?.dataset.state === 'open'})`)
    check('退出途中重开不替换节点、不误发回调', active.dialog && active.same && active.interactive &&
      active.exits === 0 && active.overflow === 'hidden', active)
    await page.ev('fixture.render(false)')
  } else {
    check('已取消实际 transform 动画', await page.ev("exitMotion.playState === 'idle'"))
    if (mode === 'unrelated') check('另一动画保持暂停', await page.ev("unrelated.playState === 'paused'"))
  }
  await closedOnce(page, check)
}

export async function sheetLifecycle(test) {
  for (const steps of [1, 2, 3]) {
    await test('entry-frame-' + steps, async (page, check) => {
      await load(page, true)
      const proof = await page.ev(`(() => {
        fixture.render(true, true)
        const frames = [fixture.snapshot()]
        for (let i = 0; i < ${steps}; ++i) { fixture.step(); frames.push(fixture.snapshot()) }
        fixture.unmount()
        return { frames, end: fixture.snapshot() }
      })()`)
      check('放行前显示状态占位，下一帧仍待执行', proof.frames.slice(0, Math.min(3, steps + 1))
        .every(s => s.dialog && s.loading && !s.content && s.pendingFrames > 0), proof.frames)
      if (steps === 3) check('第三帧释放指定内容', proof.frames[3].content === '/items/synthetic-a' && !proof.frames[3].loading)
      check('卸载后取消剩余动画帧并释放锁', !proof.end.pendingFrames && !proof.end.dialog && proof.end.overflow === '', proof.end)
    })
  }
  await test('reduced-lifecycle', async (page, check) => {
    await load(page)
    await page.setReducedMotion(true)
    const now = await page.ev(`(() => {
      fixture.render(true, true)
      const animations = [...document.querySelectorAll('.modal-sheet-panel,.modal-sheet-backdrop')]
        .flatMap(el => el.getAnimations().map(a => a.effect.getComputedTiming().duration))
      return { ...fixture.snapshot(), reduced:matchMedia('(prefers-reduced-motion: reduce)').matches, animations }
    })()`)
    check('减弱动效时立即显示内容，无长面板动画', now.reduced && now.dialog &&
      now.content === '/items/synthetic-a' && now.animations.every(ms => ms <= 50), now)
    await page.ev('fixture.render(false, true)')
    await closedOnce(page, check)
  })
  for (const mode of ['paused','cancelled','unrelated','reopen'])
    await test('exit-' + mode, (page, check) => exitCase(page, check, mode))
}
