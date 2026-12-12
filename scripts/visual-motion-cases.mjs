// Run via verify-collection.mjs --motion with the project's isolated Edge launcher and local Vite.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const field = 'main input[type=search]'
const nav = path => '.nav-links a[href="' + path + '"]'
const grid = 'button[aria-label="切换为列表视图"]'
const clear = '.search-control button[aria-label="清空"]'
const cancel = '.search-cancel button'
const reset = page => page.ev('void (window.searchEvents = [])')
const state = page => page.ev(`(() => {
  const input = document.querySelector('main input[type=search]')
  const cancel = document.querySelector('.search-cancel')
  return { events:[...window.searchEvents], active:document.activeElement === input ? 'search' : document.activeElement.tagName,
    editing:input.closest('.search-control').dataset.focused === 'true', cancel:!cancel.inert && cancel.offsetWidth > 0,
    value:input.value, outline:getComputedStyle(input.closest('.field-shell')).boxShadow }
})()`)
function browsing(s) {
  assert.deepEqual(s.events, [], 'search stole focus, even if it subsequently blurred')
  assert.notEqual(s.active, 'search')
  assert(!s.cancel && !s.editing && s.outline === 'none', JSON.stringify(s))
}
async function touch(page, selector, ratio = .5, yRatio = .5, delay = 350) {
  const point = await page.ev(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    const r = el.getBoundingClientRect()
    const x = r.x + r.width * ${ratio}, y = r.y + r.height * ${yRatio}
    return { x, y, hit:el.contains(document.elementFromPoint(x,y)) }
  })()`)
  assert(point?.hit, selector + ' ' + JSON.stringify(point))
  const {x, y} = point
  await page.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x,y}]})
  await page.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]})
  await pause(delay)
}
async function setup(page, width, theme, reduce = false) {
  await page.send('Emulation.setDeviceMetricsOverride', {width, height:width===320 ? 568 : 667, deviceScaleFactor:1, mobile:true})
  await page.send('Emulation.setTouchEmulationEnabled', {enabled:true})
  await page.send('Emulation.setEmulatedMedia', {features:[{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:reduce?'reduce':'no-preference'}]})
  await page.send('Page.addScriptToEvaluateOnNewDocument', {source:`
    window.searchEvents = []
    document.addEventListener('focusin', e => {
      if (e.target.matches('input[type=search]')) window.searchEvents.push([location.pathname, Math.round(performance.now())])
    }, true)
    // Count only panel reclamation timers, without changing timing.
    const schedule = window.setTimeout
    window.pruneTimers = 0
    window.setTimeout = function(fn, delay, ...args) {
      if (delay === 320 && new Error().stack.includes('ItemPanel.tsx')) window.pruneTimers++
      return schedule.call(window, fn, delay, ...args)
    }
  `})
  await page.nav('/')
  await page.wait('document.body.innerText.includes("还没有物品")', 'empty')
}

// Every frame includes the actual document width, nav and row bounds, not just the final style.
async function measure(page, selector, what) {
  return page.ev(`new Promise(resolve => {
    const start=performance.now(), frames=[]
    function record() {
      const round=x=>Math.round(x*10)/10
      const rect=sel=>{
        const r=document.querySelector(sel)?.getBoundingClientRect()
        return r?[r.x,r.y,r.width,r.height].map(round):[]
      }
      const items=[...document.querySelectorAll('[data-layout-id]')].slice(0,5)
      const now=Math.round(performance.now()-start)
      frames.push({t:now,nav:rect('.app-nav'),route:rect('.route-content'),target:rect(${JSON.stringify(what)}),
        width:document.documentElement.scrollWidth,
        rows:items.map(el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.right,r.bottom,+getComputedStyle(el).opacity].map(round)}),
        active:document.getAnimations().filter(a=>a.playState==='running').length})
      if(now>=490)resolve(frames);else requestAnimationFrame(record)
    }
    record()
    document.querySelector(${JSON.stringify(selector)}).click()
  })`)
}
function stable(frames, width=375) {
  assert(frames.length > 3)
  for (const f of frames) {
    assert(f.width <= width && f.route[0] === 0, 'viewport moved at ' + f.t)
    assert.deepEqual(f.nav, frames[0].nav)
    for (const [x,,right] of f.rows) assert(x>=0 && right<=width, 'row crossed viewport at '+f.t)
  }
}
async function capture(page, label, theme, width, add, out) {
  await setup(page,width,theme)
  const shot = async name => {
    await pause(120)
    assert(await page.ev('document.documentElement.scrollWidth <= innerWidth'),name+' overflow')
    if (['home','owned','wish','disposed','category'].includes(name)) {
      assert(await page.ev(`(() => {
        const empty = document.querySelector('.empty-state')
        const action = empty?.querySelector('a')
        const last = action || empty?.lastElementChild
        return empty?.querySelector('img').naturalWidth>0 &&
          last.getBoundingClientRect().bottom <= document.querySelector('.nav-add').getBoundingClientRect().top &&
          (!!action === ${name !== 'disposed'})
      })()`), name+' empty state')
    }
    await page.shot(label+'-'+name)
  }
  await shot('home')
  await touch(page, nav('/search'), .5, .5, 580)
  await page.wait('!!document.querySelector("main input[type=search]")','tab entry')
  const first = await state(page)
  browsing(first)
  await shot('search')
  await touch(page,nav('/search'))
  browsing(await state(page))
  await touch(page,nav('/items'))
  await shot('owned')
  await page.click('心愿','[role=radio]'); await pause(200); await shot('wish')
  await page.click('处置','[role=radio]'); await pause(200); await shot('disposed')
  await page.click('收纳','[role=radio]'); await pause(200)
  await touch(page,nav('/categories'))
  await page.wait('!!document.querySelector(".category-disclosure a")','category')
  const route = await page.ev('document.querySelector(".category-disclosure a").getAttribute("href")')
  await page.nav(route)
  await shot('category')
  await add(page,'无线耳机','音频设备','earbuds',{containerPath:'书房 / 书桌第二层',tags:['通勤','备用']})
  await add(page,'随身相机','摄影摄像','camera',{containerPath:'书房 / 防潮箱',purchasePriceCents:25800})
  await add(page,'轻便跑鞋','鞋履','sneakers',{containerPath:'玄关 / 鞋柜',quantity:2})
  await page.nav('/search')
  const direct = await state(page)
  browsing(direct)
  assert.equal(await page.ev("document.querySelectorAll('[aria-label=最近添加] a').length"),3)
  await shot('tags')
  await page.ev(`localStorage.setItem('pil.recentSearches', JSON.stringify(['耳机','书房 相机','通勤']))`)
  await page.nav('/')
  await reset(page)
  await touch(page,nav('/search'),.5,.5,580)
  const returning = await state(page)
  browsing(returning)
  await shot('recent')
  await touch(page,'section[aria-label=最近搜索] div.flex.flex-wrap button')
  const history = await state(page)
  browsing(history)
  assert.equal(history.value,'耳机')
  await shot('result')
  await page.fill(field,'不存在的样品')
  await pause(240)
  await shot('none')
  await page.nav('/items')
  await page.wait('!!document.querySelector("[data-layout-id]")','grid')
  await shot('grid')
  const frames = await measure(page,grid,'.collection-results')
  await shot('row')
  await writeFile(out+'/'+label+'-grid.json', JSON.stringify(frames))
  stable(frames,width)
  const rows=frames.slice(1).filter(f=>f.rows[0][2]-f.rows[0][0] > width*.8)
  assert(rows.some(f=>f.rows.some(r=>r[4]<1)) && rows.at(-1).rows.every(r=>r[4]===1))
  assert(rows.every(f=>f.rows.every((r,i)=>i===0 || r[1]>=f.rows[i-1][3]-1)))
  const maxRight=Math.max(...frames.slice(1).flatMap(f=>f.rows.map(r=>r[2])))
  return {first,direct,returning,history,maxRight}
}

async function checkInput(page, add) {
  await setup(page,375,'light')
  await touch(page, 'a[aria-label="搜索物品"]')
  const overview = await state(page)
  browsing(overview)
  await add(page,'无线耳机','音频设备','earbuds',{containerPath:'书房',tags:['通勤']})
  await page.wait('!!document.querySelector("[aria-label=常用标签] button")', 'late data')
  await pause(350)
  browsing(await state(page))
  await touch(page,'[aria-label=常用标签] button')
  assert(await page.ev(`location.search.includes("tag=") && document.querySelector('main a[href^="/items/"]').innerText.includes('无线耳机')`))
  browsing(await state(page))
  await touch(page,'main .tag-option[aria-pressed=true]')
  browsing(await state(page))
  await touch(page, '.search-control label svg')
  const explicit = await state(page)
  assert.equal(explicit.active,'search')
  assert(explicit.editing && explicit.cancel && explicit.events.length===1 && explicit.outline!=='none')
  await page.ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}))`)
  assert.equal((await state(page)).active,'search')
  await page.send('Input.insertText',{text:'耳机'})
  await pause(240)
  await page.shot('explicit')
  await touch(page,clear)
  const typing = await state(page)
  assert.equal(typing.value,'')
  assert(typing.active==='search' && typing.cancel && typing.events.length===1)
  await page.send('Input.insertText',{text:'书房'})
  await touch(page,cancel)
  const cancelled=await state(page)
  assert.equal(cancelled.value,'书房')
  assert(!cancelled.editing && !cancelled.cancel && cancelled.active!=='search')
  await reset(page)
  await touch(page,clear)
  browsing(await state(page))
  assert.equal((await state(page)).value,'')
  await touch(page,'.search-control .field-shell',.8,.12)
  assert.equal((await state(page)).active,'search')
  await page.send('Input.insertText',{text:'通勤'})
  const press = async (key,code) => {
    const event={key, code:key, windowsVirtualKeyCode:code}
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',text:key==='Enter'?'\r':'',...event})
    await page.send('Input.dispatchKeyEvent',{type:'keyUp',...event})
    await pause(300)
  }
  await press('Enter',13)
  assert.equal((await state(page)).value,'通勤')
  assert.equal((await state(page)).editing,false)
  assert.equal(await page.ev('JSON.parse(localStorage.getItem("pil.recentSearches"))[0]'),'通勤')
  await reset(page)
  await touch(page,nav('/categories'))
  await page.ev('history.back()')
  await page.wait('location.pathname==="/search" && !!document.querySelector("main input[type=search]")','history back')
  await pause(450)
  const back = await state(page)
  browsing(back)
  await page.nav('/search?all=1')
  browsing(await state(page))
  await page.ev('document.querySelector("main").focus()')
  await press('Tab',9)
  assert.equal((await state(page)).active,'search')
  await press('Escape',27)
  assert.equal((await state(page)).editing,false)
  return {overview,lateData:true,tags:true,explicit,typing,cancelled,blank:true,enter:true,back,hardKeyboard:true}
}

