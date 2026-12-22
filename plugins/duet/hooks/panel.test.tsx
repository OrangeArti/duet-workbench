// Run with: claude plugin test plugins/duet
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// The mod types carry no host timers; the test runner has them.
declare const setTimeout: (fn: (value?: unknown) => void, ms: number) => unknown

const PANE = {
  plugin: 'duet',
  component: 'Pane',
  requestId: 'duet',
  props: {
    title: 'Duet Workbench',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const JOB = {
  id: 'task-1',
  kind: 'task',
  status: 'running',
  title: 'Fix login',
  model: 'gpt-6-luna',
  effort: null,
  write: false,
  elapsed: '3s',
  progressPreview: ['reading files'],
  tokens: 12345,
}

// Stands for the runtime: answers by subcommand and records every call.
const fakeRuntime = (on: Parameters<TestBody>[1], override: Record<string, unknown> = {}) => {
  const calls: { args: string[]; stdin?: string }[] = []
  // Codex status, the model list and the limits share one broker: a call made while the other is still open overlaps.
  let openCodexCalls = 0
  let overlaps = 0
  on('session.root', () => ({ value: '/proj' }))
  const opened: unknown[] = []
  // A test that seeds the store answers it itself.
  if (!override.ownStore) {
    mock.store(on)
  }
  on('ui.open', (_, e) => (opened.push(e.placement), { value: { isPlaced: true } }))
  on('process.run', async (_, e) => {
    const args = e.argv.slice(2)
    calls.push({ args: [...args], stdin: e.init?.stdin })
    if (['setup', 'models', 'limits'].includes(args[0] ?? '')) {
      overlaps += openCodexCalls
      openCodexCalls += 1
      await new Promise(resolve => setTimeout(resolve, 5))
      openCodexCalls -= 1
    }
    const access = args[args.indexOf('--access') + 1]
    const answers: Record<string, unknown> = {
      status: { running: [JOB], latestFinished: null, recent: [] },
      // As the runtime: Auto access gives write to a task that changes files.
      shape: { prompt: `Goal: ${e.init?.stdin}\n\nDone when: it works.`, write: access === 'write' || (access === 'auto' && /fix/.test(e.init?.stdin ?? '')) },
      task: { jobId: 'task-1' },
      limits: { limits: [{ label: 'Session', leftPercent: 92, resetsAt: null }, { label: 'Week', leftPercent: 8, resetsAt: null }] },
    }
    Object.assign(answers, override)
    // A plain-text answer can be set per subcommand as `<name>:text`, as a run's result.
    const text = override[`${args[0]}:text`]
    const stdout = args.includes('--json') ? JSON.stringify(answers[args[0] ?? ''] ?? {}) : typeof text === 'string' ? text : `ran ${args[0]}`

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  return Object.assign(calls, { opened, overlaps: () => overlaps })
}

test('a task is composed, previewed and sent on stdin, never in argv', async ($, on) => {
  const calls = fakeRuntime(on)
  on('model.complete', () => ({ value: { isAnswered: true, text: ' Fix the\nlogin ', usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }))

  for (const surface of ['terminal', 'desktop'] as const) {
    calls.length = 0
    const ui = await $.ui.mount({ ...PANE, surface })
    // Shape prompt is off until asked for; the form outlives the mount, so it is ticked once.
    if (surface === 'terminal') {
      await ui.press({ key: 'settings' })
      await ui.press({ key: 'shape' })
      await ui.press({ key: 'settings' })
    }

    await ui.input({ key: 'task', text: 'fix the login; rm -rf /', kind: 'change' })
    await ui.press({ key: 'preview' })
    const shaped = String((await ui.find({ type: 'Input', key: 'prompt' }))?.props.value)
    expect(shaped).toMatch(/^Goal: fix the login/)
    // The preview stands in for the task field: one field, one Send button.
    expect(await ui.find({ type: 'Input', key: 'task' })).toBeUndefined()
    expect(await ui.findAll({ type: 'Button', text: /send/i })).toHaveLength(1)

    await ui.press({ key: 'delegate' })
    const task = calls.find(call => call.args[0] === 'task')
    expect(task?.stdin).toMatch(/^Goal: fix the login; rm -rf \//)
    // Access is Auto by default: "fix …" changes files, so the run gets write access.
    // With Shape prompt on, the run also gets a short name, passed as one argv value.
    expect(task?.args).toEqual(['task', '--background', '--write', '--title', 'Fix the login', '--json', '--cwd', '/proj'])

    // The job shows with its last activity line and can be cancelled.
    expect((await ui.find({ type: 'Text', text: /Fix login/ }))?.text).toBe('Fix login')
    await ui.press({ key: 'task-1:cancel' })
    expect(calls.some(call => call.args.join(' ') === 'cancel task-1 --cwd /proj')).toBe(true)
    // The card it opened has the pane to itself; Close brings the form back.
    await ui.press({ key: 'out-close' })
    await ui.unmount()
  }
})

test('Continue is a tick box that can be undone and leaves access on Auto; History shows the thread', async ($, on) => {
  const calls = fakeRuntime(on, {
    status: {
      running: [],
      latestFinished: { ...JOB, id: 'task-2', status: 'completed', write: true, threadId: 'th-1' },
      recent: [{ ...JOB, id: 'task-1', status: 'completed', threadId: 'th-1' }],
    },
  })
  const filled: unknown[] = []
  on('prompt.fill', (_, e) => (filled.push({ text: e.text, mode: e.mode }), { isFilled: true }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })

  expect(await ui.find({ key: 'resume' })).toBeUndefined()
  await ui.press({ key: 'task-2:continue' })
  expect((await ui.find({ type: 'Button', key: 'resume' }))?.text).toBe('☑ Same Codex thread')
  // The earlier run wrote, yet a question in the same thread runs read-only.
  expect((await ui.find({ type: 'Select', key: 'access' }))?.props.value).toBe('auto')
  await ui.input({ key: 'task', text: 'why does login fail' })
  expect(calls.find(call => call.args[0] === 'task')?.args.join(' ')).toBe('task --background --resume-last --json --cwd /proj')

  // Unticked, the tick box stays and the run is a fresh thread.
  calls.length = 0
  await ui.press({ key: 'task-2:continue' })
  await ui.press({ key: 'resume' })
  expect((await ui.find({ type: 'Button', key: 'resume' }))?.text).toBe('☐ Same Codex thread')
  expect(await ui.find({ text: /Fresh thread/ })).toBeDefined()
  await ui.input({ key: 'task', text: 'why does login fail' })
  expect(calls.find(call => call.args[0] === 'task')?.args).not.toContain('--resume-last')

  // A reference to the run goes into Claude's prompt box, unsent.
  await ui.press({ key: 'task-2:ask' })
  expect(filled).toEqual([{ text: 'About Codex run task-2 (“Fix login”): ', mode: 'append' }])

  // Deleting asks first; Confirm removes the run.
  await ui.press({ key: 'task-1:forget' })
  expect((await ui.find({ type: 'Text', text: /^Delete “Fix login”\?$/ }))?.text).toBe('Delete “Fix login”?')
  expect(calls.some(call => call.args[0] === 'forget')).toBe(false)
  await ui.press({ key: 'confirm' })
  expect(calls.some(call => call.args.join(' ') === 'forget task-1 --cwd /proj')).toBe(true)
  await ui.press({ key: 'out-close' })

  // Two runs share the thread, so its whole conversation can be opened.
  await ui.press({ key: 'task-2:history' })
  expect(calls.some(call => call.args.join(' ') === 'history task-2 --cwd /proj')).toBe(true)
  await ui.unmount()
})

test('minimized on the desktop the pane is a glance with no controls', async ($, on) => {
  fakeRuntime(on)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'widget', anchoredEdges: [] }, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /rules mirror/ }))?.text).toMatch(/rules mirror/)
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  await ui.unmount()
})

test('Enter in the task field sends it; Refresh re-reads the header', async ($, on) => {
  const calls = fakeRuntime(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.input({ key: 'task', text: 'why does login fail' })
  const task = calls.find(call => call.args[0] === 'task')
  // Shape prompt is off by default: the task goes as written and no name is made for it.
  expect(task?.stdin).toBe('why does login fail')
  expect(task?.args).not.toContain('--title')
  expect(calls.find(call => call.args[0] === 'shape')?.args.join(' ')).toMatch(/--type auto --access auto/)
  // A question stays read-only under Auto.
  expect(task?.args).not.toContain('--write')

  // Read-only chosen by hand holds even for a task that would change files.
  calls.length = 0
  await ui.select({ key: 'access', value: 'read' })
  await ui.input({ key: 'task', text: 'fix the login' })
  // Nothing to shape and nothing to decide: the runtime is not asked.
  expect(calls.find(call => call.args[0] === 'shape')).toBeUndefined()
  expect(calls.find(call => call.args[0] === 'task')?.args).not.toContain('--write')

  // A run that is still going has no Result button: it has nothing to show yet.
  expect(await ui.find({ type: 'Button', key: 'task-1:result' })).toBeUndefined()

  expect(calls.some(call => call.args[0] === 'setup')).toBe(false)
  await ui.press({ key: 'refresh' })
  expect(calls.some(call => call.args[0] === 'setup')).toBe(true)

  // Limits left as bars with a percent; tokens spent on the run's row.
  expect(await ui.find({ text: /Session · 92% left/ })).toBeDefined()
  expect(await ui.find({ text: /Week · 8% left/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /12\.3k tokens/ }))?.text).toMatch(/running .* 12\.3k tokens/)
  expect(await ui.find({ type: 'Button', text: /Delegate|Mini/ })).toBeUndefined()
  await ui.unmount()
})

test('the panel asks Codex for status, models and limits one after the other', async ($, on) => {
  const calls = fakeRuntime(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })

  const names = calls.map(call => call.args[0])
  expect(names).toContain('setup')
  expect(names).toContain('models')
  expect(names).toContain('limits')
  // The shared Codex broker serves one request at a time; an overlap starts a second app server.
  expect(calls.overlaps()).toBe(0)
  await ui.unmount()
})

