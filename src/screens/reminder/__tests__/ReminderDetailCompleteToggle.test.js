/**
 * 详情页完成状态必须可双向切换：
 * - 未完成 → completeReminder
 * - 已完成 → reopenReminder
 * 之前这里直接提示“暂不支持撤销”，而后端 reopen action 早已存在。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'ReminderDetailScreen.js'),
  'utf8'
);

describe('ReminderDetailScreen complete toggle', () => {
  test('uses the real complete endpoint when marking done', () => {
    expect(source).toContain('reminderApi.completeReminder(id');
  });

  test('uses reopen instead of rejecting the undo action', () => {
    expect(source).toContain('reminderApi.reopenReminder(id');
    expect(source).not.toContain('当前阶段暂不支持在详情页撤销完成状态');
  });

  test('syncs the server response back into redux', () => {
    expect(source).toContain('...response.data');
  });
});