async function emptyActions(page, snapshot) {
  await setup(page,320,'light')
  const start=await snapshot(page)
  const result=[]
  async function check(label,status,category) {
    const link='.empty-state a[href="/items/new"]'
    assert.equal(await page.ev(`document.querySelector('${link}').textContent.trim()`),label)
    const path=await page.ev('location.pathname')
    await touch(page,link)
    const form='dialog[open] button[aria-label=选择状态]'
    await page.wait(`document.querySelector('${form}')?.textContent.includes('${status}')`,label+' status')
    const selected=await page.ev('document.querySelector("dialog[open] button[aria-label=选择分类]").textContent')
    if (category) assert(selected.includes(category),selected)
    assert.equal(await page.ev('document.querySelector("input[aria-label=物品名称]").value'),'')
    await page.wait('document.querySelector(".modal-sheet-panel").getAnimations().length===0','stable sheet')
    assert(await page.ev(`(() => {
      const panel=document.querySelector('.modal-sheet-panel')
      const bg=getComputedStyle(document.querySelector('.modal-sheet-backdrop'))
      const cover=Number.parseFloat(bg.backgroundSize.split('100% ').at(-1))
      return cover >= panel.getBoundingClientRect().top + parseFloat(getComputedStyle(panel).borderTopLeftRadius) - .1
    })()`),'corner coverage')
    await page.shot('create-'+result.length)
    await touch(page,'dialog[open] header button[aria-label=取消]')
    await page.wait('!document.querySelector("dialog[open]")','cancel')
    assert.equal(await page.ev('location.pathname'),path)
    assert.deepEqual(await snapshot(page),start)
    result.push({label,status,selected})
  }
  await check('新增物品','持有')
  await touch(page,nav('/items'))
  await check('新增物品','持有')
  await page.click('心愿','[role=radio]')
  await pause(250)
  await check('新增心愿','心愿')
  await touch(page,nav('/categories'))
  await touch(page,'.category-disclosure a')
  await check('添加到此分类','持有','电脑设备')
  await touch(page,nav('/'))
  await check('新增物品','持有')
  return {actions:result,unchanged:true}
}

