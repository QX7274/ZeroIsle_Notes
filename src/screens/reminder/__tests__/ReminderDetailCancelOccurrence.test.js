/**
 * 重复提醒删除时曾提示“单次实例删除待后续联网”，用户只能取消整条。
 * 这里锁住“仅取消本次”走真实 cancel_occurrence 契约。
 */
const fs = require('fs');
const path = require('path');

const apiSource = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'services', 'api', 'reminderApi.js'),
  'utf8'
);
const screenSource = fs.readFileSync(
  path.join(__dirname, '..', 'ReminderDetailScreen.js'),
  'utf8'
);

describe('ReminderDetail cancel occurrence', () => {
  test('reminderApi exposes cancelOccurrence with the real endpoint and payload', () => {
    expect(apiSource).toContain('export const cancelOccurrence');
    expect(apiSource).toContain('API_ENDPOINTS.REMINDER.CANCEL_OCCURRENCE(id)');
    expect(apiSource).toContain("scope: 'this_instance'");
    // 后端读取 original_occurrence_date；cancellation_date 仅作兼容保留（AUD-D-001）
    expect(apiSource).toContain('original_occurrence_date: occurrenceDate');
    expect(apiSource).toContain('cancellation_date: occurrenceDate');
  });

  test('detail screen offers cancel-this-occurrence and calls it', () => {
    expect(screenSource).toContain('仅取消本次');
    expect(screenSource).toContain('reminderApi.cancelOccurrence(id');
  });

  test('removes the old unsupported placeholder copy', () => {
    expect(screenSource).not.toContain('单次实例删除待后续联网联调后继续完善');
  });
});
