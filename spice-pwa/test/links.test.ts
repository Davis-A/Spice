// Port of LinksTest.kt.
import { describe, expect, it } from 'vitest'
import { itemSubtitle } from '../src/ui/common/components'
import { findLinks, linkHost, shortenLinks } from '../src/ui/common/links'

const urls = (t: string) => findLinks(t).map((l) => l.url)
const spans = (t: string) => findLinks(t).map((l) => t.slice(l.start, l.end))

describe('Links', () => {
  it('finds http, https and www', () => {
    expect(urls('Woolies https://www.woolworths.com.au/shop/productdetails/1234/souvlaki-bread or http://coles.com.au/x or www.aldi.com.au'))
      .toEqual(['https://www.woolworths.com.au/shop/productdetails/1234/souvlaki-bread', 'http://coles.com.au/x', 'https://www.aldi.com.au'])
  })

  it('sentence punctuation after an address is not part of it', () => {
    expect(spans('See https://a.com/x.')).toEqual(['https://a.com/x'])
    expect(spans('(https://a.com/x), then')).toEqual(['https://a.com/x'])
    expect(spans('"https://a.com/x"!')).toEqual(['https://a.com/x'])
    expect(spans('(https://en.wikipedia.org/wiki/Pita_(bread))')).toEqual(['https://en.wikipedia.org/wiki/Pita_(bread)'])
    expect(spans('https://a.com/?q=1&b=2#top')).toEqual(['https://a.com/?q=1&b=2#top'])
  })

  it('not addresses', () => {
    expect(urls('2 packs, the soft ones. e.g. www. or https:// or ftp://x.com')).toEqual([])
    expect(urls('mailto:a@b.com wwwx.com')).toEqual([])
  })

  it('host is the site', () => {
    expect(findLinks('https://www.woolworths.com.au/a WWW.Coles.com.au http://u:p@shop.example.com:8080/x').map((l) => linkHost(l.url)))
      .toEqual(['woolworths.com.au', 'coles.com.au', 'shop.example.com'])
  })

  it('shorten shows just the site', () => {
    expect(shortenLinks('the soft ones https://www.woolworths.com.au/shop/productdetails/1234/x, or https://www.coles.com.au/product/y.'))
      .toBe('the soft ones woolworths.com.au, or coles.com.au.')
    expect(shortenLinks('no links here')).toBe('no links here')
    expect(itemSubtitle('1 pack', 'https://www.woolworths.com.au/shop/1')).toBe('1 pack - woolworths.com.au')
  })
})