test('the logo is a picture in the terminal and a vector in the desktop app', async ($, on) => {
  fakeRuntime(on)
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await term.find({ type: 'Image', key: 'logo' })).toBeDefined()
  // The desktop table also names Image: picking by `'Image' in ui` drew nothing there.
  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await desk.find({ type: 'Svg' }))?.props.alt).toBe('Duet Workbench')
  expect(await desk.find({ type: 'Image' })).toBeUndefined()
})

test('the Codex runs box folds to its header and keeps a running count', async ($, on) => {
  fakeRuntime(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Button', key: 'task-1:cancel' })).toBeDefined()

  await ui.press({ key: 'runs-fold' })
  expect(await ui.find({ type: 'Button', key: 'task-1:cancel' })).toBeUndefined()
  expect((await ui.find({ type: 'Button', key: 'runs-fold' }))?.text).toBe('▸ Codex runs · 1')
  expect(await ui.find({ type: 'Text', text: /1 running/ })).toBeDefined()

  await ui.press({ key: 'runs-fold' })
  expect(await ui.find({ type: 'Button', key: 'task-1:cancel' })).toBeDefined()
})

test('Result shows on a finished run, in its own card that closes', async ($, on) => {
  fakeRuntime(on, { status: { running: [], latestFinished: null, recent: [{ ...JOB, status: 'completed' }] }, 'result:text': 'line\n'.repeat(60) })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })

  await ui.press({ key: 'task-1:result' })
  expect((await ui.find({ type: 'Text', text: /^Result task-1/ }))?.text).toBe('Result task-1')
  // Reading mode: the card is alone under the header, so its ends are the pane's ends.
  expect(await ui.find({ type: 'Input', key: 'task' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'task-1:result' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'refresh' })).toBeDefined()
  // Both ends of the card can close it and jump to the other end.
  expect(await ui.find({ type: 'Button', key: 'out-bottom' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'top' })).toBeDefined()
  await ui.press({ key: 'out-close-end' })
  expect(await ui.find({ type: 'Text', text: /^Result task-1/ })).toBeUndefined()
  await ui.press({ key: 'task-1:result' })
  await ui.press({ key: 'out-close' })
  expect(await ui.find({ type: 'Text', text: /^Result task-1/ })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'top' })).toBeUndefined()
  expect(await ui.find({ type: 'Input', key: 'task' })).toBeDefined()
  await ui.unmount()
})