async function panelReturn(page,name,simulate) {
  const detail = name==='detail'
  const query = detail ? '耳机' : '合成未匹配名称'
  const link = detail ? 'main a[href^="/items/"]:not([href="/items/new"])' : 'main a[href="/items/new"]'
  await page.fill(field,query)
  await page.wait('!!document.querySelector('+JSON.stringify(link)+')','link')
  await pause(300)
  assert.equal((await state(page)).active,'search')
  await reset(page)
  // Unlike a Chromium tap, activating a link without a pointerdown can leave the input focused.
  if (simulate) await page.ev('document.querySelector('+JSON.stringify(link)+').click()')
  else await touch(page,link)
  const close='dialog[open] header button[aria-label="'+(detail?'返回':'取消')+'"]'
  await page.wait('!!document.querySelector('+JSON.stringify(close)+')','panel')
  await pause(450)
  if (!detail) assert.equal(await page.ev('document.querySelector("input[aria-label=物品名称]").value'),query)
  await touch(page,close)
  await page.wait('!document.querySelector("dialog[open]")','close')
  await pause(520)
  const result=await state(page)
  browsing(result)
  assert.equal(result.value,query)
  assert(await page.ev('document.activeElement===document.querySelector('+JSON.stringify(link)+')'))
  return result
}
async function panels(page,add,snapshot) {
  await setup(page,375,'light')
  await add(page,'无线耳机','音频设备','earbuds',{containerPath:'书房'})
  await page.nav('/search')
  const start=await snapshot(page)
  const details=await panelReturn(page,'detail',true)
  const creation=await panelReturn(page,'new',true)
  const touchDetails=await panelReturn(page,'detail',false)
  const touchNew=await panelReturn(page,'new',false)
  assert.deepEqual(await snapshot(page),start)
  return {details,creation,touchDetails,touchNew}
}


