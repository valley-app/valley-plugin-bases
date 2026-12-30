import * as React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMockValleyApi } from './harness'
import { parse } from 'yaml'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import { functionCatalog } from '../src/engine/values'
import { FormulaInput, callContext, completionContext, formulaProblem, signatureText, type FormulaProperty } from '../src/FormulaInput'

describe('function catalog', () => {
  it('lists globals and methods with their receiver and parameters, without the receiver parameter', () => {
    const catalog = functionCatalog()
    const find = (receiver: string | null, name: string) => catalog.find((entry) => entry.receiver === receiver && entry.name === name)
    expect(find(null, 'if')?.params.map((param) => [param.name, param.optional])).toEqual([['condition', false], ['then', false], ['else', true]])
    expect(find(null, 'escapeHTML')?.params).toEqual([{ name: 'input', types: ['String'], optional: false, variadic: false }])
    expect(find('Number', 'round')?.params).toEqual([{ name: 'digits', types: ['Number'], optional: true, variadic: false }])
    expect(find('String', 'containsAny')?.params).toEqual([{ name: 'values', types: ['String'], optional: false, variadic: true }])
    expect(find(null, 'containsAny')).toBeUndefined()
    expect(catalog).toBe(functionCatalog())
  })
})

describe('formula editor', () => {
  const setup = (initial = '', properties: FormulaProperty[] = PROPERTIES) => {
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' } })
    vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
      vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
      return () => {}
    })
    register(mock.api)
    const commits: string[] = []
    function Harness() {
      const [value, setValue] = React.useState(initial)
      const latest = React.useRef(value)
      latest.current = value
      return <FormulaInput value={value} onChange={setValue} onCommit={() => commits.push(latest.current)} properties={properties} label="Formula" />
    }
    render(<Harness />)
    const input = screen.getByRole('combobox', { name: 'Formula' }) as HTMLTextAreaElement
    const type = (value: string, caret = value.length) => {
      act(() => { input.focus() })
      fireEvent.change(input, { target: { value, selectionStart: caret, selectionEnd: caret } })
    }
    return { input, type, commits }
  }
  const PROPERTIES: FormulaProperty[] = [
    { expression: 'price', label: 'price', kind: 'note' },
    { expression: 'note["unit cost"]', label: 'unit cost', kind: 'note' },
    { expression: 'file.name', label: 'Name', kind: 'file' },
    { expression: 'formula.total', label: 'total', kind: 'formula' },
  ]

  it('finds the word being typed, method context after a dot, and nothing inside strings or numbers', () => {
    expect(completionContext('pri', 3)).toEqual({ from: 0, prefix: 'pri', member: null })
    expect(completionContext('price.ro', 8)).toEqual({ from: 6, prefix: 'ro', member: 'price' })
    expect(completionContext('"a b".', 6)).toEqual({ from: 6, prefix: '', member: '' })
    expect(completionContext('file.na', 7)).toEqual({ from: 5, prefix: 'na', member: 'file' })
    expect(completionContext('"pri', 4)).toBeNull()
    expect(completionContext('1.5', 3)).toBeNull()
    expect(completionContext('a + ', 4)).toBeNull()
  })

  it('finds the call around the caret and the argument being written', () => {
    expect(callContext('round(', 6)).toEqual({ name: 'round', method: false, argument: 0 })
    expect(callContext('price.round(2', 13)).toEqual({ name: 'round', method: true, argument: 0 })
    expect(callContext('if(a, max(1, 2), ', 17)).toEqual({ name: 'if', method: false, argument: 2 })
    expect(callContext('if(a, max(1, ', 13)).toEqual({ name: 'max', method: false, argument: 1 })
    expect(callContext('if("(,", ', 9)).toEqual({ name: 'if', method: false, argument: 1 })
    expect(callContext('[1, 2', 5)).toBeNull()
    expect(callContext('max(1)', 6)).toBeNull()
  })

  it('reports syntax errors and unknown functions, and nothing for valid formulas', () => {
    setup()
    expect(formulaProblem('')).toBeNull()
    expect(formulaProblem('price * 2')).toBeNull()
    expect(formulaProblem('price.round(2) + max(1, 2)')).toBeNull()
    expect(formulaProblem('price * (2')).toBe('This formula can’t be read. Check brackets, quotes and operators.')
    expect(formulaProblem('price.shout()')).toBe('Unknown function “shout”')
    expect(formulaProblem('round(price)')).toBe('Unknown function “round”')
    expect(signatureText(functionCatalog().find((entry) => entry.receiver === 'String' && entry.name === 'split')!)).toBe('String.split(separator, n?)')
  })

  it('suggests properties and global functions while typing and inserts the choice with Enter', async () => {
    const { input, type } = setup()
    type('m')
    const list = screen.getByRole('listbox', { name: 'Formula suggestions' })
    const labels = within(list).getAllByRole('option').map((option) => option.querySelector('.base-formula-suggestion-label')!.textContent)
    expect(labels).toEqual(['max', 'min'])
    expect(input.getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(within(list).getAllByRole('option')[1].getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input.value).toBe('min()')
    await waitFor(() => expect(input.selectionStart).toBe(4))
  })

  it('suggests methods after a dot with their signatures and properties after note., file. and formula.', () => {
    const { input, type } = setup()
    type('price.rou')
    const option = screen.getByRole('option', { name: /round/ })
    expect(option.textContent).toContain('Number.round(digits?)')
    fireEvent.mouseDown(option)
    expect(input.value).toBe('price.round()')
    type('file.na')
    expect(screen.getAllByRole('option').map((item) => item.querySelector('.base-formula-suggestion-label')!.textContent)).toEqual(['name'])
    type('formula.t')
    expect(screen.getByRole('option', { name: /total/ })).toBeTruthy()
    type('pr')
    fireEvent.keyDown(input, { key: 'Tab' })
    expect(input.value).toBe('price')
  })

  it('closes suggestions on Escape, inside strings, and shows the signature of the call being written', () => {
    const { input, type } = setup()
    type('ma')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    type('"ma')
    expect(screen.queryByRole('listbox')).toBeNull()
    type('price.round(')
    const hint = screen.getByRole('status')
    expect(hint.textContent).toContain('Number.round(digits?)')
    expect(hint.querySelector('.is-current')?.textContent).toBe('digits?')
  })

  it('marks an invalid formula, and commits the value on blur', () => {
    const { input, type, commits } = setup('price')
    type('price * (')
    expect(screen.getByRole('alert').textContent).toBe('This formula can’t be read. Check brackets, quotes and operators.')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    fireEvent.blur(input)
    expect(commits).toEqual(['price * ('])
  })

  it('shows a live validity line under the formula', () => {
    const { type } = setup('')
    expect(screen.queryByText('Valid formula')).toBeNull()
    type('price * 2')
    expect(screen.getByText('Valid formula').getAttribute('role')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    type('price * (')
    expect(screen.queryByText('Valid formula')).toBeNull()
    expect(screen.getByRole('alert').textContent).toBe('This formula can’t be read. Check brackets, quotes and operators.')
    type('2 ** 3')
    expect(screen.getByRole('alert').textContent).toBe('Unsupported operator **: use pow(), as in 2.pow(10)')
    type('price.round(1)')
    expect(screen.getByText('Valid formula')).toBeTruthy()
    type('   ')
    expect(screen.queryByText('Valid formula')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe.each(['standalone', 'embed', 'code block'] as const)('formula editor in a base (%s)', (place) => {
  it('edits a formula with completion and saves it into the base source', async () => {
    const source = 'formulas:\n  total: price * 2\nviews:\n  - type: table\n    name: Table\n    order: [file.name, price, formula.total]\n'
    const files: Record<string, string> = { 'A.md': '---\nprice: 3\n---\n' }
    if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n\nAfter äöü\n`
    else files['Plan.base'] = source
    if (place === 'embed') files['Note.md'] = '![[Plan.base#Table]]\n'
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files, indexEntries: [{ relPath: 'A.md', title: 'A', kind: 'note' as const, mtimeMs: 1, frontmatter: { price: 3 } }] })
    vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
      vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
      return () => {}
    })
    vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, _target, options) => new Promise((resolve) => {
      const panel = render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close })}</div>)
      function close() { queueMicrotask(() => panel.unmount()); resolve() }
    }))
    register(mock.api)
    render(place === 'standalone' ? <BaseEditor relPath="Plan.base" /> : place === 'embed' ? <BaseEditor relPath="Plan.base" thisPath="Note.md" viewName="Table" /> : <BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={source} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Properties' }))
    const row = await waitFor(() => screen.getAllByText('total').map((node) => node.closest<HTMLElement>('.base-property-row')).find(Boolean)!)
    fireEvent.click(within(row).getByRole('button', { name: 'Edit property' }))
    const input = await screen.findByRole('combobox', { name: 'Formula' }) as HTMLTextAreaElement
    act(() => { input.focus() })
    fireEvent.change(input, { target: { value: 'price.ro', selectionStart: 8, selectionEnd: 8 } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input.value).toBe('price.round()')
    fireEvent.change(input, { target: { value: 'price.round(1) * 2', selectionStart: 18, selectionEnd: 18 } })
    fireEvent.blur(input)
    const path = place === 'code block' ? 'Note.md' : 'Plan.base'
    await waitFor(async () => {
      const content = await mock.api.realm.readFile(path)
      expect(parse(place === 'code block' ? /```base\n([\s\S]*?)```/.exec(content)![1] : content).formulas.total).toBe('price.round(1) * 2')
    })
  })
})