test('a short result that fits the pane stays above the rest of the panel', async ($, on) => {
  fakeRuntime(on, { status: { running: [], latestFinished: null, recent: [{ ...JOB, status: 'completed' }] }, 'result:text': 'Done: 2 files.' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })

  await ui.press({ key: 'task-1:result' })
  expect((await ui.find({ type: 'Text', text: /^Result task-1/ }))?.text).toBe('Result task-1')
  expect(await ui.find({ type: 'Input', key: 'task' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'task-1:result' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'out-bottom' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'top' })).toBeUndefined()
  await ui.press({ key: 'out-close' })
  expect(await ui.find({ type: 'Text', text: /^Result task-1/ })).toBeUndefined()
  await ui.unmount()
})

test('From Claude\'s prompt moves the dictated text into the task field and clears the box', async ($, on) => {
  fakeRuntime(on)
  let box = 'why does login fail'
  const filled: string[] = []
  on('prompt.read', () => ({ value: { text: box, cursor: box.length } }))
  on('prompt.fill', (_, e) => (filled.push(e.text), (box = e.text), { isFilled: true }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  // What was already typed in the task field stays; the box's text is added after it.
  await ui.input({ key: 'task', text: 'look at auth', kind: 'change' })
  await ui.press({ key: 'from-prompt' })
  expect((await ui.find({ type: 'Input', key: 'task' }))?.props.value).toBe('look at auth\nwhy does login fail')
  expect(filled).toEqual([''])

  // An empty box says so and clears nothing.
  await ui.press({ key: 'from-prompt' })
  expect(await ui.find({ type: 'Text', text: /prompt box is empty/ })).toBeDefined()
  // A short notice has no text to read, so the form stays.
  expect(await ui.find({ type: 'Input', key: 'task' })).toBeDefined()
  expect(filled).toEqual([''])
  await ui.unmount()
})

test('the right-click menu puts the selection into the task field and sends nothing', async ($, on) => {
  const calls = fakeRuntime(on)
  const menu = { plugin: 'duet', component: 'ContextMenu', requestId: 'menu-1', surface: 'desktop' } as const
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'task', text: 'look at this:', kind: 'change' })

  const onText = await $.ui.mount({ ...menu, props: { selection: { text: 'TypeError in login.ts' } } })
  await onText.press({ key: 'duet-add' })
  expect((await ui.find({ type: 'Input', key: 'task' }))?.props.value).toBe('look at this:\nTypeError in login.ts')
  expect(calls.some(call => call.args[0] === 'task')).toBe(false)
  await onText.unmount()

  // With a preview open the text joins the previewed prompt, which keeps its edits.
  await ui.press({ key: 'preview' })
  await ui.input({ key: 'prompt', text: 'edited', kind: 'change' })
  const onCode = await $.ui.mount({ ...menu, props: { code: { text: 'login()', isBlock: false } } })
  await onCode.press({ key: 'duet-add' })
  expect((await ui.find({ type: 'Input', key: 'prompt' }))?.props.value).toBe('edited\nlogin()')
  await onCode.unmount()

  // Nothing under the pointer: no row of ours.
  const onNothing = await $.ui.mount({ ...menu, props: {} })
  expect(await onNothing.find({ key: 'duet-add' })).toBeUndefined()
  await onNothing.unmount()
  await ui.unmount()
})

