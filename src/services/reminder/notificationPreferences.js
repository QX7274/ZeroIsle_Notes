/**
 * 把设置页的提醒通知偏好翻译成调度策略。
 * 纯函数便于测试；读取 Redux 的部分保持惰性，避免 store <-> slice 循环依赖。
 */

const toMinutes = (value) => {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.getHours() * 60 + date.getMinutes();
};

const isWithinQuietHours = (at, start, end) => {
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  if (startMinutes === null || endMinutes === null) {
    return false;
  }
  const current = toMinutes(at);
  if (current === null) {
    return false;
  }
  if (startMinutes === endMinutes) {
    return false;
  }
  if (startMinutes < endMinutes) {
    return current >= startMinutes && current < endMinutes;
  }
  // 跨天，如 22:00 - 07:00
  return current >= startMinutes || current < endMinutes;
};

export const resolveReminderNotificationPolicy = (settings = {}, at = new Date()) => {
  const masterEnabled =
    settings.notificationEnabled !== false && settings.notifications !== false;
  if (!masterEnabled) {
    return { schedule: false, silent: false, priority: 'medium', reason: 'notifications_disabled' };
  }
  if (settings.reminderNotification === false) {
    return { schedule: false, silent: false, priority: 'medium', reason: 'reminder_disabled' };
  }

  const quietEnabled = settings.notificationQuietHoursEnabled === true;
  const silent =
    quietEnabled &&
    isWithinQuietHours(
      at,
      settings.notificationQuietHoursStart,
      settings.notificationQuietHoursEnd,
    );

  const level = ['high', 'medium', 'low'].includes(settings.notificationPriority)
    ? settings.notificationPriority
    : 'medium';

  return {
    schedule: true,
    silent,
    priority: level,
    reason: silent ? 'quiet_hours' : 'scheduled',
  };
};

const formatClockValue = (value) => {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
};

/**
 * AUD-D-006：把本地设置映射成服务端 `notification_preferences` 的既定 schema
 * （类别 -> 渠道）。服务端提醒发送器按同一份字段决定是否推送/发邮件，
 * 因此总开关、提醒开关与免打扰时段必须在每次修改后同步过去。
 */
export const toRemoteNotificationPreferences = (settings = {}) => {
  const masterEnabled =
    settings.notificationEnabled !== false && settings.notifications !== false;
  const reminderEnabled = settings.reminderNotification !== false;
  const enabled = masterEnabled && reminderEnabled;

  return {
    reminders: {
      push: enabled && settings.pushNotificationEnabled !== false,
      email: enabled && settings.emailNotificationEnabled !== false,
      quiet_hours: {
        enabled: settings.notificationQuietHoursEnabled === true,
        start: formatClockValue(settings.notificationQuietHoursStart),
        end: formatClockValue(settings.notificationQuietHoursEnd),
      },
    },
  };
};

const readSettings = () => {
  try {
    // 惰性 require：reminderSlice -> reminderNotificationService -> store 的循环
    const store = require('../../redux/store').default;
    return store.getState()?.settings || {};
  } catch (error) {
    return {};
  }
};

export const getReminderNotificationPolicy = (at = new Date()) =>
  resolveReminderNotificationPolicy(readSettings(), at);

export default {
  resolveReminderNotificationPolicy,
  getReminderNotificationPolicy,
  toRemoteNotificationPreferences,
};
