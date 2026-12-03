/**
 * 后端 reset-link 仅支持 link/password 链接分享；邮箱/指定用户分享调用会 400。
 * 这里锁住按钮只在链接型分享上出现。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'NoteShareDialog.js'),
  'utf8'
);

describe('NoteShareDialog reset link', () => {
  test('renders reset action only for link-like shares', () => {
    expect(source).toContain("(share.access_type === 'link' || share.access_type === 'password')");
    expect(source).toContain('action.share.reset.');
  });

  test('reloads the list after reset instead of reading response.data', () => {
    expect(source).toContain('await loadExistingShares()');
  });
});