test('a finished run raises one system notification, only in the session that sent it', async ($, on) => {
  const status: Record<string, unknown> = { running: [], latestFinished: null, recent: [] }
  fakeRuntime(on, { status })
  const notes: unknown[] = []
  on('ui.notify', (_, e) => (notes.push([e.text, e.key]), { value: { isSent: true, channel: 'client' } }))
  on('session.id', () => ({ value: 'here' }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'task', text: 'why does login fail' })
  const runs = (state: string) => [
    { ...JOB, status: state },
    { ...JOB, id: 'task-8', title: 'Delegated here', status: state, sessionId: 'here' },
    { ...JOB, id: 'task-9', title: 'Another window', status: state, sessionId: 'elsewhere' },
  ]
  status.running = runs('running')
  await ui.press({ key: 'refresh' })
  expect(notes).toEqual([])
  status.running = []
  status.recent = runs('completed')
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'refresh' })
  expect(notes).toEqual([['completed: Fix login', 'run'], ['completed: Delegated here', 'run']])
  await ui.unmount()
})

test('the panel shrinks after Send only when that is ticked, and never in the terminal', async ($, on) => {
  const { opened } = fakeRuntime(on)
  on('ui.close', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const flip = async (key: string) => {
    await ui.press({ key: 'settings' })
    await ui.press({ key })
    await ui.press({ key: 'settings' })
  }
  await ui.input({ key: 'task', text: 'why does login fail' })
  expect(opened).toEqual([])

  await flip('mini')
  await ui.input({ key: 'task', text: 'why does login fail' })
  expect(opened).toEqual(['widget'])
  // A run whose result shows in the panel keeps the panel.
  await flip('background')
  await ui.input({ key: 'task', text: 'why does login fail' })
  await flip('background')
  await ui.unmount()

  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await term.press({ key: 'settings' })
  expect(await term.find({ key: 'notify' })).toBeDefined()
  expect(await term.find({ key: 'mini' })).toBeUndefined()
  await term.press({ key: 'settings' })
  await term.input({ key: 'task', text: 'why does login fail' })
  expect(opened).toEqual(['widget'])
  await term.unmount()
})

test('settings live on their own screen, and are kept for later sessions', async ($, on) => {
  fakeRuntime(on, { ownStore: true })
  on('command.register', () => ({ value: { command: 'duet' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const stored: unknown[] = []
  on('store.get', () => ({ value: { shape: true, mini: 'yes', stray: true } }))
  on('store.set', (_, e) => (stored.push(e.value), { value: undefined }))
  mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The working panel carries no tick boxes.
  expect(await ui.find({ type: 'Button', text: /^[☑☐]/ })).toBeUndefined()

  await ui.press({ key: 'settings' })
  expect(await ui.find({ type: 'Input', key: 'task' })).toBeUndefined()
  // What was saved is back; a value of the wrong kind falls to the default.
  expect((await ui.find({ key: 'shape' }))?.text).toBe('☑ Shape prompt')
  expect((await ui.find({ key: 'mini' }))?.text).toBe('☐ Shrink panel while Codex works')
  await ui.press({ key: 'notify' })
  expect((await ui.find({ key: 'notify' }))?.text).toBe('☐ System notification')
  expect(stored).toEqual([{ shape: true, background: true, notify: false, mini: false }])

  await ui.press({ key: 'settings' })
  expect(await ui.find({ type: 'Input', key: 'task' })).toBeDefined()
  await ui.unmount()
})

test('every control explains itself on hover in the desktop app, and the terminal draws no hints', async ($, on) => {
  fakeRuntime(on, { status: { running: [], latestFinished: { ...JOB, status: 'completed', threadId: 'thr-1', worktree: { state: 'pending' } }, recent: [] } })
  const hintOf = async (ui: { find: (query: { key: string }) => Promise<{ props: unknown } | undefined> }, id: string) => JSON.stringify((await ui.find({ key: `hint:${id}` }))?.props ?? '')

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  for (const [id, words] of [['type:diagnose', /root cause/], ['task', /Enter sends/], ['model', /Compare the models/], ['access', /worktree/], ['from-prompt', /Nothing is sent/], ['task-1:apply', /staged/], ['task-1:forget', /Asks first/], ['doctor', /Changes nothing/], ['refresh', /again/], ['preview', /turn on Shape prompt/]] as const) {
    expect(await hintOf(ui, id), id).toMatch(words)
  }
  // Only Preview's text depends on a setting; any other hint with it means one is missing from the list.
  const all = await ui.findAll({ type: 'Client' })
  expect(all.filter(card => /turn on Shape prompt/.test(JSON.stringify(card.props))).map(card => card.key)).toEqual(['hint:preview'])

  await ui.press({ key: 'settings' })
  await ui.press({ key: 'shape' })
  await ui.press({ key: 'settings' })
  expect(await hintOf(ui, 'preview')).toMatch(/rewritten by Shape prompt/)
  await ui.unmount()

  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await term.find({ key: 'hint:delegate' })).toBeUndefined()
  await term.unmount()
})
test('in the desktop app the control used last is let go two rows away from it, so scrolling is not pulled back', async ($, on) => {
  fakeRuntime(on)
  on('ui.focus', { plugin: '*' }, () => ({}))
  on('ui.scroll', () => ({}))
  const site = { component: 'Pane', requestId: 'duet', origin: { kind: 'person' } } as const
  const scroll = (by: number) => $.ui.scroll({ ...site, by, offset: by, bodyRows: 40, contentRows: 60 })
  for (const [surface, after] of [['terminal', 'task'], ['desktop', 'task~1']] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await $.ui.focus({ ...site, plugin: 'duet', element: 'task' })
    await scroll(1)
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'task' }), surface).toBeDefined()
    await $.ui.focus({ ...site, plugin: 'duet', element: 'task' })
    await scroll(1)
    await scroll(1)
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: after }), surface).toBeDefined()
    await ui.unmount()
  }
})

