/**
 * 重复提醒必须支持「仅取消本次」，而不是只能整条删除。
 * 后端 cancel action 早已存在：POST /reminders/reminders/{id}/cancel/
 */
const fs = require('fs');
const path = require('path');

const detailSource = fs.readFileSync(
  path.join(__dirname, '..', 'ReminderDetailScreen.js'),
  'utf8'
);
const apiSource = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'services', 'api', 'reminderApi.js'),
  'utf8'
);

describe('ReminderDetailScreen cancel occurrence', () => {
  test('the API exposes cancelOccurrence against the real cancel action', () => {
    expect(apiSource).toContain('export const cancelOccurrence');
    expect(apiSource).toContain('API_ENDPOINTS.REMINDER.CANCEL_OCCURRENCE(id)');
    expect(apiSource).toContain("scope: 'this_instance'");
  });

  test('the detail screen offers cancel-one-instance for repeating reminders', () => {
    expect(detailSource).toContain("text: '仅取消本次'");
    expect(detailSource).toContain('reminderApi.cancelOccurrence(id');
    expect(detailSource).not.toContain('单次实例删除待后续联网联调后继续完善');
  });
});
