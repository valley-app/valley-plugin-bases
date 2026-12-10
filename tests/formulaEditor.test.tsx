import { describe, expect, it } from 'vitest'
import { functionCatalog } from '../src/engine/values'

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
