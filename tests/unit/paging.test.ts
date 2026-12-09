import { describe, it, expect } from 'vitest';
import { PAGE_SIZE, limitSql, pageInfo, readPage } from '@/app/lib/admin/paging';

const params = (q: string) => new URLSearchParams(q);

describe('readPage', () => {
  it('is null when the caller did not ask for pages, so old callers get the full list', () => {
    expect(readPage(params('q=ravi'))).toBeNull();
  });

  it('works out the offset from the page number', () => {
    expect(readPage(params('page=3'))).toEqual({ page: 3, limit: PAGE_SIZE, offset: 2 * PAGE_SIZE });
  });

  it('treats a bad or negative page as page 1', () => {
    expect(readPage(params('page=abc'))!.page).toBe(1);
    expect(readPage(params('page=-4'))!.page).toBe(1);
  });

  it('caps the page size and ignores nonsense sizes', () => {
    expect(readPage(params('page=1&per=5000'))!.limit).toBe(100);
    expect(readPage(params('page=1&per=0'))!.limit).toBe(PAGE_SIZE);
    expect(readPage(params('page=1&per=40'))!.limit).toBe(40);
  });

  it('only ever puts whole numbers into the SQL', () => {
    expect(limitSql(readPage(params('page=2.7&per=10; DROP TABLE x'))!)).toBe(` LIMIT ${PAGE_SIZE} OFFSET ${PAGE_SIZE}`);
  });
});

describe('pageInfo', () => {
  it('counts pages, with at least one even when empty', () => {
    expect(pageInfo({ page: 1, limit: 25, offset: 0 }, 0).pages).toBe(1);
    expect(pageInfo({ page: 2, limit: 25, offset: 25 }, 51)).toEqual({ page: 2, per: 25, total: 51, pages: 3 });
  });
});