async function transitions(page, add, out, reduce) {
  await setup(page,375,'light',reduce)
  const traces={}
  const sample=async (name, button, target, axis=3) => {
    const frames=traces[name]=await measure(page,button,target)
    stable(frames)
    const sizes=frames.map(f=>f.target[axis])
    assert.notEqual(sizes[0],sizes.at(-1),name+' did not change')
    const moving=sizes.some(n=>Math.abs(n-sizes[0])>1 && Math.abs(n-sizes.at(-1))>1)
    await writeFile(out+'/frames-'+(reduce?'reduce':'normal')+'.json', JSON.stringify(traces))
    assert.equal(moving,!reduce,name+' intermediate frames')
    assert.equal(sizes.at(-2),sizes.at(-1),name+' did not settle')
  }
  await add(page,'无线耳机','音频设备','earbuds',{containerPath:'书房'})
  await add(page,'随身相机','摄影摄像','camera',{purchasePriceCents:25800})
  assert(await page.ev('!document.documentElement.classList.contains("theme-shift")'), 'mount retained theme transition')
  traces.route=await measure(page,nav('/categories'),'.category-disclosure')
  stable(traces.route)
  const fold='main section:first-child button[aria-controls]'
  await sample('collapse',fold,'.category-disclosure')
  await sample('expand',fold,'.category-disclosure')
  await touch(page,nav('/items'))
  await sample('cardClose','.item-card-toggle','.item-card-details')
  await sample('cardOpen','.item-card-toggle','.item-card-details')
  await sample('segment','[aria-label=物品状态] button:nth-of-type(2)','.collection-status .segmented-indicator',0)
  await touch(page,'[aria-label=物品状态] button:first-of-type')
  const tool='button[aria-label=分类筛选]'
  await sample('filter',tool,'.filter-disclosure')
  await touch(page,tool)
  browsing(await state(page))
  await sample('search','.search-control label','.search-tools',2)
  await touch(page,cancel)
  await reset(page)
  await touch(page,grid,.5,.5,30)
  await touch(page,'button[aria-label=切换为网格视图]',.5,.5,30)
  await touch(page,grid)
  browsing(await state(page))
  assert(await page.ev(`document.querySelectorAll('[data-layout-id]').length===2 &&
    [...document.querySelectorAll('[data-layout-id]')].every(el=>getComputedStyle(el).transform==='none' && !el.getAnimations().length)`))
  return {frames:Object.fromEntries(Object.entries(traces).map(([k,v])=>[k,v.length])),stable:true,interrupted:true}
}