test('a hint waits half a second, and works again on the next hover', async ($, on) => {
  fakeRuntime(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const card = { in: 'hint:doctor' }
  const isDrawn = async () => (await ui.findAll({ type: 'Text', text: /Changes nothing/, ...card })).length > 0
  for (let hover = 1; hover <= 4; hover++) {
    await ui.resize({ columns: 24, rows: 1, ...card })
    await ui.advance(400)
    expect(await isDrawn(), `hover ${hover}, early`).toBe(false)
    await ui.advance(200)
    expect(await isDrawn(), `hover ${hover}`).toBe(true)
    await ui.resize({ columns: 0, rows: 0, ...card })
    expect(await isDrawn(), `hover ${hover}, left`).toBe(false)
  }
  await ui.unmount()
})

test('buttons keep their own size, and hints stay inside the panel at any width', async ($, on) => {
  fakeRuntime(on, { status: { running: [], latestFinished: { ...JOB, status: 'completed', threadId: 'thr-1' }, recent: [{ ...JOB, id: 'task-2', status: 'completed', threadId: 'thr-1' }] } })
  // Widths the desktop app drew, in cells, measured on a screenshot (one cell is 17.6 of its pixels).
  const MEASURED: Record<string, number> = {
    auto: 6.3, implement: 10.5, diagnose: 9.6, review: 8, research: 9.5, audit: 12.1, model: 14.8, effort: 9.8, access: 8, delegate: 8.4,
    preview: 14.3, 'from-prompt': 20.7, result: 7.3, continue: 9.3, history: 8, open: 13.5, ask: 9.7, forget: 4,
  }
  type Drawn = { props: { key?: string; gap?: unknown; width?: unknown; left?: unknown; position?: unknown }; children?: Drawn[] }
  for (let bodyColumns = 40; bodyColumns <= 120; bodyColumns += 1) {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns } })
    await ui.press({ key: 'refresh' })
    const boxes = await ui.findAll({ type: 'Box' }) as unknown as Drawn[]
    const rows = boxes.filter(box => (box.children ?? []).length > 0 && box.children?.every(child => (child.props?.key?.split(':').pop() ?? '') in MEASURED && child.props.key?.startsWith('tip:')))
    expect(rows.flatMap(row => row.children ?? []).length).toBeGreaterThan(Object.keys(MEASURED).length)
    for (const row of rows) {
      let x = 0
      for (const control of row.children ?? []) {
        const [, ...id] = control.props.key?.split(':') ?? []
        const name = `${id.join(':')} at ${bodyColumns}`
        // Measured: a section leaves 3.6 cells to the panel's edges, a run's tree marks take 4.3 more.
        const inner = bodyColumns - 3.6 - (id[0]?.startsWith('task-') ? 4.3 : 0)
        const card = control.children?.find(child => child.props?.position === 'absolute')
        const left = x + Number(card?.props.left)
        expect(control.props.width, name).toBeUndefined()
        expect(left, name).toBeGreaterThanOrEqual(-1)
        expect(left + Number(card?.props.width), name).toBeLessThanOrEqual(inner)
        x += MEASURED[id.at(-1) ?? ''] ?? 0
        expect(x, name).toBeLessThanOrEqual(inner)
        x += row.props.gap === 'md' ? 1.85 : 1.36
      }
    }
    await ui.unmount()
  }
})

test('a hint is placed by half cells only where Claude Code takes them', async ($, on) => {
  fakeRuntime(on)
  mock.clock(on)
  let version = ''
  on('session.version', () => ({ value: { version } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'duet' } }))
  for (const [engine, bottom] of [['2.1.330', 2], ['2.1.331', 1.5], ['2.2.0', 1.5]] as const) {
    version = engine
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const tip = await ui.find({ key: 'tip:doctor' }) as unknown as { children: { props: { bottom?: number } }[] }
    expect(tip.children.at(-1)?.props.bottom, engine).toBe(bottom)
    await ui.unmount()
  }
})
