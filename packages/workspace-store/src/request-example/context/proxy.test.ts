import { describe, expect, it } from 'vitest'

import { getActiveProxyUrl, getDefaultProxyUrl } from './proxy'

describe('getDefaultProxyUrl', () => {
  it('does not select a hosted proxy for web layout', () => {
    expect(getDefaultProxyUrl('web')).toBe(null)
  })

  it('returns null for other layout', () => {
    expect(getDefaultProxyUrl('other')).toBe(null)
  })
})

describe('getActiveProxyUrl', () => {
  it('returns the active proxy url if it is set', () => {
    expect(getActiveProxyUrl('https://proxy.example.com', 'web')).toBe('https://proxy.example.com')
  })

  it('returns the default proxy url if the active proxy url is not set', () => {
    expect(getActiveProxyUrl(undefined, 'web')).toBe(null)
  })

  it('returns the null if the active proxy url is set to null', () => {
    expect(getActiveProxyUrl(null, 'web')).toBe(null)
  })
})