async function checkPanel(page,add,snapshot) {
  await setup(page,375,'light')
  await add(page,'无线耳机','音频设备','earbuds',{containerPath:'书房'})
  await page.nav('/items')
  const before=await snapshot(page)
  const link='[data-item-card] a'
  const frames=await measure(page,link,'.modal-sheet-panel')
  stable(frames)
  const ys=frames.filter(f=>f.target.length).map(f=>f.target[1])
  assert(ys.length>3 && ys[0]-ys.at(-1)>100 && ys.every((y,i)=>!i||y<=ys[i-1]+1))
  assert(frames.every(f=>f.rows[0][1]===frames[0].rows[0][1]))
  await pause(820)
  assert.equal(await page.ev('window.pruneTimers'),0)
  const click = name=>page.ev(`document.querySelector('dialog header button[aria-label="${name}"]').click()`)
  for (let i=0;i<3;i++) {
    await click('编辑')
    await page.wait('!!document.querySelector("[data-editing=true] input[aria-label=物品名称]")','edit')
    assert.equal(await page.ev('document.querySelector("[data-editing=true] input[aria-label=物品名称]").value'),'无线耳机')
    if (!i) {
      await page.fill('[data-editing=true] input[aria-label=物品名称]','测试草稿')
      await click('取消编辑')
      await page.wait('!!document.querySelector("dialog[aria-label=放弃此次修改？]")','discard guard')
      await page.click('放弃修改','dialog[aria-label=放弃此次修改？] button')
    } else await click('取消编辑')
    await page.wait('!!document.querySelector("[data-editing=false] button[aria-label=编辑]")','read mode')
  }
  await click('返回')
  await page.wait('!!document.querySelector(".modal-sheet[data-state=closing]")','closing')
  await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  await page.wait('!document.querySelector("dialog[open]") && document.body.style.overflow===""','release')
  assert.deepEqual(await snapshot(page),before)
  return {idleTimers:0,activations:3,backgroundStable:true,discarded:true,reducedDuringExit:true}
}

export async function verifyVisualMotion({test,add,modes,snapshot,out}) {
  for (const [theme,width] of modes) {
    const label=theme+width
    await test(label,page=>capture(page,label,theme,width,add,out))
  }
  await test('empty-actions',page=>emptyActions(page,snapshot))
  await test('input',page=>checkInput(page,add))
  await test('panels',page=>panels(page,add,snapshot))
  await test('motion',page=>transitions(page,add,out,false))
  await test('reduced',page=>transitions(page,add,out,true))
  await test('panel-interruption',page=>checkPanel(page,add,snapshot))
}
