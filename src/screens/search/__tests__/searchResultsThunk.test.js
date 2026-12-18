/**
 * AUD-C-004：搜索结果页必须 dispatch 真实 search thunk 并 unwrap，
 * 不能把 {type:'search/search'} 当普通 action 后调 .unwrap()。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', 'SearchResultsScreen.js'), 'utf8');

describe('search results thunk contract (AUD-C-004)', () => {
  test('使用真实 search thunk 并读取 {results}', () => {
    expect(source).toMatch(
      /import \{[^}]*\bsearch\b[^}]*\} from '\.\.\/\.\.\/redux\/slices\/searchSlice'/,
    );
    expect(source).not.toContain("type: 'search/search'");
    expect(source).toContain('dispatch(search({');
    expect(source).toContain('.unwrap()');
    expect(source).toContain('payload?.results');
  });
});
